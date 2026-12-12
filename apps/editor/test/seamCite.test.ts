// Living seams, round seventy-four: the Editor's answer to `seam.cite { place }`, which the shell sends only on the person's
// press of "Quote into ..." for a selection made in the Editor, so the quote names the file and line ("seams.ts, line 42")
// instead of only "From Editor". The file's name, never its folder; only for a file id this frame made.
import { describe, expect, it } from "vitest";
import { EDITOR_CITE_MAX, editorCite, editorPlace, FileRefs } from "../src/seams";

function setup(path = "src/state/seams.ts") {
  const refs = new FileRefs();
  const place = editorPlace({ path, line: 42, column: 3 }, refs);
  if (!place) throw new Error("no place");
  return { refs, place };
}

describe("editorCite", () => {
  it("names the file and the line the selection starts on, without its folder", () => {
    const { refs, place } = setup();
    expect(editorCite({ place }, refs)).toEqual({ ok: true, title: "seams.ts, line 42" });
    const out = editorCite({ place }, refs);
    expect(JSON.stringify(out)).not.toContain("src/state");
  });

  it("names only the file when the place has no line (the preview was showing)", () => {
    const refs = new FileRefs();
    const place = editorPlace({ path: "C:\\work\\notes\\README.md" }, refs);
    expect(editorCite({ place }, refs)).toEqual({ ok: true, title: "README.md" });
  });

  it("says why not for an id it forgot or never made, or a place from another app", () => {
    const { refs, place } = setup();
    refs.clear();
    expect(editorCite({ place }, refs)).toEqual({ ok: false, reason: "The Editor no longer knows which file that came from." });
    expect(editorCite({ place: { fileRef: "f-000000000000" } }, new FileRefs())).toEqual({ ok: false, reason: "The Editor no longer knows which file that came from." });
    for (const bad of [{ place: { noteId: "n_1" } }, {}, null, [], "f-1"]) {
      expect(editorCite(bad, refs)).toEqual({ ok: false, reason: "That is not a place in the Editor." });
    }
  });

  it("shortens a long name so the line still fits, keeping its extension", () => {
    const { refs, place } = setup(`src/${"a".repeat(200)}.tsx`);
    const out = editorCite({ place }, refs);
    expect(out.ok).toBe(true);
    const title = out.ok ? out.title : "";
    expect(title.length).toBeLessThanOrEqual(EDITOR_CITE_MAX);
    expect(title.endsWith("....tsx, line 42")).toBe(true);
  });
});
