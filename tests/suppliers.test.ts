// Supplier registration (/suppliers/): the form rules, the record and its e-mails, the register
// sheet, and the /api/suppliers handler end to end on a real schema (node:sqlite).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { fieldsFor, validate, type Values } from "../src/lib/forms";
import {
  REGISTER_COLUMNS, SUPPLIER_ID, buildSupplier, coverageText, csvCell, normalizeCr, registerCsv, supplierConfirmation, supplierHtml, supplierSubject, supplierText,
} from "../src/lib/supplier";
import { handleSupplierPost, type SupplierEnv } from "../functions/api/suppliers";
import { resetDriveToken } from "../functions/api/drive";
import { PDF, d1, freshDb } from "./d1";

const base: Values = {
  lang: "ar",
  supplierTypes: ["equipment"],
  company: "شركة الهواء النقي للتجارة",
  crNumber: "1010 123 456",
  region: "riyadh",
  city: "الرياض",
  coverage: ["riyadh", "eastern"],
  equipmentTypes: ["air-quality", "dust"],
  supplyModes: ["sale", "rental"],
  offering: "نوفر أجهزة رصد جودة الهواء والغبار مع التركيب والمعايرة.",
  contactName: "سارة",
  email: "sara@pureair.sa",
  phone: "0550000000",
  consent: "yes",
};

const supplier = (values: Values = base) => buildSupplier({
  supplierId: "SUP-2026-000001", values, fields: fieldsFor("supplier", undefined), now: new Date("2026-12-12T07:30:00Z"), attachments: [],
});

describe("supplier form", () => {
  it("accepts a complete equipment registration", () => {
    expect(validate("supplier", base).errors).toEqual({});
  });

  it("asks only the questions of the types picked", () => {
    expect(validate("supplier", { ...base, supplierTypes: [] }).errors.supplierTypes).toBe("required");
    const eq = validate("supplier", { ...base, equipmentTypes: [], supplyModes: [] }).errors;
    expect(eq).toMatchObject({ equipmentTypes: "required", supplyModes: "required" });
    expect(eq.labTests).toBeUndefined();
    expect(eq.consultantKind).toBeUndefined();

    // Two types at once: both sets of questions apply.
    const both = validate("supplier", { ...base, supplierTypes: ["equipment", "laboratory"] }).errors;
    expect(Object.keys(both).sort()).toEqual(["labAccreditation", "labTests"]);
    const ev = validate("supplier", { ...base, supplierTypes: ["ev-charging"] }).errors;
    expect(Object.keys(ev).sort()).toEqual(["chargerTypes", "evServices"]);
    expect(validate("supplier", { ...base, supplierTypes: ["consultant"] }).errors).toMatchObject({ consultantKind: "required", consultingFields: "required" });
    expect(validate("supplier", { ...base, supplierTypes: ["other"] }).errors).toEqual({ otherServices: "required" });
    expect(validate("supplier", { ...base, supplierTypes: ["unknown"] }).errors.supplierTypes).toBe("invalid");
  });

  it("checks the registration and VAT numbers, in Arabic or Latin digits", () => {
    expect(validate("supplier", { ...base, crNumber: "١٠١٠١٢٣٤٥٦" }).errors.crNumber).toBeUndefined();
    expect(validate("supplier", { ...base, crNumber: "12" }).errors.crNumber).toBe("invalid");
    expect(validate("supplier", { ...base, crNumber: "<b>1234</b>" }).errors.crNumber).toBe("invalid");
    expect(validate("supplier", { ...base, vatNumber: "300000000000003" }).errors.vatNumber).toBeUndefined();
    expect(validate("supplier", { ...base, vatNumber: "٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣" }).errors.vatNumber).toBeUndefined();
    expect(validate("supplier", { ...base, vatNumber: "123456789012345" }).errors.vatNumber).toBe("invalid");
    expect(validate("supplier", { ...base, region: "paris" }).errors.region).toBe("invalid");
    expect(validate("supplier", { ...base, consent: "" }).errors.consent).toBe("required");
  });
});

