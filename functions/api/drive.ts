/// <reference types="@cloudflare/workers-types" />
// Google Drive archive: one folder per request (named "SEL-2026-000123 | company | service") inside
// a root folder, holding the request summary and attachments, proposal files, the issued contract
// and the client's signed copy.
//
// Uses an OAuth refresh token for the company Google account with the drive.file scope, so the
// Worker can only see the folders and files it created itself. Secrets: DRIVE_CLIENT_ID and
// DRIVE_CLIENT_SECRET. The refresh token comes from the one-click connection in the staff settings
// ("ربط Google Drive": /api/admin/drive/connect, then Google sends the staff member back to
// /api/drive/callback) and is kept in the settings table; a DRIVE_REFRESH_TOKEN secret still works as
// a fallback. The root folder is created on first use and remembered in the settings table; it can
// then be moved or shared in Drive freely. DRIVE_ROOT_FOLDER_ID is only for a folder this same app
// created (drive.file cannot write into folders made by hand). Archiving never blocks the client:
// failures are logged and the request carries on. Setup: docs/payments-ar.md.

export interface DriveEnv {
  DB?: D1Database;
  DRIVE_CLIENT_ID?: string;
  DRIVE_CLIENT_SECRET?: string;
  DRIVE_REFRESH_TOKEN?: string;
  DRIVE_ROOT_FOLDER_ID?: string;
  SITE_URL?: string;
}

export interface DriveFile { name: string; type: string; bytes: Uint8Array }
export interface DriveLead { lead_id: string; company?: string | null; service?: string | null; drive_folder_id?: string | null }

/** The OAuth client is set in Cloudflare; the connection itself may still be missing. */
export const driveClient = (env: DriveEnv) => !!(env.DRIVE_CLIENT_ID && env.DRIVE_CLIENT_SECRET);
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const callbackUrl = (site: string) => `${site}/api/drive/callback`;
const TOKEN_URL = "https://oauth2.googleapis.com/token";

