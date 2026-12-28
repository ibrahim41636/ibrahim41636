import { describe, expect, it } from "vitest";
import { checkDocuments, checkUploads, safeName } from "../src/lib/uploads";

// Allocate the buffer directly: building an 11 MB plain array and spreading it took seconds and timed the test out.
const file = (name: string, bytes: number[], size = bytes.length) => {
  const buf = new Uint8Array(Math.max(size, bytes.length));
  buf.set(bytes);
  return new File([buf], name);
};
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];

describe("uploads", () => {
  it("accepts a real PDF", async () => expect((await checkUploads([file("report.pdf", PDF)])).ok).toBe(true));
  it("rejects a disguised executable", async () => {
    const r = await checkUploads([file("invoice.pdf", [0x4d, 0x5a, 0x90, 0x00])]);
    expect(r).toMatchObject({ ok: false, error: "type" });
  });
  it("rejects disallowed extensions", async () => expect(await checkUploads([file("run.exe", PDF)])).toMatchObject({ ok: false, error: "type" }));
  it("enforces the total size limit", async () => expect(await checkUploads([file("a.pdf", PDF, 11 * 1024 * 1024)])).toMatchObject({ ok: false, error: "too_large" }));
  it("enforces the file count limit", async () => expect(await checkUploads(Array.from({ length: 6 }, (_, i) => file(`${i}.pdf`, PDF)))).toMatchObject({ ok: false, error: "too_many" }));
  it("counts the facility documents in the 10 MB total", async () => {
    expect(await checkUploads([file("a.pdf", PDF, 6 * 1024 * 1024)], 5 * 1024 * 1024)).toMatchObject({ ok: false, error: "too_large" });
  });
  it("sanitises file names", () => {
    expect(safeName("../../etc/passwd.pdf")).toBe("etc_passwd.pdf");
    expect(safeName("تقرير الموقع.pdf")).toBe("تقرير_الموقع.pdf");
  });
});

describe("facility documents on a quote request", () => {
  const JPG = [0xff, 0xd8, 0xff, 0xe0];
  it("requires the commercial registration and leaves the municipal licence optional", async () => {
    expect(await checkDocuments({})).toEqual({ ok: false, errors: { crDocument: "required" } });
    const r = await checkDocuments({ crDocument: [file("سجل تجاري.pdf", PDF)] });
    expect(r).toMatchObject({ ok: true, bytes: PDF.length });
    if (r.ok) expect(r.files.map((f) => f.name)).toEqual(["CR_سجل_تجاري.pdf"]);
  });
  it("names every document so staff can tell them apart", async () => {
    const r = await checkDocuments({
      crDocument: [file("cr.pdf", PDF)], municipalLicense: [file("licence.jpg", JPG)],
      nationalAddress: [file("address.pdf", PDF)], taxCertificate: [file("vat.png", [0x89, 0x50, 0x4e, 0x47])],
    });
    expect(r.ok && r.files.map((f) => f.name)).toEqual(["CR_cr.pdf", "Municipal_licence_licence.jpg", "National_address_address.pdf", "Tax_certificate_vat.png"]);
  });
  it("rejects a disguised, wrong or doubled file", async () => {
    expect(await checkDocuments({ crDocument: [file("cr.pdf", [0x4d, 0x5a, 0x90, 0x00])] })).toEqual({ ok: false, errors: { crDocument: "invalid" } });
    expect(await checkDocuments({ crDocument: [file("cr.docx", [0x50, 0x4b, 0x03, 0x04])] })).toEqual({ ok: false, errors: { crDocument: "invalid" } });
    expect(await checkDocuments({ crDocument: [file("a.pdf", PDF), file("b.pdf", PDF)] })).toEqual({ ok: false, errors: { crDocument: "invalid" } });
    expect(await checkDocuments({ crDocument: [file("cr.pdf", PDF)], municipalLicense: [file("l.exe", PDF)] })).toEqual({ ok: false, errors: { municipalLicense: "invalid" } });
    expect(await checkDocuments({ crDocument: [file("cr.pdf", PDF)], taxCertificate: [file("vat.pdf", [0x4d, 0x5a])] })).toEqual({ ok: false, errors: { taxCertificate: "invalid" } });
  });
  it("ignores an empty file input as if nothing was chosen", async () => {
    expect(await checkDocuments({ crDocument: [new File([], "")] })).toEqual({ ok: false, errors: { crDocument: "required" } });
  });
});
