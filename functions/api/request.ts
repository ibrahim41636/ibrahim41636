/// <reference types="@cloudflare/workers-types" />
// POST /api/request — receives service requests and contact inquiries.
// Layers: origin check (CSRF) → body size cap → honeypot + time trap → Turnstile →
// rate limit → server-side validation → upload validation → lead ID → email + optional webhook.
import { REQUEST_DOCS, validate, type FormKind, type Values } from "../../src/lib/forms";
import { buildLead, confirmationEmail, emailHtml, emailSubject, emailText, formatLeadId, staffLinks, type Lead } from "../../src/lib/lead";
import { checkDocuments, checkUploads, type CheckedFile } from "../../src/lib/uploads";
import { newToken, portalUrl } from "../../src/lib/payments";
import { dbTime, slaHours } from "../../src/lib/portal";
import { archive, textFile, type DriveEnv } from "./drive";

export interface Env extends DriveEnv {
  SALES_EMAIL?: string; // default sales@selorin.co
  SITE_URL?: string; // canonical origin for links in e-mails, e.g. https://selorin.co
  QUOTE_SLA_HOURS?: string; // hours to send a proposal after a request (default 3)
  MAIL_FROM?: string; // e.g. "Selorin Website <website@selorin.co>" — domain must be verified with the provider
  RESEND_API_KEY?: string;
  TURNSTILE_SECRET?: string;
  ALLOWED_ORIGINS?: string; // comma-separated, e.g. "https://selorin.co,https://www.selorin.co"
  SEND_CONFIRMATION?: string; // "true" to email the client a confirmation
  LEAD_WEBHOOK_URL?: string; // optional CRM / automation endpoint (receives the Lead JSON)
  LEAD_WEBHOOK_SECRET?: string;
  DB?: D1Database; // optional: lead log + sequential IDs + rate limiting
  EMAIL_DRY_RUN?: string; // "true" in local development: log emails instead of sending
  ADMIN_TOKEN?: string; // optional secret for the staff pages (/ar/admin/); staff normally sign in by e-mail link
  STAFF_EMAILS?: string; // comma-separated addresses that may receive a staff sign-in link (default SALES_EMAIL)
}

const MAX_BODY = 12 * 1024 * 1024;
const RATE = { windowMinutes: 10, max: 5 };

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/** The reason behind a server error, for staff responses only (they are signed in), so a screenshot of the staff page is enough to diagnose it. */
export const errorDetail = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/\s+/g, " ").slice(0, 300);

export function originAllowed(request: Request, env: Env) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const allowed = (env.ALLOWED_ORIGINS ?? "https://selorin.co,https://www.selorin.co").split(",").map((s) => s.trim());
  const url = new URL(origin);
  return allowed.includes(origin) || url.hostname.endsWith(".pages.dev") || url.hostname.endsWith(".workers.dev") || url.hostname === "localhost" || url.hostname === "127.0.0.1";
}

export async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyTurnstile(env: Env, token: string, ip: string) {
  if (!env.TURNSTILE_SECRET) return true; // not configured (local/dev)
  const body = new FormData();
  body.append("secret", env.TURNSTILE_SECRET);
  body.append("response", token);
  if (ip) body.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  const data = (await res.json()) as { success: boolean };
  return data.success === true;
}

async function nextLeadId(env: Env, now: Date): Promise<string> {
  const year = now.getUTCFullYear();
  if (env.DB) {
    const row = await env.DB.prepare(
      "INSERT INTO lead_counters (year, value) VALUES (?1, 1) ON CONFLICT(year) DO UPDATE SET value = value + 1 RETURNING value",
    ).bind(year).first<{ value: number }>();
    if (row) return formatLeadId(year, row.value);
  }
  // Fallback without a database: unique but not sequential.
  const rand = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return formatLeadId(year, rand);
}