async function setting(env: DriveEnv, key: string) {
  try {
    return (await env.DB?.prepare(`SELECT value FROM settings WHERE key = ?1`).bind(key).first<{ value: string }>())?.value ?? null;
  } catch {
    return null; // no settings table yet (migration 0007)
  }
}
async function putSetting(env: DriveEnv, key: string, value: string) {
  await env.DB!.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = datetime('now')`).bind(key, value).run();
}

/** The connection made from the staff settings wins over the DRIVE_REFRESH_TOKEN secret. */
async function refreshToken(env: DriveEnv) {
  return (await setting(env, "drive_refresh_token")) || env.DRIVE_REFRESH_TOKEN || null;
}

/** How Drive is connected, for the staff settings. */
export async function driveStatus(env: DriveEnv) {
  const [connected, account] = await Promise.all([setting(env, "drive_refresh_token"), setting(env, "drive_account")]);
  const via = !driveClient(env) ? null : connected ? "connect" : env.DRIVE_REFRESH_TOKEN ? "secret" : null;
  return { client: driveClient(env), configured: !!via, via, account: via === "connect" ? account : null };
}
export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;
/** Readable, safe names: no control characters or slashes, single spaces, bounded length. */
export const safeName = (s: string) => s.replace(/[\u0000-\u001F\u007F/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 150) || "file";

const FILES = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id&supportsAllDrives=true";

// Access tokens are cached per refresh token, so a new connection never reuses the old account's token.
let cached: { refresh: string; token: string; until: number } | null = null;
export const resetDriveToken = () => { cached = null; };

async function accessToken(env: DriveEnv) {
  const refresh = await refreshToken(env);
  if (!refresh) throw new Error("Drive not connected");
  if (cached && cached.refresh === refresh && cached.until > Date.now()) return cached.token;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ client_id: env.DRIVE_CLIENT_ID!, client_secret: env.DRIVE_CLIENT_SECRET!, refresh_token: refresh, grant_type: "refresh_token" }),
  });
  if (!res.ok) throw new Error(`Drive token ${res.status}`);
  const t = (await res.json()) as { access_token: string; expires_in?: number };
  cached = { refresh, token: t.access_token, until: Date.now() + Math.max((t.expires_in ?? 3600) - 120, 60) * 1000 };
  return cached.token;
}

async function call<T>(env: DriveEnv, url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${await accessToken(env)}` } });
  if (!res.ok) throw new Error(`Drive ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

/** multipart/related body for a Drive upload: JSON metadata part, then the file bytes. */
export function multipartBody(meta: Record<string, unknown>, mime: string, bytes: Uint8Array, boundary: string) {
  const enc = new TextEncoder();
  const head = enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = enc.encode(`\r\n--${boundary}--`);
  const out = new Uint8Array(head.length + bytes.length + tail.length);
  out.set(head, 0);
  out.set(bytes, head.length);
  out.set(tail, head.length + bytes.length);
  return out;
}

export async function createFolder(env: DriveEnv, name: string, parent?: string) {
  return call<{ id: string }>(env, `${FILES}?fields=id&supportsAllDrives=true`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: safeName(name), mimeType: "application/vnd.google-apps.folder", ...(parent ? { parents: [parent] } : {}) }),
  });
}

/**
 * Uploads a file into a folder. With `convertTo` (a Google type such as GOOGLE_DOC), Drive imports
 * the content into that type: HTML becomes a Google Doc and CSV a Google Sheet.
 */
export async function uploadFile(env: DriveEnv, folderId: string, file: DriveFile, convertTo?: string) {
  const boundary = `selorin${crypto.randomUUID().replace(/-/g, "")}`;
  return call<{ id: string }>(env, UPLOAD, {
    method: "POST",
    headers: { "content-type": `multipart/related; boundary=${boundary}` },
    body: multipartBody({ name: safeName(file.name), parents: [folderId], ...(convertTo ? { mimeType: convertTo } : {}) }, file.type || "application/octet-stream", file.bytes, boundary),
  });
}

export const GOOGLE_DOC = "application/vnd.google-apps.document";
export const GOOGLE_SHEET = "application/vnd.google-apps.spreadsheet";

/** Replaces a file's content in place (same id and link). A Google Sheet given CSV is re-imported from it. */
export async function replaceContent(env: DriveEnv, fileId: string, mime: string, bytes: Uint8Array) {
  return call<{ id: string }>(env, `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id&supportsAllDrives=true`, {
    method: "PATCH",
    headers: { "content-type": mime },
    body: bytes,
  });
}

/** Drive is set up and connected, so filing can be attempted. */
export async function driveReady(env: DriveEnv) {
  return driveClient(env) && !!(await refreshToken(env));
}

/** A top-level folder the app made, created on first use and remembered in the settings table under `key`. */
async function topFolder(env: DriveEnv, key: string, name: string) {
  const row = await env.DB?.prepare(`SELECT value FROM settings WHERE key = ?1`).bind(key).first<{ value: string }>();
  if (row?.value) return row.value;
  const { id } = await createFolder(env, name);
  await env.DB?.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, datetime('now')) ON CONFLICT(key) DO NOTHING`).bind(key, id).run();
  const kept = await env.DB?.prepare(`SELECT value FROM settings WHERE key = ?1`).bind(key).first<{ value: string }>();
  return kept?.value ?? id;
}

async function rootFolder(env: DriveEnv) {
  if (env.DRIVE_ROOT_FOLDER_ID) return env.DRIVE_ROOT_FOLDER_ID;
  return topFolder(env, "drive_root_id", "Selorin Requests | طلبات سيلورين");
}

/** The supplier register's folder: one folder per registration inside it, and the register sheet. */
export const suppliersFolder = (env: DriveEnv) => topFolder(env, "drive_suppliers_root_id", "Selorin Suppliers | سجل موردي سيلورين");

/** Settings that belong to one Google account's Drive: forgotten when another account is connected. */
export const ACCOUNT_FOLDERS = ["drive_root_id", "drive_suppliers_root_id", "drive_suppliers_sheet_id"];

/** The request's archive folder, created on first use and stored on the request. */
export async function leadFolder(env: DriveEnv, lead: DriveLead) {
  if (lead.drive_folder_id) return lead.drive_folder_id;
  const { id } = await createFolder(env, [lead.lead_id, lead.company, lead.service].filter(Boolean).join(" | "), await rootFolder(env));
  // Two archive calls at once keep the first folder.
  const won = await env.DB?.prepare(`UPDATE leads SET drive_folder_id = ?2, drive_folder_url = ?3 WHERE lead_id = ?1 AND drive_folder_id IS NULL RETURNING drive_folder_id`)
    .bind(lead.lead_id, id, folderUrl(id)).first<{ drive_folder_id: string }>();
  if (!won && env.DB) {
    const row = await env.DB.prepare(`SELECT drive_folder_id FROM leads WHERE lead_id = ?1`).bind(lead.lead_id).first<{ drive_folder_id: string | null }>();
    lead.drive_folder_id = row?.drive_folder_id ?? id;
  } else {
    lead.drive_folder_id = id;
  }
  return lead.drive_folder_id;
}

