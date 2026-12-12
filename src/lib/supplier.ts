// Supplier registration (/suppliers/): the record kept for each registration, the e-mail to the team,
// the confirmation to the supplier, the summary filed in Google Drive and the rows of the supplier
// register sheet. Pure functions (no I/O), so they are unit tested and shared by the Worker.
import { SAUDI_REGIONS, SUPPLIER_TYPES, displayValue, isVisible, latinDigits, type Field, type Values } from "./forms";
import { clean, riyadhParts } from "./lead";

type Lang = "en" | "ar";

export interface Supplier {
  supplierId: string;
  submittedAt: string; // ISO 8601 UTC
  date: string; // YYYY-MM-DD (Asia/Riyadh)
  time: string; // HH:mm (Asia/Riyadh)
  lang: Lang;
  types: string[];
  company: string;
  crNumber: string; // Latin digits, no spaces, upper case
  vatNumber: string;
  site: string;
  region: string;
  city: string;
  /** Region codes, or ["all"] for the whole Kingdom. */
  coverage: string[];
  contactName: string;
  jobTitle: string;
  email: string;
  phone: string;
  offering: string;
  references: string;
  /** Everything else the supplier answered, with both labels: size, experience and the answers for each type. */
  details: { field: string; ar: string; en: string; valueAr: string; valueEn: string }[];
  sourcePage: string;
  attachments: { name: string; size: number; type: string }[];
}

const str = (v: Values[string] | undefined) => (Array.isArray(v) ? v.join(", ") : (v ?? "")).trim();
const list = (v: Values[string] | undefined) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => x.trim()).filter(Boolean);
const oneLine = (s: string, max = 200) => clean(s, max).replace(/[\r\n\t]+/g, " ").trim();

export const formatSupplierId = (year: number, seq: number) => `SUP-${year}-${String(seq).padStart(6, "0")}`;
export const SUPPLIER_ID = /^SUP-\d{4}-\d{6}$/;

/** The same registration number written with spaces, dashes or Arabic digits is the same number. */
export const normalizeCr = (s: string) => latinDigits(s).replace(/[\s-]+/g, "").toUpperCase().slice(0, 30);

const CORE = new Set(["supplierTypes", "company", "crNumber", "vatNumber", "companySite", "region", "city", "coverage", "offering", "references", "contactName", "jobTitle", "email", "phone"]);

export function buildSupplier(args: { supplierId: string; values: Values; fields: Field[]; now: Date; attachments: Supplier["attachments"] }): Supplier {
  const { values, fields } = args;
  const { date, time } = riyadhParts(args.now);
  const known = (codes: string[], options: { value: string }[]) => codes.filter((c) => options.some((o) => o.value === c));
  const regions = known(list(values.coverage), [{ value: "all" }, ...SAUDI_REGIONS]);
  const everywhere = regions.includes("all") || SAUDI_REGIONS.every((r) => regions.includes(r.value));
  return {
    supplierId: args.supplierId,
    submittedAt: args.now.toISOString(),
    date, time,
    lang: values.lang === "ar" ? "ar" : "en",
    types: known(list(values.supplierTypes), SUPPLIER_TYPES),
    company: oneLine(str(values.company), 160),
    crNumber: normalizeCr(str(values.crNumber)),
    vatNumber: latinDigits(oneLine(str(values.vatNumber), 15)),
    site: oneLine(str(values.companySite), 200),
    region: known([str(values.region)], SAUDI_REGIONS)[0] ?? "",
    city: oneLine(str(values.city), 80),
    coverage: everywhere ? ["all"] : regions,
    contactName: oneLine(str(values.contactName), 120),
    jobTitle: oneLine(str(values.jobTitle), 120),
    email: oneLine(str(values.email), 160),
    phone: latinDigits(oneLine(str(values.phone), 30)),
    offering: clean(str(values.offering)),
    references: clean(str(values.references), 2000),
    details: fields
      .filter((f) => !CORE.has(f.name) && isVisible(f, values) && str(values[f.name]))
      .map((f) => ({ field: f.name, ar: f.label.ar, en: f.label.en, valueAr: oneLine(displayValue(f, values[f.name], "ar"), 600), valueEn: oneLine(displayValue(f, values[f.name], "en"), 600) })),
    sourcePage: oneLine(str(values.sourcePage), 300),
    attachments: args.attachments,
  };
}

const label = (options: { value: string; en: string; ar: string }[], code: string, lang: Lang) => options.find((o) => o.value === code)?.[lang] ?? code;
const sep = (lang: Lang) => (lang === "ar" ? "، " : ", ");

export const typesText = (s: Supplier, lang: Lang = "ar") => s.types.map((t) => label(SUPPLIER_TYPES, t, lang)).join(sep(lang));
export const regionText = (s: Supplier, lang: Lang = "ar") => (s.region ? label(SAUDI_REGIONS, s.region, lang) : "");

