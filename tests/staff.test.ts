/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { handleStaff, makeSession, staffEmails, COOKIE } from "../functions/api/staff";
import { handleAdmin } from "../functions/api/admin";
import { d1, freshDb } from "./d1";

describe("staff sign-in by e-mail link", () => {
  let db: DatabaseSync;
  let env: Parameters<typeof handleAdmin>[1];
  let mails: string[];
  const SITE = "https://selorin.co";

  const staff = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    handleStaff(new Request(`${SITE}${path}`, body === undefined ? { headers } : { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } }), env, path);
  const admin = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) =>
    handleAdmin(new Request(`${SITE}${path}`, { ...init, headers }), env, path.split("?")[0]);
  const linkFrom = (mail: string) => /https:\/\/selorin\.co(\/ar\/admin\/[a-z/]*)\?login=([A-Za-z0-9_-]{43})/.exec(mail);
  const cookieFrom = (res: Response) => /selorin_staff=([^;]*)/.exec(res.headers.get("set-cookie") ?? "")?.[1] ?? "";
  async function signIn(next = "/ar/admin/quotes/") {
    await staff("/api/staff/login", { email: "Sales@Selorin.co ", next });
    const m = linkFrom(mails.at(-1)!)!;
    const res = await staff("/api/staff/verify", { token: m[2] });
    return { res, cookie: cookieFrom(res), path: m[1], token: m[2] };
  }

  beforeEach(() => {
    db = freshDb();
    env = { DB: d1(db), EMAIL_DRY_RUN: "true", SITE_URL: SITE };
    mails = [];
    vi.spyOn(console, "log").mockImplementation((m: string) => { if (String(m).startsWith("[dry-run email]")) mails.push(String(m)); });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("sends a one-time link to the company mailbox and turns it into a session", async () => {
    const { res, cookie, path, token } = await signIn();
    expect(mails).toHaveLength(1);
    expect(mails[0]).toContain("to=sales@selorin.co ");
    expect(path).toBe("/ar/admin/quotes/");
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    expect(res.headers.get("set-cookie")).toMatch(/Max-Age=2592000/);

    // The session opens the staff API without ADMIN_TOKEN.
    const leads = await admin("/api/admin/leads", { cookie: `${COOKIE}=${cookie}` });
    expect(leads.status).toBe(200);
    expect(((await (await staff("/api/staff/me", undefined, { cookie: `${COOKIE}=${cookie}` })).json()) as any)).toMatchObject({ email: "sales@selorin.co", via: "session" });

    // The link works once.
    expect((await staff("/api/staff/verify", { token })).status).toBe(401);
  });

  it("answers the same for other addresses but sends them nothing", async () => {
    const res = await staff("/api/staff/login", { email: "someone@gmail.com", next: "/ar/admin/" });
    expect(res.status).toBe(200);
    expect(mails).toEqual([]);
  });

  it("limits links to one a minute per address, and keeps the link inside the staff pages", async () => {
    await staff("/api/staff/login", { email: "sales@selorin.co", next: "https://evil.example/" });
    await staff("/api/staff/login", { email: "sales@selorin.co", next: "/ar/admin/" });
    expect(mails).toHaveLength(1);
    expect(linkFrom(mails[0])![1]).toBe("/ar/admin/quotes/");
  });

  it("refuses an expired link", async () => {
    await staff("/api/staff/login", { email: "sales@selorin.co", next: "/ar/admin/" });
    const token = linkFrom(mails[0])![2];
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect((await staff("/api/staff/verify", { token })).status).toBe(401);
  });

  it("refuses forged, tampered and expired sessions, and cross-site writes", async () => {
    const { cookie } = await signIn();
    const [v, exp, email, sig] = cookie.split(".");
    const other = Buffer.from("boss@gmail.com").toString("base64url");
    for (const bad of [`${v}.${exp}.${other}.${sig}`, `${v}.${Number(exp) + 1}.${email}.${sig}`, "v1.9999999999.c2FsZXNAc2Vsb3Jpbi5jbw.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "nonsense"]) {
      expect((await admin("/api/admin/leads", { cookie: `${COOKIE}=${bad}` })).status).toBe(401);
    }
    const old = await makeSession(env, "sales@selorin.co", Date.now() - 31 * 86400_000);
    expect((await admin("/api/admin/leads", { cookie: `${COOKIE}=${old}` })).status).toBe(401);

    // A write that arrives from another site with the cookie is refused.
    const res = await admin("/api/admin/status", { cookie: `${COOKIE}=${cookie}`, origin: "https://evil.example", "content-type": "application/json" }, { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });

  it("drops access when the address leaves STAFF_EMAILS", async () => {
    const { cookie } = await signIn();
    env = { ...env, STAFF_EMAILS: "office@selorin.co, Ops@Selorin.co" };
    expect(staffEmails(env)).toEqual(["office@selorin.co", "ops@selorin.co"]);
    expect((await admin("/api/admin/leads", { cookie: `${COOKIE}=${cookie}` })).status).toBe(401);
  });

  it("keeps ADMIN_TOKEN working, and signs out by clearing the cookie", async () => {
    env = { ...env, ADMIN_TOKEN: "admintoken" };
    expect((await admin("/api/admin/leads", { authorization: "Bearer admintoken" })).status).toBe(200);
    expect((await admin("/api/admin/leads", { authorization: "Bearer wrong" })).status).toBe(401);
    const out = await staff("/api/staff/logout", {});
    expect(out.headers.get("set-cookie")).toMatch(/selorin_staff=; Path=\/api\/; Max-Age=0/);
  });

  it("needs a database for e-mail sign-in", async () => {
    env = { EMAIL_DRY_RUN: "true" };
    expect((await staff("/api/staff/login", { email: "sales@selorin.co" })).status).toBe(503);
    expect((await admin("/api/admin/leads")).status).toBe(503);
  });
});