describe("supplier record and e-mails", () => {
  it("keeps the registration number in one form and the regions it serves", () => {
    expect(normalizeCr(" ١٠١٠-123 456 ")).toBe("1010123456");
    const s = supplier();
    expect(s.crNumber).toBe("1010123456");
    expect(s.coverage).toEqual(["riyadh", "eastern"]);
    expect(coverageText(s)).toBe("منطقة الرياض، المنطقة الشرقية");
    expect(supplier({ ...base, coverage: ["all", "riyadh"] }).coverage).toEqual(["all"]);
    const every = ["riyadh", "makkah", "madinah", "eastern", "qassim", "asir", "tabuk", "hail", "northern-borders", "jazan", "najran", "al-baha", "al-jouf"];
    const all = supplier({ ...base, coverage: every });
    expect(all.coverage).toEqual(["all"]);
    expect(coverageText(all)).toBe("جميع مناطق المملكة");
    expect(coverageText(all, "ar", true)).toContain("منطقة الجوف");
  });

  it("lists the answers of the types picked, not stray fields", () => {
    const s = supplier({ ...base, labTests: ["water"], brands: "Acme" });
    expect(s.details.map((d) => d.field)).toEqual(["equipmentTypes", "supplyModes", "brands"]);
    expect(s.details[0].valueAr).toContain("جودة الهواء");
  });

  it("writes a clear subject, the Drive link and a repeat warning", () => {
    const s = supplier();
    expect(supplierSubject(s)).toBe("تسجيل مورد جديد | SUP-2026-000001 | شركة الهواء النقي للتجارة | أجهزة ومعدات | منطقة الرياض");
    const text = supplierText(s, { driveUrl: "https://drive.google.com/drive/folders/x", previous: "SUP-2026-000000" });
    expect(text).toContain("https://drive.google.com/drive/folders/x");
    expect(text).toContain("SUP-2026-000000");
    expect(text).toContain("الرقم الوطني الموحد أو السجل التجاري أو وثيقة العمل الحر: 1010123456");
    const html = supplierHtml({ ...s, company: "<script>x</script>" }, { driveUrl: "https://drive.google.com/drive/folders/x" });
    expect(html).toContain('dir="rtl"');
    expect(html).not.toContain("<script>x");
    expect(html).toContain("فتح مجلد المورد في Google Drive");
    expect(supplierConfirmation(s).subject).toContain("SUP-2026-000001");
    expect(supplierConfirmation({ ...s, lang: "en" }).text).toContain("Registration number: SUP-2026-000001");
  });

  it("builds the register sheet without letting a cell run as a formula", () => {
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("=HYPERLINK(1)")).toBe('"‎=HYPERLINK(1)"');
    expect(csvCell("+966")).toBe('"‎+966"');
    const csv = registerCsv([{ supplier: supplier(), driveUrl: "https://drive.google.com/drive/folders/x" }]);
    const [head, row] = csv.trimEnd().split("\r\n");
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
    expect(head.split('","').length).toBe(REGISTER_COLUMNS.length);
    expect(row.split('","').length).toBe(REGISTER_COLUMNS.length);
    expect(row).toContain('"نعم"');
    expect(row).toContain("https://drive.google.com/drive/folders/x");
  });
});

// ---------------------------------------------------------------- /api/suppliers end to end

