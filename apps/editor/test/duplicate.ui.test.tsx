// @vitest-environment happy-dom
// The Editor answers Passing paper's Copy through the SDK's guard (`mini.duplicate`): `view.duplicate` writes the file in front, as
// its buffer is now, to "<name> copy.<ext>" with host.fs create (which never overwrites), and `view.duplicate.discard` removes that
// copy only while it is unchanged. The original file is never written.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";

const disk = vi.hoisted(() => new Map<string, string>());
/** The host's folder prefix, as the Editor writes it (paths.ts WORKSPACE). */
const W = vi.hoisted(() => `${"$"}{workspace}/`);
const mocks = vi.hoisted(() => ({
  write: vi.fn(), list: vi.fn(), kvSet: vi.fn(async (_key: string, _value: unknown, _ws?: string) => {}),
  stat: vi.fn(async (p: string) => { const r = p.slice(W.length); return disk.has(r) ? { exists: true, kind: "file", size: disk.get(r)?.length ?? 0, mtime: 1 } : { exists: false, kind: "file", size: 0, mtime: 0 }; }),
  read: vi.fn(async (p: string) => { const t = disk.get(p.slice(W.length)); if (t === undefined) throw Object.assign(new Error("not found"), { code: "not_found" }); return t; }),
  remove: vi.fn(async (p: string) => { disk.delete(p.slice(W.length)); }),
  cap: vi.fn(async (_id: string, op: string, a: { path: string; content: string }) => {
    const r = a.path.slice(W.length);
    if (op === "create") { if (disk.has(r)) throw new Error("File exists"); disk.set(r, a.content); }
    return {};
  }),
}));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", async () => {
  const { makeDuplicate } = await import("../../../sdk/js/src/viewDuplicate");
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    mini: {
      fs: mocks, cap: mocks.cap, kv: { get: vi.fn(async () => undefined), set: mocks.kvSet, delete: vi.fn() }, context: { workspace: "ws-dup" },
      on: () => () => {}, handle, duplicate: makeDuplicate(handle), view: { params: { path: "notes.md" } }, ui: { setTitle: () => {}, toast: () => {} },
    },
  };
});

let App: typeof import("../src/App").App;
let root: HTMLDivElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const call = async (name: string, input: unknown) => { let out: unknown; await act(async () => { out = await (handlers.get(name) as (i: unknown) => unknown)(input); }); await flush(); return out; };
const editorView = () => vi.waitFor(() => {
  const el = root.querySelector<HTMLElement>(".cm-editor");
  if (!el) throw new Error("the editor is not showing yet");
  return EditorView.findFromDOM(el) as EditorView;
});

beforeEach(async () => {
  localStorage.clear();
  disk.clear(); disk.set("notes.md", "# Notes\n");
  mocks.list.mockResolvedValue([{ name: "notes.md", kind: "file", size: 8, mtime: 1 }]);
  mocks.cap.mockClear(); mocks.remove.mockClear(); mocks.write.mockClear(); mocks.kvSet.mockClear();
  vi.resetModules();
  ({ App } = await import("../src/App"));
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("answers view.duplicate with a new file holding the buffer as it is now", async () => {
  const v = await editorView();
  await act(async () => { v.dispatch({ changes: { from: v.state.doc.length, insert: "unsaved line" } }); });
  expect(handlers.has("view.duplicate")).toBe(true);
  expect(handlers.has("view.duplicate.discard")).toBe(true);
  const out = await call("view.duplicate", { params: { path: "notes.md" } });
  expect(out).toEqual({ params: { path: "notes copy.md" }, title: "notes copy.md" });
  expect(mocks.cap).toHaveBeenCalledWith("host.fs", "create", expect.objectContaining({ path: `${W}notes copy.md`, content: "# Notes\nunsaved line" }));
  expect(disk.get("notes.md")).toBe("# Notes\n");
  expect(mocks.write).not.toHaveBeenCalled();
  // Kin: the copy is kept with this workspace's places as forked from the file in front, never from the request's path.
  expect(mocks.kvSet).toHaveBeenLastCalledWith(expect.stringContaining("mini.editor.places.v1:"), expect.objectContaining({ forks: [expect.objectContaining({ path: "notes copy.md", from: "notes.md" })] }), "ws-dup");
  // A second Copy finds the first copy's name taken and never writes over it.
  expect(await call("view.duplicate", { params: null })).toEqual({ params: { path: "notes copy 2.md" }, title: "notes copy 2.md" });
  expect(disk.get("notes copy.md")).toBe("# Notes\nunsaved line");
});

it("removes the copy on discard only while it is unchanged, and never the original", async () => {
  await editorView();
  const out = await call("view.duplicate", { params: null }) as { params: Record<string, unknown> };
  expect(await call("view.duplicate.discard", { params: { path: "notes.md" } })).toMatchObject({ deleted: false });
  disk.set("notes copy.md", "edited elsewhere");
  expect(await call("view.duplicate.discard", { params: out.params })).toEqual({ deleted: false, reason: "It was changed after it was made, so it stays." });
  expect(mocks.remove).not.toHaveBeenCalled();
  disk.set("notes copy.md", "# Notes\n");
  expect(await call("view.duplicate.discard", { params: out.params })).toEqual({ deleted: true });
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(`${W}notes copy.md`);
  expect(disk.has("notes.md")).toBe(true);
});

it("ends the lines of the copy as the file does", async () => {
  disk.set("run.bat", "one\r\ntwo\r\n");
  await act(async () => { await (handlers.get("editor.open.v1") as (i: unknown) => unknown)({ path: "run.bat" }); }); await flush();
  await call("view.duplicate", { params: null });
  expect(disk.get("run copy.bat")).toBe("one\r\ntwo\r\n");
});
