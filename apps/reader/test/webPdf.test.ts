// The rules for a PDF from the web (src/home/webPdf.ts): what counts as an address, who may start one, and what is said when it fails.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ASK_FRESH_MS, askedFromWeb, getPdf, howFar, whyNot, webAddress } from "../src/home/webPdf";

const refusal = (reason: string, message: string, code = "forbidden") => ({ code, message, detail: { reason } });

describe("a web address where a path is typed", () => {
  it("takes whole addresses, and ones copied without https", () => {
    expect(webAddress(" https://example.org/a.pdf ")).toBe("https://example.org/a.pdf");
    expect(webAddress("arxiv.org/pdf/2301.00001")).toBe("https://arxiv.org/pdf/2301.00001");
    expect(webAddress("www.example.museum/a.pdf")).toBe("https://www.example.museum/a.pdf");
  });
  it("leaves paths, words and unsafe addresses alone", () => {
    for (const t of ["", "notes/a.pdf", "papers.old/a.pdf", "a.pdf", ["$", "{workspace}/a.pdf"].join(""), "/Users/pat/a.pdf", "file:///a.pdf", "javascript:alert(1)", "https://me:pw@example.org/a.pdf", "https://", "see https://example.org/a.pdf", `https://example.org/${"a".repeat(4000)}`]) expect(webAddress(t), t).toBeNull();
  });
});

describe("an address another app names", () => {
  const web = (over = {}) => ({ web: { url: "https://example.org/a.pdf", at: 1000, ...over } });
  it("starts at once only for a press just made in the Browser", () => {
    expect(askedFromWeb(web(), "dev.mini.browser", 2000)).toEqual({ url: "https://example.org/a.pdf", now: true });
    expect(askedFromWeb(web(), "org.other.app", 2000)?.now).toBe(false);
    expect(askedFromWeb(web(), undefined, 2000)?.now).toBe(false);
  });
  it("is over once it is old, and is nothing without a web address", () => {
    expect(askedFromWeb(web(), "dev.mini.browser", 1000 + ASK_FRESH_MS + 1)).toBeNull();
    for (const p of [null, {}, { path: "a.pdf" }, { web: "https://example.org/a.pdf" }, web({ at: undefined }), web({ url: "a.pdf" }), web({ url: "file:///a.pdf" })]) expect(askedFromWeb(p, "dev.mini.browser", 2000)).toBeNull();
  });
});

describe("the answer", () => {
  const stream = (rows: unknown[], seen: unknown[] = []) => (c: string, o: string, a: unknown) => { seen.push([c, o, a]); return (async function* () { yield* rows; })(); };
  const none = new AbortController().signal;
  it("says how far it is, then where the PDF is", async () => {
    const seen: unknown[] = [], far: unknown[] = [];
    const pdf = await getPdf(stream([{ type: "progress", received: 5, total: 10 }, { type: "progress", received: 9 }, { type: "done", path: "PDFs/a.pdf", name: "a.pdf", reused: true }], seen), "https://example.org/a.pdf", none, (r, t) => far.push([r, t]));
    expect(pdf).toEqual({ path: "PDFs/a.pdf", name: "a.pdf", reused: true });
    expect(far).toEqual([[5, 10], [9, undefined]]);
    expect(seen).toEqual([["web.pdf", "get", { url: "https://example.org/a.pdf" }]]);
  });
  it("passes a refusal on, and never takes a broken-off answer for a PDF", async () => {
    await expect(getPdf(stream([{ type: "error", error: refusal("too_large", "x") }]), "u", none, () => {})).rejects.toMatchObject({ detail: { reason: "too_large" } });
    await expect(getPdf(stream([{ type: "progress", received: 5 }]), "u", none, () => {})).rejects.toThrow();
  });
  it("offers what helps: the Browser for a page or a sign-in, another try for the network", () => {
    expect(whyNot(refusal("not_pdf", "This is not a PDF."))).toEqual({ text: "This address leads to a page, not a PDF.", next: "browser" });
    expect(whyNot(refusal("sign_in", "Signed in only."))).toEqual({ text: "Signed in only.", next: "browser" });
    expect(whyNot(refusal("too_large", "Larger than 200 MB."))).toEqual({ text: "Larger than 200 MB.", next: null });
    expect(whyNot(refusal("offline", "Could not reach it."))).toEqual({ text: "Could not reach it.", next: "again" });
    expect(whyNot({ code: "capability_not_granted", message: "raw words" }).text).toContain("isn’t allowed");
    expect(whyNot({ code: "not_found", message: "web.pdf has no operation" }).text).toContain("Update Mini");
    expect(whyNot(new TypeError("Failed to fetch"))).toEqual({ text: "The PDF did not arrive. Check that you are online, then try again.", next: "again" });
  });
  it("counts in megabytes", () => {
    expect(howFar(2.4 * 1048576, 11 * 1048576)).toBe("2.4 MB of 11 MB");
    expect(howFar(300_000)).toBe("0.3 MB so far");
  });
});

it("asks for that one thing, and still only reads the workspace folder", () => {
  const { capabilities } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../manifest.json"), "utf8")) as { capabilities: { id: string; mode?: string }[] };
  expect(capabilities.find((c) => c.id === "web.pdf")).toBeTruthy();
  expect(capabilities.find((c) => c.id === "host.fs")?.mode).toBe("r");
  expect(capabilities.some((c) => c.id === "net.fetch")).toBe(false);
});
