// @vitest-environment happy-dom
// Living seams, round sixteen: a copy or drag from the Editor names its file by a session id (never its path) with the line
// it starts at, and "Go to where it came from" hands that place back as view params, which opens the file there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { makeSeam } from "@mini/sdk/seam";
import { parseSeamPlace } from "@mini/types/seam";
import { FileRefs, editorPlace, placeSeams, seamTarget } from "../src/seams";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const fs = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const kv = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
const host = vi.hoisted(() => ({ listeners: new Map<string, (data: unknown) => void>(), toast: vi.fn() }));
vi.mock("@mini/sdk", async () => {
  const { makeSeam: make } = await import("@mini/sdk/seam");
  return { mini: {
    fs, kv, context: { workspace: "ws-seam-place" }, view: { params: {} }, handle: () => () => {},
    on: (event: string, cb: (data: unknown) => void) => { host.listeners.set(event, cb); return () => { host.listeners.delete(event); }; },
    ui: { setTitle: () => {}, toast: host.toast }, seam: make(() => {}, () => 0, () => document),
  } };
});

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

describe("the Editor's seam place, by itself", () => {
  it("names a file by a session id, never its path, and keeps only ids and numbers", () => {
    const refs = new FileRefs();
    const place = must(editorPlace({ path: "src/secret plans/notes.md", line: 12, column: 3 }, refs), "place");
    expect(Object.keys(place)).toEqual(["fileRef", "line", "column"]);
    expect(String(place.fileRef)).toMatch(/^f-[a-f0-9]{18}$/);
    expect(JSON.stringify(place)).not.toContain("secret");
    expect(parseSeamPlace(place)).toEqual(place); // the bridge takes it as it is
    expect(editorPlace({ path: "src/secret plans/notes.md" }, refs)).toEqual({ fileRef: place.fileRef }); // same file, same id
    expect(must(editorPlace({ path: "other.ts" }, refs), "place").fileRef).not.toBe(place.fileRef);
  });

  it("gives no place for no file or a draft, and no column without a line", () => {
    const refs = new FileRefs();
    expect(editorPlace(null, refs)).toBeNull();
    expect(editorPlace({ path: "draft:1" }, refs)).toBeNull();
    expect(editorPlace({ path: "a.ts", column: 4 }, refs)).toEqual({ fileRef: expect.any(String) });
  });

  it("reads a handed-back place, tells an id it forgot, and leaves other params alone", () => {
    const refs = new FileRefs();
    const ref = refs.refOf("a.ts");
    expect(seamTarget({ fileRef: ref, line: 4, column: 2 }, refs)).toEqual({ path: "a.ts", line: 4, column: 2 });
    expect(seamTarget({ fileRef: ref, line: 0 }, refs)).toEqual({ path: "a.ts" });
    expect(seamTarget({ fileRef: "f-000000000000000000" }, refs)).toBe("gone");
    expect(seamTarget({ path: "a.ts" }, refs)).toBeNull();
    refs.clear();
    expect(seamTarget({ fileRef: ref }, refs)).toBe("gone");
  });

  it("keeps at most so many ids, forgetting the oldest", () => {
    let n = 0;
    const refs = new FileRefs(() => (n++).toString(16).padStart(18, "0"));
    const first = refs.refOf("0.ts");
    for (let i = 1; i <= 300; i++) refs.refOf(`${i}.ts`);
    expect(refs.size).toBe(256);
    expect(refs.pathOf(first)).toBeNull();
  });

  it("is said through mini.seam.place and stops; nothing on an SDK without seams", () => {
    const seam = makeSeam(() => {}, () => 0, () => document);
    let open: string | null = "a.ts";
    const stop = placeSeams(() => (open ? { path: open, line: 1 } : null), new FileRefs(), seam);
    expect(seam.placeNow()).toEqual({ fileRef: expect.stringMatching(/^f-/), line: 1 });
    open = null;
    expect(seam.placeNow()).toBeUndefined();
    open = "a.ts"; stop();
    expect(seam.placeNow()).toBeUndefined();
    expect(() => placeSeams(() => ({ path: "a.ts" }), new FileRefs(), undefined)()).not.toThrow();
  });
});

describe("Go to where it came from, in the Editor", () => {
  let root: HTMLDivElement;
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const editor = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"), ".cm-editor")), "editor view");
  const showing = (text: string) => vi.waitFor(() => {
    const el = root.querySelector<HTMLElement>(".cm-editor");
    if (!el || (EditorView.findFromDOM(el) as EditorView).state.doc.toString() !== text) throw new Error(`not showing ${text}`);
  });
  const placeNow = async () => ((await import("@mini/sdk")).mini as unknown as { seam: { placeNow(): Record<string, unknown> | undefined } }).seam.placeNow();
  const command = (args: unknown) => act(() => host.listeners.get("command")?.({ name: "view.params", args }));

  beforeEach(async () => {
    localStorage.clear();
    host.toast.mockReset();
    fs.list.mockResolvedValue([{ name: "a.txt", kind: "file" }, { name: "b.txt", kind: "file" }]);
    fs.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
    fs.read.mockImplementation(async (p: string) => (String(p).endsWith("b.txt") ? "bee" : "one\ntwo\nthree"));
    kv.get.mockResolvedValue(undefined);
    const { App } = await import("../src/App");
    root = document.createElement("div"); document.body.appendChild(root);
    await act(async () => { render(<App />, root); }); await flush();
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("names the file in front and its line, then brings the person back to it there", async () => {
    await act(async () => { root.querySelector<HTMLElement>('.trow[title="a.txt"]')?.click(); }); await flush();
    await showing("one\ntwo\nthree");
    act(() => editor().dispatch({ selection: { anchor: editor().state.doc.line(3).from + 2, head: editor().state.doc.line(3).to } }));
    const place = await placeNow();
    expect(place).toEqual({ fileRef: expect.stringMatching(/^f-/), line: 3, column: 3 });
    expect(JSON.stringify(place)).not.toContain("a.txt");

    await act(async () => { root.querySelector<HTMLElement>('.trow[title="b.txt"]')?.click(); }); await flush();
    await showing("bee");
    await command({ ...place, params: place }); await flush();
    await showing("one\ntwo\nthree");
    const head = editor().state.selection.main.head, line = editor().state.doc.lineAt(head);
    expect([line.number, head - line.from + 1]).toEqual([3, 3]);
  });

  it("says so, and opens nothing, for a place from a workspace it has left", async () => {
    await act(async () => { root.querySelector<HTMLElement>('.trow[title="a.txt"]')?.click(); }); await flush();
    await showing("one\ntwo\nthree");
    const place = await placeNow();
    await act(() => host.listeners.get("context")?.({ workspace: "ws-other" })); await flush();
    fs.read.mockClear();
    await command({ ...place, params: place }); await flush();
    expect(host.toast).toHaveBeenCalledWith("The Editor no longer knows which file that came from. Open it from the files.");
    expect(fs.read).not.toHaveBeenCalled();
  });
});