async function rateLimited(env: Env, ipHash: string) {
  if (!env.DB) return false;
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM leads WHERE ip_hash = ?1 AND submitted_at > datetime('now', ?2)`,
  ).bind(ipHash, `-${RATE.windowMinutes} minutes`).first<{ n: number }>();
  return (row?.n ?? 0) >= RATE.max;
}

const b64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function sendEmail(env: Env, msg: { to: string; subject: string; text: string; html?: string; replyTo?: string; files?: CheckedFile[] }) {
  if (env.EMAIL_DRY_RUN === "true") {
    console.log(`[dry-run email] to=${msg.to} reply-to=${msg.replyTo ?? "-"} subject=${msg.subject} attachments=${msg.files?.map((f) => f.name).join(",") || "none"}\n${msg.text}`);
    return;
  }
  if (!env.RESEND_API_KEY) throw new Error("Email provider not configured (RESEND_API_KEY)");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM ?? "Selorin Website <website@selorin.co>",
      to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html,
      reply_to: msg.replyTo,
      attachments: msg.files?.map((f) => ({ filename: f.name, content: b64(f.bytes), content_type: f.type })),
    }),
  });
  if (!res.ok) throw new Error(`Email send failed: ${res.status} ${await res.text()}`);
}

async function logLead(env: Env, lead: Lead, ipHash: string, delivered: boolean) {
  if (!env.DB) return;
  await env.DB.prepare(
    `INSERT INTO leads (lead_id, kind, submitted_at, service, industry, company, contact_name, email, phone, location, source_page, utm_source, utm_medium, utm_campaign, urgent, ip_hash, delivered, payload)
     VALUES (?1, ?2, datetime('now'), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)`,
  ).bind(
    lead.leadId, lead.kind, lead.service.slug, lead.industry, lead.company, lead.contactName, lead.email, lead.phone, lead.location,
    lead.sourcePage, lead.utm.source, lead.utm.medium, lead.utm.campaign, lead.urgent ? 1 : 0, ipHash, delivered ? 1 : 0, JSON.stringify(lead),
  ).run();
  // First entry on the request's tracking timeline (table added in migrations/0002_tracking.sql).
  await env.DB.prepare(`INSERT INTO lead_events (lead_id, status, at) VALUES (?1, 'received', datetime('now'))`).bind(lead.leadId).run();
}

/**
 * The client's private portal link and the proposal timer (migrations/0007_portal.sql). Kept apart
 * from the insert above so a database without that migration still records every lead.
 */
async function openPortal(env: Env, lead: Lead, now: Date) {
  if (!env.DB || lead.kind !== "request") return null;
  const token = newToken();
  try {
    await env.DB.prepare(`UPDATE leads SET portal_token = ?2, quote_due_at = ?3 WHERE lead_id = ?1`)
      .bind(lead.leadId, token, dbTime(new Date(now.getTime() + slaHours(env.QUOTE_SLA_HOURS) * 3600_000))).run();
    return token;
  } catch (e) {
    console.error("portal setup failed (is migration 0007 applied?)", lead.leadId, e);
    return null;
  }
}

function respond(request: Request, status: number, body: Record<string, unknown>) {
  // Progressive enhancement: plain HTML form posts (no JS) get redirected instead of JSON.
  const wantsJson = request.headers.get("accept")?.includes("application/json");
  if (wantsJson) return json(status, body);
  const lang = body.lang === "ar" ? "/ar" : "";
  if (status === 200) return Response.redirect(new URL(`${lang}/${body.kind === "careers" ? "careers" : "request"}/received/?id=${body.requestId}`, request.url).toString(), 303);
  return new Response(`Your request could not be sent (${body.error}). Please go back and check the form, or email sales@selorin.co.`, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

// Shared by the Worker entry (worker/index.ts) and the Pages Functions export below.
export async function handleRequestPost(request: Request, env: Env, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  if (!originAllowed(request, env)) return json(403, { ok: false, error: "forbidden_origin" });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY) return json(413, { ok: false, error: "too_large" });
  if (!request.headers.get("content-type")?.includes("multipart/form-data")) return json(415, { ok: false, error: "unsupported_type" });

  let form: FormData;
  try { form = await request.formData(); } catch { return json(400, { ok: false, error: "bad_request" }); }

  const values: Values = {};
  const files: File[] = [];
  const docFiles: Record<string, File[]> = {};
  const docNames = new Set(REQUEST_DOCS.map((d) => d.name));
  for (const [k, v] of form.entries()) {
    if (typeof v !== "string") {
      if (k === "attachments") files.push(v as unknown as File);
      else if (docNames.has(k)) (docFiles[k] ??= []).push(v as unknown as File);
      continue;
    }
    const prev = values[k];
    values[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
  }
  const kind: FormKind = values.kind === "contact" || values.kind === "careers" ? values.kind : "request";
  const lang = values.lang === "ar" ? "ar" : "en";

  // Bots: hidden honeypot field filled, or submitted faster than a human could.
  const startedAt = Number(values.startedAt);
  if (values.website || (startedAt && Date.now() - startedAt < 3000)) {
    return respond(request, 200, { ok: true, requestId: formatLeadId(new Date().getUTCFullYear(), 0), lang, kind }); // silently drop
  }

  const ip = request.headers.get("cf-connecting-ip") ?? "";
  if (!(await verifyTurnstile(env, String(values["cf-turnstile-response"] ?? ""), ip))) return respond(request, 400, { ok: false, error: "captcha", lang });
  const ipHash = await sha256(`${ip}:selorin`);
  if (await rateLimited(env, ipHash)) return respond(request, 429, { ok: false, error: "rate_limited", lang });

  // Quote requests also carry the facility's documents: the CR (required) and the municipal licence (optional).
  const { errors, fields } = validate(kind, values);
  const docs = kind === "request" ? await checkDocuments(docFiles) : { ok: true as const, files: [] as CheckedFile[], bytes: 0 };
  if (!docs.ok) Object.assign(errors, docs.errors);
  if (Object.keys(errors).length) return respond(request, 422, { ok: false, error: "validation", errors, lang });

  const uploads = await checkUploads(files, docs.ok ? docs.bytes : 0);
  if (!uploads.ok) return respond(request, 422, { ok: false, error: "attachments", errors: { attachments: uploads.error }, lang });
  const allFiles = [...(docs.ok ? docs.files : []), ...uploads.files];

  const now = new Date();
  const leadId = await nextLeadId(env, now);
  const lead = buildLead({ leadId, kind, values, fields, now, attachments: allFiles.map(({ name, size, type }) => ({ name, size, type })) });

  // Service requests: the sales e-mail opens the proposal form in the staff project centre.
  const site = env.SITE_URL || new URL(request.url).origin;
  const staff = kind === "request" && env.DB ? staffLinks(site, leadId, new Date(now.getTime() + slaHours(env.QUOTE_SLA_HOURS) * 3600_000)) : undefined;

  let delivered = false;
  let reason = "";
  try {
    await sendEmail(env, { to: env.SALES_EMAIL ?? "sales@selorin.co", subject: emailSubject(lead), text: emailText(lead, staff), html: emailHtml(lead, staff), replyTo: lead.email, files: allFiles });
    delivered = true;
  } catch (err) {
    console.error("lead email failed", leadId, err);
    // Short, non-sensitive code shown to the visitor so a failed delivery can be diagnosed
    // without dashboard access: "no_key" or the provider's HTTP status (e.g. "provider_401").
    const msg = String(err);
    reason = !env.RESEND_API_KEY ? "no_key" : `provider_${/Email send failed: (\d{3})/.exec(msg)?.[1] ?? "network"}`;
  }

  waitUntil((async () => {
    await logLead(env, lead, ipHash, delivered).catch((e) => console.error("lead log failed", e));
    const portalToken = await openPortal(env, lead, now);
    // Archive folder for the request: the summary and the client's attachments.
    if (lead.kind === "request") {
      await archive(env, { lead_id: lead.leadId, company: lead.company, service: lead.service.name }, [
        textFile(`${lead.leadId} | ${lead.lang === "ar" ? "ملخص الطلب" : "Request summary"}.txt`, emailText(lead)),
        ...allFiles.map((f) => ({ name: f.name, type: f.type, bytes: f.bytes })),
      ]);
    }
    if (env.LEAD_WEBHOOK_URL) {
      await fetch(env.LEAD_WEBHOOK_URL, {
        method: "POST",
        headers: { "content-type": "application/json", ...(env.LEAD_WEBHOOK_SECRET ? { "x-selorin-signature": await sha256(env.LEAD_WEBHOOK_SECRET + lead.leadId) } : {}) },
        body: JSON.stringify(lead),
      }).catch((e) => console.error("lead webhook failed", e));
    }
    if (delivered && env.SEND_CONFIRMATION === "true") {
      const c = confirmationEmail(lead, portalToken ? portalUrl(site, lead.lang, portalToken) : undefined);
      await sendEmail(env, { to: lead.email, subject: c.subject, text: c.text, replyTo: env.SALES_EMAIL ?? "sales@selorin.co" }).catch((e) => console.error("confirmation failed", e));
    }
  })());

  // If email failed and there is no database copy either, the lead would be lost: tell the user.
  if (!delivered && !env.DB) return respond(request, 502, { ok: false, error: "delivery", reason, lang });
  return respond(request, 200, { ok: true, requestId: leadId, lang, kind });
}

export const methodNotAllowed = () => json(405, { ok: false, error: "method_not_allowed" });

export const onRequestPost: PagesFunction<Env> = ({ request, env, waitUntil }) => handleRequestPost(request, env, waitUntil);
export const onRequest: PagesFunction<Env> = async () => methodNotAllowed();
