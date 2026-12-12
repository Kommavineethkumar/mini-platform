// Living seams, round seventy-two: the Reader's answer to `seam.cite { place }`, which the shell sends on the person's press
// of "Quote into ..." so a quote out of a PDF names the paper and page ("Deep-sea vents, p. 12") instead of "From Reader".
// Only for a place this frame made in this workspace, while that PDF is the one open; the page's own label when it has one.
import { describe, expect, it } from "vitest";
import type { Context } from "@mini/types";
import { DocRefs, readerCite, type CiteDoc } from "../src/seams";

const ws: Context = { workspace: "ws-a" };
const same = (a: Context | undefined, b: Context | undefined) => a?.workspace === b?.workspace;
const doc = (over: Partial<CiteDoc> = {}): CiteDoc => ({
  status: "ready", path: "papers/vents.pdf", name: "vents.pdf", title: "Deep-sea vents and the origin of life", pages: 30,
  model: { pages: [{ pageNumber: 11, label: "11" }, { pageNumber: 12, label: "xii" }] }, ...over,
});
function setup() {
  const refs = new DocRefs();
  const docRef = refs.refOf("papers/vents.pdf", ws);
  return { refs, place: { docRef, page: 12 } };
}

describe("readerCite", () => {
  it("names the PDF's title and the page by its own label", () => {
    const { refs, place } = setup();
    expect(readerCite({ place }, refs, ws, same, doc())).toEqual({ ok: true, title: "Deep-sea vents and the origin of life, p. xii" });
    expect(readerCite({ place: { ...place, page: 4 } }, refs, ws, same, doc())).toEqual({ ok: true, title: "Deep-sea vents and the origin of life, p. 4" });
  });

  it("reads the label from the preview while the text is still being read, and falls back to the file name", () => {
    const { refs, place } = setup();
    expect(readerCite({ place }, refs, ws, same, doc({ model: null, preview: { pages: [{ pageNumber: 12, label: "12a" }] } }))).toEqual({ ok: true, title: "Deep-sea vents and the origin of life, p. 12a" });
    expect(readerCite({ place }, refs, ws, same, doc({ title: "  ", model: null }))).toEqual({ ok: true, title: "vents, p. 12" });
  });

  it("cuts a long title at a word so the page always fits", () => {
    const { refs, place } = setup();
    const long = `${"A very long title about hydrothermal chemistry ".repeat(5)}end`;
    const got = readerCite({ place }, refs, ws, same, doc({ title: long }));
    if (!got.ok) throw new Error("expected a cite");
    expect(got.title.length).toBeLessThanOrEqual(120);
    expect(got.title.endsWith("..., p. xii")).toBe(true);
    expect(got.title).not.toMatch(/\s\.\.\./);
  });

  it("says why for another PDF in front, a place from elsewhere, or no place", () => {
    const { refs, place } = setup();
    expect(readerCite({ place }, refs, ws, same, doc({ path: "other.pdf" }))).toEqual({ ok: false, reason: "That PDF is not open in this pane now." });
    expect(readerCite({ place }, refs, ws, same, doc({ status: "loading" }))).toEqual({ ok: false, reason: "That PDF is not open in this pane now." });
    expect(readerCite({ place }, refs, { workspace: "ws-b" }, same, doc())).toEqual({ ok: false, reason: "The Reader no longer knows which PDF that came from." });
    expect(readerCite({ place: { docRef: "d-0123456789ab", page: 2 } }, refs, ws, same, doc())).toEqual({ ok: false, reason: "The Reader no longer knows which PDF that came from." });
    expect(readerCite({ place: { tabId: "t1" } }, refs, ws, same, doc())).toEqual({ ok: false, reason: "That is not a place in the Reader." });
    expect(readerCite(null, refs, ws, same, doc())).toEqual({ ok: false, reason: "That is not a place in the Reader." });
    expect(readerCite({ place: { ...place, page: 31 } }, refs, ws, same, doc())).toEqual({ ok: false, reason: "That page is not in this PDF now." });
  });
});
