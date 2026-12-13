/// <reference types="@cloudflare/workers-types" />
// POST /api/suppliers: supplier registration (/suppliers/) for equipment suppliers, consultants,
// laboratories and EV charger suppliers across the Kingdom. Same protections as /api/request
// (origin check, body size cap, honeypot and time trap, Turnstile, rate limit, the shared form
// validation and upload sniffing). Each registration is:
//   1. saved in D1 (suppliers table, migrations/0008_suppliers.sql), with a number SUP-2026-000001;
//   2. filed in Google Drive: its own folder in "Selorin Suppliers | سجل موردي سيلورين" holding the
//      registration as a Google Doc and the documents, plus a row in the supplier register sheet;
//   3. e-mailed to the team (SUPPLIERS_EMAIL, default SALES_EMAIL) with the documents attached and a
//      link to the Drive folder; the supplier gets a confirmation with the registration number.
// Drive and e-mail never block each other: a registration that reaches either one is kept.
import { validate, type Values } from "../../src/lib/forms";
import { checkUploads, type CheckedFile } from "../../src/lib/uploads";
import {
  buildSupplier, formatSupplierId, registerCsv, regionText, supplierConfirmation, supplierDoc, supplierHtml, supplierSubject, supplierText, typesText,
  type Supplier,
} from "../../src/lib/supplier";
import { json, originAllowed, sendEmail, sha256, verifyTurnstile, type Env } from "./request";
import { GOOGLE_DOC, GOOGLE_SHEET, createFolder, driveReady, folderUrl, htmlFile, replaceContent, suppliersFolder, textFile, uploadFile } from "./drive";

export interface SupplierEnv extends Env {
  SUPPLIERS_EMAIL?: string; // where registrations are e-mailed (default SALES_EMAIL)
}

const MAX_BODY = 12 * 1024 * 1024;
const RATE = { windowMinutes: 60, max: 5 };
/** How long the visitor waits for Drive before the e-mail goes out without the folder link (filing carries on). */
export const DRIVE_WAIT_MS = 12_000;

const teamEmail = (env: SupplierEnv) => env.SUPPLIERS_EMAIL || env.SALES_EMAIL || "sales@selorin.co";

async function nextSupplierId(env: SupplierEnv, now: Date) {
  const year = now.getUTCFullYear();
  try {
    const row = await env.DB?.prepare(
      `INSERT INTO supplier_counters (year, value) VALUES (?1, 1) ON CONFLICT(year) DO UPDATE SET value = value + 1 RETURNING value`,
    ).bind(year).first<{ value: number }>();
    if (row) return formatSupplierId(year, row.value);
  } catch (e) {
    console.error("supplier counter failed", e);
  }
  // Without the database: unique enough, but not sequential.
  return formatSupplierId(year, crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000);
}

async function rateLimited(env: SupplierEnv, ipHash: string) {
  try {
    const row = await env.DB?.prepare(`SELECT COUNT(*) AS n FROM suppliers WHERE ip_hash = ?1 AND submitted_at > datetime('now', ?2)`)
      .bind(ipHash, `-${RATE.windowMinutes} minutes`).first<{ n: number }>();
    return (row?.n ?? 0) >= RATE.max;
  } catch {
    return false;
  }
}

/** The latest earlier registration with the same registration number, so the team sees repeats. */
async function previousRegistration(env: SupplierEnv, cr: string) {
  if (!cr) return null;
  try {
    return (await env.DB?.prepare(`SELECT supplier_id FROM suppliers WHERE cr_number = ?1 ORDER BY submitted_at DESC, supplier_id DESC LIMIT 1`)
      .bind(cr).first<{ supplier_id: string }>())?.supplier_id ?? null;
  } catch {
    return null;
  }
}

