// @vitest-environment happy-dom
// Living seams, round seventy-six: a selection over several lines in the Editor names the last line it covers, so a quote's
// source reads "seams.ts, lines 42 to 47" instead of only the first line, and "Go to where it came from" selects those lines
// again instead of leaving a caret on the first. The place stays ids and numbers only, within the four fields a place holds.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parseSeamPlace, SEAM_PLACE_MAX_FIELDS } from "@mini/types/seam";
import { editorCite, editorPlace, editorSpotOf, FileRefs, seamTarget } from "../src/seams";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const fs = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const kv = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
const host = vi.hoisted(() => ({ listeners: new Map<string, (data: unknown) => void>(), handlers: new Map<string, (input: unknown) => unknown>() }));
vi.mock("@mini/sdk", async () => {
  const { makeSeam: make } = await import("@mini/sdk/seam");
  return { mini: {
    fs, kv, context: { workspace: "ws-seam-range" }, view: { params: {} },
    handle: (name: string, fn: (input: unknown) => unknown) => { host.handlers.set(name, fn); return () => { if (host.handlers.get(name) === fn) host.handlers.delete(name); }; },
    on: (event: string, cb: (data: unknown) => void) => { host.listeners.set(event, cb); return () => { host.listeners.delete(event); }; },
    ui: { setTitle: () => {}, toast: () => {} }, seam: make(() => {}, () => 0, () => document),
  } };
});

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const FIVE = Text.of(["alpha", "beta", "gamma", "delta", "omega"]);
const at = (line: number, column = 1) => FIVE.line(line).from + column - 1;

describe("the spot of a selection over several lines", () => {
  it("names the line and column it starts at and the last line it covers, either way round", () => {
    expect(editorSpotOf(FIVE, "a.ts", at(2, 2), at(4, 3))).toEqual({ path: "a.ts", line: 2, column: 2, endLine: 4 });
    expect(editorSpotOf(FIVE, "a.ts", at(4, 3), at(2, 2))).toEqual({ path: "a.ts", line: 2, column: 2, endLine: 4 });
  });

  it("names no last line for a caret or a selection inside one line", () => {
    expect(editorSpotOf(FIVE, "a.ts", at(3, 2))).toEqual({ path: "a.ts", line: 3, column: 2 });
    expect(editorSpotOf(FIVE, "a.ts", at(3, 1), FIVE.line(3).to)).toEqual({ path: "a.ts", line: 3, column: 1 });
  });

  it("ends a selection that stops at the start of a line on the line before it", () => {
    expect(editorSpotOf(FIVE, "a.ts", at(2), at(5))).toEqual({ path: "a.ts", line: 2, column: 1, endLine: 4 });
    expect(editorSpotOf(FIVE, "a.ts", at(2), at(3))).toEqual({ path: "a.ts", line: 2, column: 1 }); // one whole line with its break
  });
});

describe("the place and the quote's source for several lines", () => {
  it("keeps the place to ids and numbers within the fields a place may hold", () => {
    const refs = new FileRefs();
    const place = must(editorPlace({ path: "src/secret plans/seams.ts", line: 42, column: 3, endLine: 47 }, refs), "place");
    expect(Object.keys(place)).toEqual(["fileRef", "line", "column", "endLine"]);
    expect(Object.keys(place).length).toBeLessThanOrEqual(SEAM_PLACE_MAX_FIELDS);
    expect(parseSeamPlace(place)).toEqual(place); // the bridge takes it as it is
    expect(JSON.stringify(place)).not.toContain("secret");
  });

  it("drops a last line that is not after the first, or comes without one", () => {
    const refs = new FileRefs();
    expect(Object.keys(must(editorPlace({ path: "a.ts", line: 4, endLine: 4 }, refs), "place"))).toEqual(["fileRef", "line"]);
    expect(Object.keys(must(editorPlace({ path: "a.ts", line: 4, endLine: 2 }, refs), "place"))).toEqual(["fileRef", "line"]);
    expect(Object.keys(must(editorPlace({ path: "a.ts", endLine: 9 }, refs), "place"))).toEqual(["fileRef"]);
    const ref = refs.refOf("a.ts");
    expect(seamTarget({ fileRef: ref, line: 4, endLine: 3 }, refs)).toEqual({ path: "a.ts", line: 4 });
    expect(seamTarget({ fileRef: ref, endLine: 3 }, refs)).toEqual({ path: "a.ts" });
    expect(seamTarget({ fileRef: ref, line: 4, column: 2, endLine: 6 }, refs)).toEqual({ path: "a.ts", line: 4, column: 2, endLine: 6 });
  });

  it("names the lines a quote came from, without the file's folder, and fits a long name", () => {
    const refs = new FileRefs();
    const place = editorPlace({ path: "src/state/seams.ts", line: 42, column: 1, endLine: 47 }, refs);
    expect(editorCite({ place }, refs)).toEqual({ ok: true, title: "seams.ts, lines 42 to 47" });
    const long = editorPlace({ path: `src/${"b".repeat(200)}.tsx`, line: 1, endLine: 120 }, refs);
    const out = editorCite({ place: long }, refs);
    const title = out.ok ? out.title : "";
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title.endsWith("....tsx, lines 1 to 120")).toBe(true);
  });
});