/** Copies files into the request's folder. Returns the folder id, or null when Drive is off or fails. */
export async function archive(env: DriveEnv, lead: DriveLead, files: DriveFile[]) {
  if (!driveClient(env) || !(await refreshToken(env))) return null;
  try {
    const folder = await leadFolder(env, lead);
    for (const f of files) await uploadFile(env, folder, f);
    return folder;
  } catch (e) {
    console.error("drive archive failed", lead.lead_id, e);
    return null;
  }
}

export const textFile = (name: string, content: string): DriveFile => ({ name, type: "text/plain; charset=utf-8", bytes: new TextEncoder().encode(content) });
export const htmlFile = (name: string, content: string): DriveFile => ({ name, type: "text/html; charset=utf-8", bytes: new TextEncoder().encode(content) });

// ---------------------------------------------------------------- one-click connection

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The Google account's e-mail from the id_token Google returned to us directly over TLS. */
function emailOf(idToken?: string) {
  try {
    const part = (idToken ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part + "=".repeat((4 - (part.length % 4)) % 4)), (c) => c.charCodeAt(0))));
    return typeof claims.email === "string" ? claims.email.slice(0, 200) : null;
  } catch {
    return null;
  }
}

/** Starts the connection (staff only): a single-use state for ten minutes, and Google's consent page. */
export async function connectUrl(env: DriveEnv, site: string) {
  const state = base64url(crypto.getRandomValues(new Uint8Array(24)));
  await putSetting(env, "drive_oauth_state", JSON.stringify({ state, exp: Date.now() + 10 * 60_000 }));
  const q = new URLSearchParams({
    client_id: env.DRIVE_CLIENT_ID!, redirect_uri: callbackUrl(site), response_type: "code", scope: `${DRIVE_SCOPE} openid email`,
    access_type: "offline", prompt: "consent", state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

/** Removes the connection made from the settings and asks Google to revoke it. */
export async function disconnect(env: DriveEnv) {
  const token = await setting(env, "drive_refresh_token");
  await env.DB!.prepare(`DELETE FROM settings WHERE key IN ('drive_refresh_token', 'drive_account', 'drive_oauth_state')`).run();
  resetDriveToken();
  if (token) await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token }) }).catch(() => null);
}

/**
 * GET /api/drive/callback: Google sends the staff member back here after consent. The state proves
 * the request started from the staff settings; the result goes back to the settings tab.
 */
export async function handleDriveCallback(request: Request, env: DriveEnv) {
  const url = new URL(request.url);
  const site = env.SITE_URL || url.origin;
  const back = (result: string) => Response.redirect(`${site}/ar/admin/quotes/?tab=settings&drive=${result}`, 303);
  if (!driveClient(env) || !env.DB) return back("not_configured");

  let saved: { state?: string; exp?: number } = {};
  try { saved = JSON.parse((await setting(env, "drive_oauth_state")) ?? "{}"); } catch { /* treated as expired */ }
  const state = url.searchParams.get("state") ?? "";
  if (!saved.state || state !== saved.state || (saved.exp ?? 0) < Date.now()) return back("expired");
  await env.DB.prepare(`DELETE FROM settings WHERE key = 'drive_oauth_state'`).run(); // single use

  const code = url.searchParams.get("code");
  if (url.searchParams.get("error") || !code) return back("denied");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ code, client_id: env.DRIVE_CLIENT_ID!, client_secret: env.DRIVE_CLIENT_SECRET!, redirect_uri: callbackUrl(site), grant_type: "authorization_code" }),
  }).catch(() => null);
  if (!res?.ok) {
    console.error("drive connect: token exchange failed", res?.status, (await res?.text().catch(() => ""))?.slice(0, 300));
    return back("token");
  }
  const t = (await res.json()) as { refresh_token?: string; id_token?: string; scope?: string };
  if (!(t.scope ?? "").split(" ").includes(DRIVE_SCOPE)) return back("scope");
  if (!t.refresh_token) return back("no_refresh");

  const account = emailOf(t.id_token);
  // Another Google account cannot write into the previous account's root folder: start a new one.
  const previous = await setting(env, "drive_account");
  if (previous && account && previous !== account) await env.DB.prepare(`DELETE FROM settings WHERE key IN (${ACCOUNT_FOLDERS.map((k) => `'${k}'`).join(", ")})`).run();
  await putSetting(env, "drive_refresh_token", t.refresh_token);
  if (account) await putSetting(env, "drive_account", account);
  else await env.DB.prepare(`DELETE FROM settings WHERE key = 'drive_account'`).run();
  resetDriveToken();
  return back("connected");
}