async function save(env: SupplierEnv, s: Supplier, ipHash: string) {
  if (!env.DB) return false;
  try {
    await env.DB.prepare(
      `INSERT INTO suppliers (supplier_id, submitted_at, lang, types, company, cr_number, vat_number, region, city, coverage, contact_name, email, phone, ip_hash, payload)
       VALUES (?1, datetime('now'), ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
    ).bind(
      s.supplierId, s.lang, s.types.join(","), s.company, s.crNumber, s.vatNumber || null, s.region, s.city, s.coverage.join(","),
      s.contactName, s.email, s.phone, ipHash, JSON.stringify(s),
    ).run();
    return true;
  } catch (e) {
    console.error("supplier save failed", s.supplierId, e);
    return false;
  }
}

/**
 * Files a registration in Drive: a folder named "SUP-2026-000001 | company | types | region", the
 * registration as a Google Doc (a text file if Drive cannot import it) and the documents. Returns the
 * folder link, or null when Drive is not connected or the folder could not be made.
 */
export async function fileSupplier(env: SupplierEnv, s: Supplier, files: CheckedFile[]) {
  if (!(await driveReady(env))) return null;
  let url: string;
  try {
    const { id } = await createFolder(env, [s.supplierId, s.company, typesText(s), regionText(s)].filter(Boolean).join(" | "), await suppliersFolder(env));
    url = folderUrl(id);
    await env.DB?.prepare(`UPDATE suppliers SET drive_folder_id = ?2, drive_folder_url = ?3 WHERE supplier_id = ?1`).bind(s.supplierId, id, url).run()
      .catch((e: unknown) => console.error("supplier folder not recorded", s.supplierId, e));
    const summary = `${s.supplierId} | بيانات التسجيل`;
    const results = await Promise.allSettled([
      uploadFile(env, id, htmlFile(summary, supplierDoc(s)), GOOGLE_DOC).catch(() => uploadFile(env, id, textFile(`${summary}.txt`, supplierText(s)))),
      ...files.map((f) => uploadFile(env, id, { name: f.name, type: f.type, bytes: f.bytes })),
    ]);
    results.forEach((r) => { if (r.status === "rejected") console.error("supplier file not uploaded", s.supplierId, r.reason); });
  } catch (e) {
    console.error("supplier drive filing failed", s.supplierId, e);
    return null;
  }
  return url;
}

/**
 * Rebuilds the supplier register sheet ("سجل الموردين") in the suppliers folder from the database,
 * newest first: one row per registration with its types, regions, contact and Drive folder. The sheet
 * keeps its id and link; if it was deleted or cannot be updated, a new one replaces it.
 */
export async function updateRegister(env: SupplierEnv) {
  if (!env.DB || !(await driveReady(env))) return null;
  try {
    const rows = (await env.DB.prepare(`SELECT payload, drive_folder_url FROM suppliers ORDER BY submitted_at DESC, supplier_id DESC LIMIT 5000`)
      .all<{ payload: string; drive_folder_url: string | null }>()).results ?? [];
    const csv = new TextEncoder().encode(registerCsv(rows.flatMap((r) => {
      try { return [{ supplier: JSON.parse(r.payload) as Supplier, driveUrl: r.drive_folder_url }]; } catch { return []; }
    })));
    const sheet = (await env.DB.prepare(`SELECT value FROM settings WHERE key = 'drive_suppliers_sheet_id'`).first<{ value: string }>())?.value;
    if (sheet) {
      try {
        await replaceContent(env, sheet, "text/csv", csv);
        return sheet;
      } catch (e) {
        console.error("supplier register: update failed, starting a new sheet", e);
      }
    }
    const { id } = await uploadFile(env, await suppliersFolder(env), { name: "سجل الموردين | Supplier register", type: "text/csv", bytes: csv }, GOOGLE_SHEET);
    await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('drive_suppliers_sheet_id', ?1, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = ?1, updated_at = datetime('now')`).bind(id).run();
    return id;
  } catch (e) {
    console.error("supplier register failed", e);
    return null;
  }
}

function respond(request: Request, status: number, body: Record<string, unknown>) {
  // Progressive enhancement: a plain form post (no JavaScript) is redirected instead of getting JSON.
  if (request.headers.get("accept")?.includes("application/json")) return json(status, body);
  const lang = body.lang === "ar" ? "/ar" : "";
  if (status === 200) return Response.redirect(new URL(`${lang}/suppliers/received/?id=${body.requestId}`, request.url).toString(), 303);
  return new Response(`Your registration could not be sent (${body.error}). Please go back and check the form, or email sales@selorin.co.`, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

const wait = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));