describe("several lines, in the Editor pane", () => {
  let root: HTMLDivElement;
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const editor = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"), ".cm-editor")), "editor view");
  const showing = (text: string) => vi.waitFor(() => {
    const el = root.querySelector<HTMLElement>(".cm-editor");
    if (!el || (EditorView.findFromDOM(el) as EditorView).state.doc.toString() !== text) throw new Error(`not showing ${text}`);
  });
  const placeNow = async () => ((await import("@mini/sdk")).mini as unknown as { seam: { placeNow(): Record<string, unknown> | undefined } }).seam.placeNow();
  const command = (args: unknown) => act(() => host.listeners.get("command")?.({ name: "view.params", args }));
  const TEXT = "const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;";

  beforeEach(async () => {
    localStorage.clear();
    fs.list.mockResolvedValue([{ name: "ring.ts", kind: "file" }, { name: "other.ts", kind: "file" }]);
    fs.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
    fs.read.mockImplementation(async (p: string) => (String(p).endsWith("other.ts") ? "other" : TEXT));
    kv.get.mockResolvedValue(undefined);
    const { App } = await import("../src/App");
    root = document.createElement("div"); document.body.appendChild(root);
    await act(async () => { render(<App />, root); }); await flush();
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("names the lines a selection covers, cites them, and selects them again on Go to where it came from", async () => {
    await act(async () => { root.querySelector<HTMLElement>('.trow[title="ring.ts"]')?.click(); }); await flush();
    await showing(TEXT);
    const doc = () => editor().state.doc;
    act(() => editor().dispatch({ selection: { anchor: doc().line(2).from + 6, head: doc().line(3).to - 2 } }));
    const place = must(await placeNow(), "place");
    expect(place).toEqual({ fileRef: expect.stringMatching(/^f-/), line: 2, column: 7, endLine: 3 });
    expect(JSON.stringify(place)).not.toContain("ring");

    fs.write.mockClear(); fs.read.mockClear();
    const cite = must(host.handlers.get("seam.cite"), "cite handler");
    expect(await cite({ place })).toEqual({ ok: true, title: "ring.ts, lines 2 to 3" });
    expect(fs.write).not.toHaveBeenCalled();
    expect(fs.read).not.toHaveBeenCalled();

    await act(async () => { root.querySelector<HTMLElement>('.trow[title="other.ts"]')?.click(); }); await flush();
    await showing("other");
    await command({ ...place, params: place }); await flush();
    await showing(TEXT);
    const sel = editor().state.selection.main;
    expect([sel.from, sel.to]).toEqual([doc().line(2).from + 6, doc().line(3).to]);
    expect(editor().state.doc.toString()).toBe(TEXT); // nothing changed by going back
  });

  it("selects only as far as the file now reaches when it has fewer lines since", async () => {
    await act(async () => { root.querySelector<HTMLElement>('.trow[title="ring.ts"]')?.click(); }); await flush();
    await showing(TEXT);
    const ref = must(await placeNow(), "place").fileRef;
    await command({ fileRef: ref, line: 3, column: 1, endLine: 40 }); await flush();
    const sel = editor().state.selection.main, doc = editor().state.doc;
    expect([sel.from, sel.to]).toEqual([doc.line(3).from, doc.line(4).to]);
  });
});
