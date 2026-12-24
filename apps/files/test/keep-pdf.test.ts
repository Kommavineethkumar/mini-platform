// A PDF another app made from one in the workspace (`files.pdf.keep.v1`), such as the Reader's filled copy of a form.
import { describe, expect, it } from "vitest";
import { isPdfHead, pdfName } from "../src/keepPdf";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import manifest from "../manifest.json";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
const make = () => { const f = fakeCtx(); f.files.set("Flat/Lease.pdf", { content: "%PDF-1.4 as it was" } as never); return f; };
const keep = (f: ReturnType<typeof fakeCtx>, input: Record<string, unknown> = {}) => worker["files.pdf.keep.v1"]({ beside: "Flat/Lease.pdf", name: "Lease (filled in).pdf", data: PDF.toString("base64"), ...input } as never, f.ctx);

describe("keeping a PDF beside the one it was made from", () => {
  it("writes the bytes as they came, never over anything, and leaves the original", async () => {
    const f = make(), before = JSON.stringify(f.files.get("Flat/Lease.pdf"));
    await expect(keep(f)).resolves.toEqual({ path: "Flat/Lease (filled in).pdf", name: "Lease (filled in).pdf", bytes: PDF.length });
    await expect(keep(f)).resolves.toMatchObject({ path: "Flat/Lease (filled in) 2.pdf" });
    expect(f.files.get("Flat/Lease (filled in).pdf")?.raw?.equals(PDF)).toBe(true);
    expect(JSON.stringify(f.files.get("Flat/Lease.pdf"))).toBe(before);
  });
  it("refuses what is no PDF, is damaged, or has nothing to go beside", async () => {
    await expect(keep(make(), { data: Buffer.from("<html>").toString("base64") })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(keep(make(), { data: "%%%" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(keep(make(), { data: "" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(keep(make(), { beside: "Flat/Gone.pdf" })).rejects.toMatchObject({ code: "not_found" });
    await expect(keep(make(), { beside: "../x.pdf" })).rejects.toBeTruthy();
    await expect(keep(make(), { beside: "Flat" })).rejects.toMatchObject({ code: "not_found" });
  });
  it("makes a name that stays in the folder and ends in .pdf", () => {
    expect(["Lease", "../../etc/x.PDF", "a/b:c?.pdf", "  ", "con.pdf", "..hidden.pdf"].map(pdfName)).toEqual(["Lease.pdf", "etc x.pdf", "a b c.pdf", "Document.pdf", "con document.pdf", "hidden.pdf"]);
    expect([isPdfHead([...Buffer.from("%PDF-1")]), isPdfHead([1, 2]), isPdfHead(null)]).toEqual([true, false, false]);
  });
  it("the manifest says what it does", () => { expect(manifest.actions.find((a) => a.id === "files.pdf.keep.v1")).toMatchObject({ sideEffect: "local", handler: "worker" }); });
});