describe("POST /api/suppliers", () => {
  let db: DatabaseSync;
  let env: SupplierEnv;
  let pending: Promise<unknown>[];
  let mails: string[];
  let calls: { url: string; init: RequestInit }[];

  const form = (values: Values, files: File[] = []) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ ...values, startedAt: String(Date.now() - 60_000) })) for (const x of ([] as string[]).concat(v)) f.append(k, x);
    for (const file of files) f.append("attachments", file);
    return f;
  };
  const post = async (values: Values = base, opts: { files?: File[]; json?: boolean; origin?: string; ip?: string } = {}) => {
    const headers: Record<string, string> = { origin: opts.origin ?? "https://selorin.co", "cf-connecting-ip": opts.ip ?? "203.0.113.7" };
    if (opts.json !== false) headers.accept = "application/json";
    const res = await handleSupplierPost(new Request("https://selorin.co/api/suppliers", { method: "POST", body: form(values, opts.files), headers }), env, (p) => pending.push(p), 2000);
    await Promise.all(pending);
    pending = [];
    return res;
  };
  const rows = () => db.prepare("SELECT supplier_id, types, cr_number, region, coverage, delivered, drive_folder_url FROM suppliers ORDER BY supplier_id").all();
  const setting = (key: string) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;

  beforeEach(() => {
    db = freshDb();
    env = { DB: d1(db), EMAIL_DRY_RUN: "true", SITE_URL: "https://selorin.co" };
    pending = [];
    mails = [];
    calls = [];
    resetDriveToken();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation((m: unknown) => { mails.push(String(m)); });
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "at_1", expires_in: 3600 });
      return Response.json({ id: `f${++n}` });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("saves the registration with its own number and e-mails the team", async () => {
    const res = await post(base, { files: [new File([PDF], "profile.pdf", { type: "application/pdf" })] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; requestId: string };
    expect(body.ok).toBe(true);
    expect(body.requestId).toMatch(SUPPLIER_ID);
    expect(body.requestId.endsWith("-000001")).toBe(true);
    expect(rows()).toEqual([{ supplier_id: body.requestId, types: "equipment", cr_number: "1010123456", region: "riyadh", coverage: "riyadh,eastern", delivered: 1, drive_folder_url: null }]);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toContain("to=sales@selorin.co");
    expect(mails[0]).toContain("reply-to=sara@pureair.sa");
    expect(mails[0]).toContain("attachments=profile.pdf");
    expect(mails[0]).toContain(`subject=تسجيل مورد جديد | ${body.requestId}`);
    expect(fetch).not.toHaveBeenCalled(); // Drive is not set up here
    // The project centre and its timers never see suppliers.
    expect(db.prepare("SELECT COUNT(*) AS n FROM leads").get()).toEqual({ n: 0 });
  });

  it("sends to the suppliers address, confirms to the supplier, and flags a repeat", async () => {
    env = { ...env, SUPPLIERS_EMAIL: "suppliers@selorin.co", SEND_CONFIRMATION: "true" };
    await post();
    expect(mails.map((m) => /to=\S+/.exec(m)?.[0])).toEqual(["to=suppliers@selorin.co", "to=sara@pureair.sa"]);
    mails = [];
    await post({ ...base, crNumber: "1010-123-456", email: "ali@pureair.sa" }, { ip: "203.0.113.8" });
    expect(mails[0]).toContain("سبق تسجيل الرقم نفسه برقم التسجيل SUP-");
    expect(rows().map((r) => (r as { supplier_id: string }).supplier_id.slice(-6))).toEqual(["000001", "000002"]);
  });

  it("files each registration in Drive and keeps the register sheet up to date", async () => {
    env = { ...env, DRIVE_CLIENT_ID: "cid", DRIVE_CLIENT_SECRET: "secret", DRIVE_REFRESH_TOKEN: "refresh" };
    const res = await post(base, { files: [new File([PDF], "profile.pdf", { type: "application/pdf" })] });
    const { requestId } = (await res.json()) as { requestId: string };
    const meta = (c: { init: RequestInit }) => {
      const text = new TextDecoder().decode(c.init.body as Uint8Array);
      return JSON.parse(text.slice(text.indexOf("{"), text.indexOf("}\r\n") + 1));
    };
    const drive = calls.filter((c) => c.url !== "https://oauth2.googleapis.com/token");
    expect(JSON.parse(String(drive[0].init.body))).toEqual({ name: "Selorin Suppliers | سجل موردي سيلورين", mimeType: "application/vnd.google-apps.folder" });
    expect(JSON.parse(String(drive[1].init.body))).toEqual({ name: `${requestId} | شركة الهواء النقي للتجارة | أجهزة ومعدات | منطقة الرياض`, mimeType: "application/vnd.google-apps.folder", parents: ["f1"] });
    const uploads = drive.slice(2, 4).map(meta);
    expect(uploads).toContainEqual({ name: `${requestId} | بيانات التسجيل`, parents: ["f2"], mimeType: "application/vnd.google-apps.document" });
    expect(uploads).toContainEqual({ name: "profile.pdf", parents: ["f2"] });
    expect(meta(drive[4])).toEqual({ name: "سجل الموردين | Supplier register", parents: ["f1"], mimeType: "application/vnd.google-apps.spreadsheet" });
    expect(new TextDecoder().decode(drive[4].init.body as Uint8Array)).toContain(requestId);
    expect(rows()[0]).toMatchObject({ delivered: 1, drive_folder_url: "https://drive.google.com/drive/folders/f2" });
    expect(setting("drive_suppliers_root_id")).toBe("f1");
    expect(setting("drive_suppliers_sheet_id")).toBe("f5");
    expect(mails[0]).toContain("https://drive.google.com/drive/folders/f2");

    // The next registration goes into the same root, and the sheet is replaced in place.
    calls = [];
    await post({ ...base, company: "مختبرات الخليج", crNumber: "2050111222", supplierTypes: ["laboratory"], labTests: ["water"], labAccreditation: "accredited", coverage: ["all"] }, { ip: "203.0.113.9" });
    const next = calls.filter((c) => c.url !== "https://oauth2.googleapis.com/token");
    expect(JSON.parse(String(next[0].init.body)).parents).toEqual(["f1"]);
    const patch = next.find((c) => c.init.method === "PATCH")!;
    expect(patch.url).toContain("/upload/drive/v3/files/f5?uploadType=media");
    const csv = new TextDecoder().decode(patch.init.body as Uint8Array);
    expect(csv.indexOf("مختبرات الخليج")).toBeLessThan(csv.indexOf("شركة الهواء النقي")); // newest first
    expect(csv).toContain("جميع مناطق المملكة");
  });

  it("still e-mails the team when Drive is down", async () => {
    env = { ...env, DRIVE_CLIENT_ID: "cid", DRIVE_CLIENT_SECRET: "secret", DRIVE_REFRESH_TOKEN: "refresh" };
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    const res = await post();
    expect(res.status).toBe(200);
    expect(mails).toHaveLength(1);
    expect(mails[0]).not.toContain("drive.google.com");
    expect(rows()[0]).toMatchObject({ delivered: 1, drive_folder_url: null });
  });

  it("rejects bad input, other sites and repeated sending", async () => {
    const bad = await post({ ...base, crNumber: "", equipmentTypes: [] });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { errors: Record<string, string> }).errors).toEqual({ crNumber: "required", equipmentTypes: "required" });
    expect((await post(base, { origin: "https://evil.example" })).status).toBe(403);
    const bin = await post(base, { files: [new File([new Uint8Array([1, 2, 3, 4])], "x.exe")] });
    expect(bin.status).toBe(422);
    for (let i = 0; i < 5; i++) expect((await post(base)).status).toBe(200);
    expect((await post(base)).status).toBe(429);
    expect((await post(base, { ip: "198.51.100.1" })).status).toBe(200);
  });

  it("quietly drops bots", async () => {
    const res = await post({ ...base, website: "http://spam" });
    expect(res.status).toBe(200);
    expect(rows()).toEqual([]);
    expect(mails).toEqual([]);
  });

  it("redirects a plain form post to the thank-you page", async () => {
    const res = await post(base, { json: false });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(/^https:\/\/selorin\.co\/ar\/suppliers\/received\/\?id=SUP-\d{4}-000001$/);
  });

  it("tells the supplier when nothing could keep the registration", async () => {
    env = { EMAIL_DRY_RUN: undefined, RESEND_API_KEY: undefined };
    const res = await post();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, error: "delivery", reason: "no_key" });
  });
});
