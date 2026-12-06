/// <reference types="@cloudflare/workers-types" />
// Staff sign-in by e-mail link, so the team never needs the ADMIN_TOKEN secret.
//
//   POST /api/staff/login  {email, next}  e-mails a one-time link (15 minutes) to a staff address
//   POST /api/staff/verify {token}        exchanges that link for a 30-day session cookie
//   GET  /api/staff/me                    who is signed in
//   POST /api/staff/logout                clears the cookie
//
// Staff addresses: STAFF_EMAILS (comma-separated), else SALES_EMAIL, else sales@selorin.co, so the
// link only ever reaches the company mailbox. The link opens the staff page, whose script posts the
// token here: mail scanners that fetch links do not run that script, so they cannot use it up.
// The session is a signed value (HMAC-SHA256, key kept in the settings table) in an HttpOnly,
// SameSite=Strict cookie. ADMIN_TOKEN still works as a Bearer token. Everything lives in the
// settings table of migration 0007, so no new migration is needed.
import { json, sendEmail, type Env } from "./request";
import { safeEqual } from "../../src/lib/tracking";

export const COOKIE = "selorin_staff";
const LINK_MINUTES = 15;
const SESSION_DAYS = 30;
const NEXT = /^\/ar\/admin\/(quotes\/|social\/)?$/;

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
async function sha256(s: string) {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));
}

export function staffEmails(env: Env & { STAFF_EMAILS?: string }) {
  const list = (env.STAFF_EMAILS || env.SALES_EMAIL || "sales@selorin.co").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return [...new Set(list)];
}

async function getSetting(env: Env, key: string) {
  return (await env.DB!.prepare(`SELECT value FROM settings WHERE key = ?1`).bind(key).first<{ value: string }>())?.value ?? null;
}
async function putSetting(env: Env, key: string, value: string) {
  await env.DB!.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = datetime('now')`).bind(key, value).run();
}

/** The signing key, created on first use; two first uses at once keep the same key. */
async function signingKey(env: Env) {
  let raw = await getSetting(env, "staff_session_key");
  if (!raw) {
    await env.DB!.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('staff_session_key', ?1, datetime('now')) ON CONFLICT(key) DO NOTHING`)
      .bind(b64url(crypto.getRandomValues(new Uint8Array(32)))).run();
    raw = (await getSetting(env, "staff_session_key"))!;
  }
  return crypto.subtle.importKey("raw", fromB64url(raw), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function makeSession(env: Env, email: string, now = Date.now()) {
  const body = `v1.${Math.floor(now / 1000) + SESSION_DAYS * 86400}.${b64url(enc.encode(email))}`;
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(env), enc.encode(body)));
  return `${body}.${b64url(sig)}`;
}

async function readSession(env: Env, value: string, now = Date.now()) {
  const m = /^v1\.(\d{1,12})\.([A-Za-z0-9_-]{1,400})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!m || Number(m[1]) * 1000 < now) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify("HMAC", await signingKey(env), fromB64url(m[3]), enc.encode(`v1.${m[1]}.${m[2]}`)); } catch { return null; }
  if (!ok) return null;
  const email = new TextDecoder().decode(fromB64url(m[2]));
  return staffEmails(env).includes(email) ? email : null; // an address taken off the list loses access
}