export async function handleSupplierPost(request: Request, env: SupplierEnv, waitUntil: (p: Promise<unknown>) => void, driveWaitMs = DRIVE_WAIT_MS): Promise<Response> {
  if (!originAllowed(request, env)) return json(403, { ok: false, error: "forbidden_origin" });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return json(413, { ok: false, error: "too_large" });
  if (!request.headers.get("content-type")?.includes("multipart/form-data")) return json(415, { ok: false, error: "unsupported_type" });

  let form: FormData;
  try { form = await request.formData(); } catch { return json(400, { ok: false, error: "bad_request" }); }
  const values: Values = {};
  const files: File[] = [];
  for (const [k, v] of form.entries()) {
    if (typeof v !== "string") { if (k === "attachments") files.push(v as unknown as File); continue; }
    const prev = values[k];
    values[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
  }
  const lang = values.lang === "ar" ? "ar" : "en";
  const now = new Date();

  // Bots: the hidden honeypot field is filled, or the form was sent faster than a person could.
  const startedAt = Number(values.startedAt);
  if (values.website || (startedAt && Date.now() - startedAt < 3000)) return respond(request, 200, { ok: true, requestId: formatSupplierId(now.getUTCFullYear(), 0), lang });

  const ip = request.headers.get("cf-connecting-ip") ?? "";
  if (!(await verifyTurnstile(env, String(values["cf-turnstile-response"] ?? ""), ip))) return respond(request, 400, { ok: false, error: "captcha", lang });
  const ipHash = await sha256(`${ip}:selorin`);
  if (await rateLimited(env, ipHash)) return respond(request, 429, { ok: false, error: "rate_limited", lang });

  const { errors, fields } = validate("supplier", values);
  if (Object.keys(errors).length) return respond(request, 422, { ok: false, error: "validation", errors, lang });
  const uploads = await checkUploads(files);
  if (!uploads.ok) return respond(request, 422, { ok: false, error: "attachments", errors: { attachments: uploads.error }, lang });

  const supplierId = await nextSupplierId(env, now);
  const supplier = buildSupplier({ supplierId, values, fields, now, attachments: uploads.files.map(({ name, size, type }) => ({ name, size, type })) });
  const previous = await previousRegistration(env, supplier.crNumber);
  const saved = await save(env, supplier, ipHash);

  // Drive first, so the e-mail can link the folder; a slow Drive only delays the link, never the e-mail.
  const filing = fileSupplier(env, supplier, uploads.files);
  const driveUrl = await Promise.race([filing, wait(driveWaitMs)]);

  let delivered = false;
  let reason = "";
  try {
    const notes = { driveUrl, previous };
    await sendEmail(env, { to: teamEmail(env), subject: supplierSubject(supplier), text: supplierText(supplier, notes), html: supplierHtml(supplier, notes), replyTo: supplier.email, files: uploads.files });
    delivered = true;
  } catch (err) {
    console.error("supplier email failed", supplierId, err);
    reason = !env.RESEND_API_KEY ? "no_key" : `provider_${/Email send failed: (\d{3})/.exec(String(err))?.[1] ?? "network"}`;
  }

  waitUntil((async () => {
    const filed = await filing; // finishes filing that ran past the wait
    if (saved && delivered) await env.DB!.prepare(`UPDATE suppliers SET delivered = 1 WHERE supplier_id = ?1`).bind(supplierId).run().catch((e: unknown) => console.error("supplier delivered flag", e));
    if (saved && filed) await updateRegister(env);
    if (delivered && env.SEND_CONFIRMATION === "true") {
      const c = supplierConfirmation(supplier);
      await sendEmail(env, { to: supplier.email, subject: c.subject, text: c.text, replyTo: teamEmail(env) }).catch((e) => console.error("supplier confirmation failed", e));
    }
  })());

  // Nothing kept it (no e-mail, no database row, no Drive folder): tell the supplier, so it is not lost.
  if (!delivered && !saved && !driveUrl) return respond(request, 502, { ok: false, error: "delivery", reason, lang });
  return respond(request, 200, { ok: true, requestId: supplierId, lang });
}