/** Regions served. With `expand`, "whole Kingdom" also lists every region, so a filter on one region finds it. */
export function coverageText(s: Supplier, lang: Lang = "ar", expand = false) {
  if (s.coverage.includes("all")) {
    const all = lang === "ar" ? "جميع مناطق المملكة" : "All regions of the Kingdom";
    return expand ? `${all} (${SAUDI_REGIONS.map((r) => r[lang]).join(sep(lang))})` : all;
  }
  return s.coverage.map((r) => label(SAUDI_REGIONS, r, lang)).join(sep(lang));
}

const NONE = "غير مذكور";
const kb = (n: number) => `${Math.max(1, Math.ceil(n / 1024))} KB`;

export function supplierSubject(s: Supplier) {
  return oneLine(["تسجيل مورد جديد", s.supplierId, s.company, typesText(s), regionText(s)].filter(Boolean).join(" | "), 180);
}

/** The registration in sections, with Arabic labels: the team's e-mail and the Drive summary share it. */
function sections(s: Supplier): [string, [string, string][]][] {
  return [
    ["التسجيل", [["رقم التسجيل", s.supplierId], ["تاريخ التسجيل", `${s.date} ${s.time} بتوقيت الرياض`], ["الفئات", typesText(s) || NONE]]],
    ["المنشأة", [
      ["الاسم النظامي", s.company],
      ["الرقم الوطني الموحد أو السجل التجاري أو وثيقة العمل الحر", s.crNumber],
      ["الرقم الضريبي", s.vatNumber || NONE],
      ["الموقع الإلكتروني", s.site || NONE],
      ["المقر الرئيسي", [s.city, regionText(s)].filter(Boolean).join("، ")],
      ["المناطق التي يخدمها", coverageText(s)],
    ]],
    ["المنتجات والخدمات", [
      ...s.details.map((d) => [d.ar, d.valueAr] as [string, string]),
      ["نبذة", s.offering || NONE],
      ["أبرز العملاء أو المشاريع", s.references || NONE],
    ]],
    ["مسؤول التواصل", [["الاسم", s.contactName], ["المسمى الوظيفي", s.jobTitle || NONE], ["البريد الإلكتروني", s.email], ["الجوال", s.phone]]],
    ["المرفقات", [
      ["الملفات", s.attachments.length ? s.attachments.map((a) => `${a.name} (${kb(a.size)})`).join("، ") : "لا يوجد"],
      ["لغة النموذج", s.lang === "ar" ? "العربية" : "الإنجليزية"],
      ["صفحة التسجيل", s.sourcePage || NONE],
    ]],
  ];
}

/** Where the registration is filed, and whether the same registration number came in before. */
export interface SupplierNotes { driveUrl?: string | null; previous?: string | null }

function noteLines(n: SupplierNotes) {
  return [
    n.driveUrl ? `مجلد المورد في Google Drive (البيانات والمرفقات): ${n.driveUrl}` : "",
    n.previous ? `تنبيه: سبق تسجيل الرقم نفسه برقم التسجيل ${n.previous}. راجع المجلدين قبل اعتماد المورد.` : "",
  ].filter(Boolean);
}