const cookieOf = (request: Request) =>
  (request.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? "";

/** A cookie sent from another site is refused for anything that changes data. */
function sameOrigin(request: Request) {
  if (request.method === "GET" || request.method === "HEAD") return true;
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}

/** Who is calling the staff API: the ADMIN_TOKEN bearer, or a signed-in staff member. */
export async function staffAuth(request: Request, env: Env): Promise<{ email: string; via: "token" | "session" } | null> {
  const bearer = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (env.ADMIN_TOKEN && bearer && safeEqual(bearer, env.ADMIN_TOKEN)) return { email: "", via: "token" };
  const cookie = cookieOf(request);
  if (!cookie || !env.DB || !sameOrigin(request)) return null;
  const email = await readSession(env, cookie).catch(() => null);
  return email ? { email, via: "session" } : null;
}

const setCookie = (value: string, maxAge: number) =>
  `${COOKIE}=${value}; Path=/api/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;

/** At most one link a minute and five an hour for each address. */
async function rateLimited(env: Env, email: string, now: number) {
  const key = `staff_login_rl:${email}`;
  let times: number[] = [];
  try { times = JSON.parse((await getSetting(env, key)) ?? "[]"); } catch { /* reset */ }
  times = times.filter((t) => now - t < 3600_000);
  if (times.some((t) => now - t < 60_000) || times.length >= 5) return true;
  await putSetting(env, key, JSON.stringify([...times, now]));
  return false;
}

export function loginEmail(link: string) {
  return {
    subject: "رابط الدخول إلى صفحة فريق سيلورين",
    text: `رابط الدخول إلى صفحة فريق سيلورين:\n${link}\n\nالرابط صالح لمدة ${LINK_MINUTES} دقيقة ولمرة واحدة، ويبقى الدخول فعالاً على الجهاز نفسه ${SESSION_DAYS} يوماً.\nإذا لم تطلب الدخول فتجاهل هذه الرسالة، ولن يتغير شيء.\n\nSelorin staff sign-in link (valid for ${LINK_MINUTES} minutes, single use):\n${link}`,
  };
}

export async function handleStaff(request: Request, env: Env & { STAFF_EMAILS?: string }, path: string): Promise<Response> {
  if (!env.DB) return json(503, { ok: false, error: "tracking_unavailable" });
  try {
    if (path === "/api/staff/login" && request.method === "POST") {
      if (!sameOrigin(request)) return json(403, { ok: false, error: "forbidden_origin" });
      let body: { email?: string; next?: string } = {};
      try { body = await request.json(); } catch { /* treated as empty */ }
      const email = String(body.email ?? "").trim().toLowerCase().slice(0, 200);
      const next = NEXT.test(String(body.next ?? "")) ? String(body.next) : "/ar/admin/quotes/";
      const now = Date.now();
      // The answer is the same whether or not the address is a staff address.
      if (staffEmails(env).includes(email) && !(await rateLimited(env, email, now))) {
        const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
        await putSetting(env, `staff_link:${await sha256(token)}`, JSON.stringify({ email, exp: now + LINK_MINUTES * 60_000 }));
        await env.DB.prepare(`DELETE FROM settings WHERE key LIKE 'staff_link:%' AND updated_at < datetime('now', '-1 day')`).run();
        const site = env.SITE_URL || new URL(request.url).origin;
        const m = loginEmail(`${site}${next}?login=${token}`);
        await sendEmail(env, { to: email, subject: m.subject, text: m.text });
      }
      return json(200, { ok: true });
    }

    if (path === "/api/staff/verify" && request.method === "POST") {
      if (!sameOrigin(request)) return json(403, { ok: false, error: "forbidden_origin" });
      let body: { token?: string } = {};
      try { body = await request.json(); } catch { /* treated as empty */ }
      const token = String(body.token ?? "");
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return json(401, { ok: false, error: "link_invalid" });
      const key = `staff_link:${await sha256(token)}`;
      // Single use: only the request that deletes the row gets a session.
      const row = await env.DB.prepare(`DELETE FROM settings WHERE key = ?1 RETURNING value`).bind(key).first<{ value: string }>();
      let link: { email?: string; exp?: number } = {};
      try { link = JSON.parse(row?.value ?? "{}"); } catch { /* invalid */ }
      if (!link.email || (link.exp ?? 0) < Date.now() || !staffEmails(env).includes(link.email)) return json(401, { ok: false, error: "link_invalid" });
      const session = await makeSession(env, link.email);
      return new Response(JSON.stringify({ ok: true, email: link.email }), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "set-cookie": setCookie(session, SESSION_DAYS * 86400) },
      });
    }

    if (path === "/api/staff/me" && request.method === "GET") {
      const who = await staffAuth(request, env);
      return who ? json(200, { ok: true, ...who }) : json(401, { ok: false, error: "unauthorized" });
    }

    if (path === "/api/staff/logout" && request.method === "POST") {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "set-cookie": setCookie("", 0) },
      });
    }

    return json(404, { ok: false, error: "not_found" });
  } catch (e) {
    console.error("staff login", path, e);
    return json(500, { ok: false, error: "server_error" });
  }
}
