// @vitest-environment happy-dom
// Living seams, round seventy-four, in the pane: a selection in the file in front names its place, and the shell's
// `seam.cite` for that place (sent only on the person's press of "Quote into ...") gets the file's name and the line,
// never its folder; after a workspace switch the Editor no longer names it. Nothing is opened, written or kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";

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
    fs, kv, context: { workspace: "ws-seam-cite" }, view: { params: {} },
    handle: (name: string, fn: (input: unknown) => unknown) => { host.handlers.set(name, fn); return () => { if (host.handlers.get(name) === fn) host.handlers.delete(name); }; },
    on: (event: string, cb: (data: unknown) => void) => { host.listeners.set(event, cb); return () => { host.listeners.delete(event); }; },
    ui: { setTitle: () => {}, toast: () => {} }, seam: make(() => {}, () => 0, () => document),
  } };
});

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

describe("a quote's source, in the Editor", () => {
  let root: HTMLDivElement;
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const editor = () => must(EditorView.findFromDOM(must(root.querySelector<HTMLElement>(".cm-editor"), ".cm-editor")), "editor view");
  const showing = (text: string) => vi.waitFor(() => {
    const el = root.querySelector<HTMLElement>(".cm-editor");
    if (!el || (EditorView.findFromDOM(el) as EditorView).state.doc.toString() !== text) throw new Error(`not showing ${text}`);
  });
  const placeNow = async () => ((await import("@mini/sdk")).mini as unknown as { seam: { placeNow(): Record<string, unknown> | undefined } }).seam.placeNow();

  beforeEach(async () => {
    localStorage.clear();
    fs.list.mockResolvedValue([{ name: "ring.ts", kind: "file" }]);
    fs.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
    fs.read.mockResolvedValue("const a = 1;\nconst b = 2;\nconst c = 3;");
    kv.get.mockResolvedValue(undefined);
    const { App } = await import("../src/App");
    root = document.createElement("div"); document.body.appendChild(root);
    await act(async () => { render(<App />, root); }); await flush();
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("names the file and the lines the selection covers, and forgets it with the workspace", async () => {
    await act(async () => { root.querySelector<HTMLElement>('.trow[title="ring.ts"]')?.click(); }); await flush();
    await showing("const a = 1;\nconst b = 2;\nconst c = 3;");
    act(() => editor().dispatch({ selection: { anchor: editor().state.doc.line(2).from, head: editor().state.doc.line(3).to } }));
    const place = await placeNow();
    const cite = must(host.handlers.get("seam.cite"), "cite handler");
    fs.write.mockClear(); fs.read.mockClear();
    expect(await cite({ place })).toEqual({ ok: true, title: "ring.ts, lines 2 to 3" });
    expect(fs.write).not.toHaveBeenCalled();
    expect(fs.read).not.toHaveBeenCalled();
    expect(editor().state.doc.toString()).toBe("const a = 1;\nconst b = 2;\nconst c = 3;");

    await act(() => host.listeners.get("context")?.({ workspace: "ws-other" })); await flush();
    expect(await cite({ place })).toEqual({ ok: false, reason: "The Editor no longer knows which file that came from." });
  });
});