export function supplierText(s: Supplier, n: SupplierNotes = {}) {
  const notes = noteLines(n);
  return (notes.length ? `${notes.join("\n")}\n\n` : "") + sections(s).map(([title, rows]) => `${title}\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}`).join("\n\n");
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function table(s: Supplier) {
  return sections(s).map(([title, rows]) => `
    <tr><td colspan="2" style="padding:22px 0 8px;font:600 13px/1.4 Tahoma,Arial,sans-serif;color:#0B3B2A;border-bottom:1px solid #E3E0D8">${esc(title)}</td></tr>
    ${rows.map(([k, v]) => `<tr><td style="padding:8px 0 8px 16px;width:210px;vertical-align:top;font:13px/1.6 Tahoma,Arial,sans-serif;color:#6B6F6C">${esc(k)}</td><td style="padding:8px 0;font:14px/1.7 Tahoma,Arial,sans-serif;color:#121614;white-space:pre-wrap">${esc(v)}</td></tr>`).join("")}`).join("");
}

export function supplierHtml(s: Supplier, n: SupplierNotes = {}) {
  return `<!doctype html><html lang="ar" dir="rtl"><body style="margin:0;background:#F7F6F2;padding:24px">
  <table role="presentation" dir="rtl" width="100%" style="max-width:680px;margin:0 auto;background:#fff;border:1px solid #E3E0D8;border-radius:8px;padding:28px 32px;text-align:right">
    <tr><td colspan="2" style="font:600 20px/1.4 Tahoma,Arial,sans-serif;color:#121614;padding-bottom:4px">${esc(supplierSubject(s))}</td></tr>
    ${n.driveUrl ? `<tr><td colspan="2" style="padding:16px 0 4px"><a href="${esc(n.driveUrl)}" style="display:inline-block;background:#0B3B2A;color:#ffffff;font:600 15px/1.2 Tahoma,Arial,sans-serif;padding:13px 22px;border-radius:6px;text-decoration:none">فتح مجلد المورد في Google Drive</a></td></tr>` : ""}
    ${n.previous ? `<tr><td colspan="2" style="padding:12px 14px;margin-top:8px;background:#FFF6E5;border-radius:6px;font:13px/1.7 Tahoma,Arial,sans-serif;color:#7A4B00">سبق تسجيل الرقم نفسه برقم التسجيل <b>${esc(n.previous)}</b>. راجع المجلدين قبل اعتماد المورد.</td></tr>` : ""}
    <tr><td colspan="2" style="padding-top:10px;font:13px/1.6 Tahoma,Arial,sans-serif;color:#6B6F6C">للتواصل مع ${esc(s.contactName)} رُدّ على هذا البريد مباشرة.</td></tr>
    ${table(s)}
  </table></body></html>`;
}

/** The summary filed in the supplier's Drive folder (imported by Drive as a Google Doc). */
export function supplierDoc(s: Supplier) {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(s.supplierId)}</title></head>
  <body dir="rtl" style="font-family:Tahoma,Arial,sans-serif;direction:rtl;text-align:right">
  <h1 dir="rtl">${esc(s.company)}</h1>
  <p dir="rtl">${esc(`${s.supplierId} | ${typesText(s)} | ${[s.city, regionText(s)].filter(Boolean).join("، ")}`)}</p>
  <table dir="rtl" style="border-collapse:collapse;width:100%">${table(s)}</table>
  </body></html>`;
}

/** Confirmation sent to the supplier, in the language of the form. */
export function supplierConfirmation(s: Supplier) {
  if (s.lang === "ar") {
    return {
      subject: `استلمنا تسجيل منشأتكم في سجل موردي سيلورين (${s.supplierId})`,
      text: `مرحباً ${s.contactName}،\n\nشكراً لتسجيل «${s.company}» في سجل موردي سيلورين. استلمنا بياناتكم ومرفقاتكم، وسيراجعها فريقنا، ونتواصل معكم عند وجود مشروع يحتاج إلى منتجاتكم أو خدماتكم في المناطق التي تخدمونها.\n\nرقم التسجيل: ${s.supplierId}\n\nلتحديث بياناتكم لاحقاً، رُدّوا على هذا البريد مع ذكر رقم التسجيل.\n\nسيلورين للاستشارات والخدمات البيئية\nsales@selorin.co · +966 55 015 6887`,
    };
  }
  return {
    subject: `We have received your supplier registration (${s.supplierId})`,
    text: `Dear ${s.contactName},\n\nThank you for registering ${s.company} with Selorin's supplier register. We have received your details and documents. Our team will review them and contact you when a project needs your products or services in the regions you serve.\n\nRegistration number: ${s.supplierId}\n\nTo update your details later, reply to this email and quote your registration number.\n\nSelorin Environmental Advisory & Services\nsales@selorin.co · +966 55 015 6887`,
  };
}

// ---------------------------------------------------------------- the supplier register (a Google Sheet in Drive)

export const REGISTER_COLUMNS = [
  "رقم التسجيل", "تاريخ التسجيل", "الاسم النظامي", "الفئات", ...SUPPLIER_TYPES.map((t) => t.ar), "منطقة المقر", "مدينة المقر", "المناطق التي يخدمها",
  "الرقم الوطني الموحد أو السجل التجاري", "الرقم الضريبي", "مسؤول التواصل", "المسمى الوظيفي", "البريد الإلكتروني", "الجوال", "الموقع الإلكتروني",
  "التفاصيل", "نبذة", "أبرز العملاء أو المشاريع", "مجلد Google Drive",
];

/** One spreadsheet cell: quoted, and never read as a formula (a leading = + - @ gets an invisible mark first). */
export function csvCell(v: string) {
  const text = /^[=+\-@\t\r]/.test(v) ? `\u200E${v}` : v;
  return `"${text.replace(/"/g, '""')}"`;
}

export function registerRow(s: Supplier, driveUrl?: string | null) {
  return [
    s.supplierId, `${s.date} ${s.time}`, s.company, typesText(s), ...SUPPLIER_TYPES.map((t) => (s.types.includes(t.value) ? "نعم" : "")),
    regionText(s), s.city, coverageText(s, "ar", true), s.crNumber, s.vatNumber, s.contactName, s.jobTitle, s.email, s.phone, s.site,
    s.details.map((d) => `${d.ar}: ${d.valueAr}`).join(" | "), s.offering.replace(/\s+/g, " "), s.references.replace(/\s+/g, " "), driveUrl ?? "",
  ];
}

/** The whole register as CSV, rows in the order given (the Worker passes the newest first). Drive imports it into the register sheet. */
export function registerCsv(rows: { supplier: Supplier; driveUrl?: string | null }[]) {
  const lines = [REGISTER_COLUMNS, ...rows.map((r) => registerRow(r.supplier, r.driveUrl))].map((cells) => cells.map(csvCell).join(","));
  return `${lines.join("\r\n")}\r\n`;
}
