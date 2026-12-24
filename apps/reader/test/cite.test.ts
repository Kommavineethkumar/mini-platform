// A PDF's own details for a reference (cite/find.ts), what is kept of them and where they go when the file is renamed
// (cite/kept.ts), and the one action that hands them to Notes and to nobody else (worker.ts).
import { describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { findDetails, splitAuthors, type PdfFacts } from "../src/cite/find";
import { citeKeyOf, detailsAt, loadCite, moveCite, readCite, updateCite } from "../src/cite/kept";

const BODY = "Words of the paper that fill the page. ".repeat(20);
const find = (over: Partial<PdfFacts>) => findDetails({ title: "A paper", info: {}, pages: [BODY], now: 2026, ...over });

describe("what a PDF says of itself", () => {
  it("takes authors from the metadata, and never from a file name, the text or a computer's user name", () => {
    expect(find({ info: { Author: "Ashish Vaswani; Noam Shazeer" } }).details.authors).toEqual(["Ashish Vaswani", "Noam Shazeer"]);
    expect(find({ info: { Author: "A" }, xmp: (n) => (n === "dc:creator" ? ["Ann Lee", "Bob Ray"] : null) }).details.authors).toEqual(["Ann Lee", "Bob Ray"]);
    expect(find({ title: "Smith 2019 tides", pages: [`Tides\nAnn Lee and Bob Ray\n${BODY}`] }).details).toEqual({ title: "Smith 2019 tides" });
    for (const a of ["Administrator", "Microsoft Office User", "user", "report.docx", "C:\\Users\\x", "ann@example.org", "", 7]) expect(splitAuthors(a), String(a)).toEqual([]);
  });
  it("tells names apart as they are written", () => {
    expect(splitAuthors("Ann Lee, Bob Ray and Cy Dow")).toEqual(["Ann Lee", "Bob Ray", "Cy Dow"]);
    expect(splitAuthors("Ann Lee, Bob Ray, and Cy Dow")).toEqual(["Ann Lee", "Bob Ray", "Cy Dow"]);
    expect(splitAuthors("Lee, Ann")).toEqual(["Lee, Ann"]);
    expect(splitAuthors("Lee, Ann; Ray, Bob")).toEqual(["Lee, Ann", "Ray, Bob"]);
    expect(splitAuthors("Lee, Ann and Ray, Bob")).toEqual(["Lee, Ann", "Ray, Bob"]);
    expect(splitAuthors("Food and Agriculture Organization")).toEqual(["Food and Agriculture Organization"]);
    expect(splitAuthors("王小明")).toEqual(["王小明"]);
  });
  it("reads the arXiv stamp, and not a preprint the page cites", () => {
    expect(find({ pages: [`arXiv:1706.03762v5  [cs.CL]  6 Dec 2017\n${BODY} as in arXiv preprint arXiv:1601.00001`] }).details).toEqual({ title: "A paper", arxiv: "1706.03762", year: "2017" });
    expect(find({ pages: [`${BODY} arXiv preprint arXiv:1601.00001`] }).details).toEqual({ title: "A paper" });
    expect(find({ web: "https://arxiv.org/pdf/1706.03762" }).details).toMatchObject({ arxiv: "1706.03762", year: "2017" });
  });
  it("reads the page's one DOI, and guesses none among several or from a later page", () => {
    expect(find({ pages: [`https://doi.org/10.1145/3292500.3330701.\n${BODY}`] }).details.doi).toBe("10.1145/3292500.3330701");
    expect(find({ pages: [`doi:10.1000/a, 10.1000/b\n${BODY}`] }).details.doi).toBeUndefined();
    expect(find({ pages: [`10.1000/Own ${BODY} 10.1000/other 10.1000/own`] }).details.doi).toBe("10.1000/Own");
    expect(find({ pages: [BODY, "10.1000/cited"] }).details.doi).toBeUndefined();
    expect(find({ pages: ["A cover", `10.1000/a ${BODY}`] }).details.doi).toBe("10.1000/a");
    expect(find({ info: { Subject: "Journal of Tides, 12 (2019) 1-9. doi:10.1016/j.tides.2019.01.001" }, pages: [`10.1000/cited ${BODY}`] }).details.doi).toBe("10.1016/j.tides.2019.01.001");
  });
  it("takes a year that is printed, and says when the file was made instead of guessing with it", () => {
    expect(find({ pages: [`© 2012-2019 Harbour Press\n${BODY}`] }).details.year).toBe("2019");
    expect(find({ pages: [`Published online: 3 May 2018. ${BODY}`] }).details.year).toBe("2018");
    expect(find({ pages: [`Tides\n12 March 2015\n${BODY}`] }).details.year).toBe("2015");
    expect(find({ info: { CreationDate: "D:20170612" }, pages: [`31st Conference (NIPS 2017), Long Beach. ${BODY}`] })).toEqual({ details: { title: "A paper", year: "2017" } });
    expect(find({ info: { CreationDate: "D:20170612" }, pages: [`In 1950 the wall was built. ${BODY}`] })).toEqual({ details: { title: "A paper" }, madeIn: "2017" });
    expect(find({ pages: [`© 2099 ${BODY}`] }).details.year).toBeUndefined();
  });
  it("reads what a journal writes in XMP, and survives a file whose XMP throws", () => {
    const xmp: Record<string, unknown> = { "prism:doi": "10.1038/s41586-020-1", "prism:publicationname": "Nature", "prism:coverdate": "2020-05-01" };
    expect(find({ xmp: (n) => xmp[n] }).details).toEqual({ title: "A paper", doi: "10.1038/s41586-020-1", publisher: "Nature", year: "2020" });
    expect(find({ xmp: () => { throw new Error("no"); } }).details).toEqual({ title: "A paper" });
  });
});

const store = () => {
  const m = new Map<string, unknown>();
  return { m, kv: { get: async (k: string) => structuredClone(m.get(k)), set: async (k: string, v: unknown) => { m.set(k, structuredClone(v)); } } };
};
const OWN = { title: "Mine", authors: ["Ann Lee"], year: "2019" };

describe("what is kept", () => {
  it("the person's own stands for the whole, and a damaged value is nothing", () => {
    expect(readCite({ v: 1, found: { title: "x", year: "no" }, own: "?" })).toEqual({ found: { title: "x" } });
    for (const bad of [null, 4, { v: 2, own: OWN }, []]) expect(readCite(bad)).toEqual({});
  });
  it("goes with a renamed file, answers for its old path, and Undo puts it back", async () => {
    const { m, kv } = store(), get = (k: string) => kv.get(k);
    await updateCite(kv, "ws", "a.pdf", () => ({ own: OWN }));
    await updateCite(kv, "ws", "b.pdf", () => ({ found: { title: "A", year: "1999" } }));
    const moved = await moveCite(kv, "ws", "a.pdf", "b.pdf");
    expect(await loadCite(kv, "ws", "b.pdf")).toEqual({ found: { title: "A", year: "1999" }, own: OWN });
    await moveCite(kv, "ws", "b.pdf", "c.pdf");
    expect(await detailsAt(get, "ws", "a.pdf")).toEqual(OWN);
    m.set(citeKeyOf("ws", "b.pdf"), { v: 1, found: { title: "A", year: "1999" }, own: OWN });
    await moved.undo();
    expect(await loadCite(kv, "ws", "a.pdf")).toEqual({ own: OWN });
    expect(await loadCite(kv, "ws", "b.pdf")).toEqual({ found: { title: "A", year: "1999" } });
  });
  it("never replaces what the person wrote at the new path, and a circle of names ends", async () => {
    const { m, kv } = store();
    await updateCite(kv, "ws", "a.pdf", () => ({ own: OWN }));
    await updateCite(kv, "ws", "b.pdf", () => ({ own: { title: "Theirs" } }));
    await moveCite(kv, "ws", "a.pdf", "b.pdf");
    expect((await loadCite(kv, "ws", "b.pdf")).own).toEqual({ title: "Theirs" });
    m.set(citeKeyOf("ws", "x.pdf"), { v: 1, to: "y.pdf" }); m.set(citeKeyOf("ws", "y.pdf"), { v: 1, to: "x.pdf" });
    expect(await detailsAt((k) => kv.get(k), "ws", "x.pdf")).toBeNull();
  });
});

describe("reader.cite.details.v1", () => {
  const ask = (over: object, input: unknown) => {
    const { ctx, kv } = createTestHost({ manifest });
    const ws = ctx.context.workspace;
    kv.set(citeKeyOf(ws, "papers/a.pdf"), { v: 1, found: { title: "A", year: "2001" }, own: OWN });
    kv.set(citeKeyOf(ws, "old.pdf"), { v: 1, to: "papers/a.pdf" });
    kv.set(citeKeyOf("another", "papers/b.pdf"), { v: 1, own: OWN });
    return worker["reader.cite.details.v1"](input as never, { ...ctx, ...over } as never);
  };
  const NOTES = { actor: { kind: "app", appId: "dev.mini.notes" }, task: undefined };
  it("answers Notes, for the paths it names, old ones too", async () => {
    expect(await ask(NOTES, { paths: ["papers/a.pdf", "old.pdf", "papers/b.pdf", "../x.pdf", ".ssh/a.pdf", 5] })).toEqual({ documents: [{ path: "papers/a.pdf", details: OWN }, { path: "old.pdf", details: OWN }] });
    expect(await ask(NOTES, {})).toEqual({ documents: [] });
  });
  it("tells an agent, another app, a person's shell and a run of Notes nothing", async () => {
    for (const who of [{ actor: { kind: "agent" } }, { actor: { kind: "user" } }, { actor: { kind: "app", appId: "dev.mini.browser" } }, { ...NOTES, task: "run_1" }]) expect(await ask(who, { paths: ["papers/a.pdf"] })).toEqual({ documents: [] });
    expect(manifest.actions.find((a) => a.id === "reader.cite.details.v1")).toMatchObject({ sideEffect: "none", handler: "worker" });
  });
});
