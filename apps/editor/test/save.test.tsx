// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), cap: vi.fn() }));
const contextEvents = vi.hoisted(() => ({
  listener: null as null | ((ctx: { workspace: string }) => void),
}));
const kv = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { fs: mocks, cap: mocks.cap, kv, context: { workspace: "ws-save" }, on: (event: string, listener: (ctx: { workspace: string }) => void) => {
  if (event === "context") contextEvents.listener = listener;
  return () => { if (contextEvents.listener === listener) contextEvents.listener = null; };
}, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: () => {} } } }));

/** The editor chunk as the app's dynamic import gets it: counted, and held back or failed when a test says so. */
const chunk = { requests: 0, buffers: 0, hold: undefined as Promise<void> | undefined, fail: false };
const editorChunk = async () => {
  chunk.requests++;
  await chunk.hold;
  if (chunk.fail) throw new TypeError("Failed to fetch dynamically imported module");
  const real = await vi.importActual<typeof import("../src/editorCore")>("../src/editorCore");
  return { ...real, baseExtensions: (...a: Parameters<typeof real.baseExtensions>) => { chunk.buffers++; return real.baseExtensions(...a); } };
};

let App: typeof import("../src/App").App;
let lazy: typeof import("../src/editorCoreLazy");
let root: HTMLDivElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
/** A click and nothing after it: what follows is waited for by name, not by time. */
const press = (selector: string) => act(async () => { root.querySelector<HTMLElement>(selector)?.click(); });
const editorView = () => vi.waitFor(() => {
  const el = root.querySelector<HTMLElement>(".cm-editor");
  if (!el) throw new Error("the editor is not showing yet");
  return EditorView.findFromDOM(el) as EditorView;
});
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el!.click(); }); await flush(); };

beforeEach(async () => {
  // Every test starts as a fresh launch does: no editor chunk loaded, none asked for.
  Object.assign(chunk, { requests: 0, buffers: 0, hold: undefined, fail: false });
  localStorage.clear(); // an unsaved draft kept by one test must not come back in the next
  vi.resetModules();
  vi.doMock("../src/editorCore", editorChunk);
  ({ App } = await import("../src/App"));
  lazy = await import("../src/editorCoreLazy");
  mocks.list.mockResolvedValue([{ name: "a.txt", kind: "file" }, { name: "b.txt", kind: "file" }]);
  mocks.stat.mockResolvedValue({ kind: "file", size: 1, mtime: 1 });
  mocks.read.mockResolvedValue("a");
  kv.get.mockReset().mockResolvedValue(undefined);
  mocks.write.mockReset(); mocks.read.mockClear(); mocks.cap.mockReset();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("creates one reviewed new file and keeps its name when the Host refuses", async () => {
  let refuse!: (error: Error) => void;
  const pending = new Promise<never>((_, reject) => { refuse = reject; });
  void pending.catch(() => {});
  mocks.cap.mockImplementationOnce(() => pending).mockResolvedValue({});
  const dialog = () => document.querySelector('[role="dialog"]');
  const file = () => dialog()?.querySelector<HTMLInputElement>('input[placeholder="notes.md or plans/launch.md"]');
  const button = (name: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find(b => b.textContent === name);
  await click('[aria-label="New file"]');
  await act(() => {
    const field = file()!;
    field.value = "new-note.txt";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await act(() => { const create = button("Create")!; create.click(); create.click(); });
    expect(mocks.cap).toHaveBeenCalledExactlyOnceWith("host.fs", "create", expect.objectContaining({ path: expect.stringMatching(/new-note\.txt$/) }));
    expect(file()?.value).toBe("new-note.txt");
    await act(async () => { refuse(new Error("File name already exists")); await pending.catch(() => {}); });
    await vi.waitFor(() => expect(dialog()?.textContent).toContain("File name already exists"));
    expect(file()?.value).toBe("new-note.txt");
    expect(mocks.cap).toHaveBeenCalledTimes(1);
    await act(() => button("Create")!.click());
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(mocks.cap).toHaveBeenCalledTimes(2);
    expect(mocks.cap.mock.calls[0]).toEqual(mocks.cap.mock.calls[1]);
    await vi.waitFor(() => expect(root.querySelector('.tabs li')?.textContent).toContain("new-note.txt"));
  } finally { refuse(new Error("Fixture cleanup")); }
});

it("says that a new file's name is taken, and opens the file that has it", async () => {
  mocks.cap.mockRejectedValueOnce(Object.assign(new Error("file: already exists"), { code: "conflict" }));
  const dialog = () => document.querySelector('[role="dialog"]');
  const button = (name: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find(b => b.textContent === name);
  const type = (value: string) => act(() => { const f = dialog()?.querySelector("input"); if (f) { f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); } });
  await click('[aria-label="New file"]');
  await type("b.txt");
  await act(async () => { button("Create")?.click(); });
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("b.txt is already here. Nothing was changed."));
  // Another name takes the offer away, since it was for the first one.
  await type("c.txt");
  expect(button("Open b.txt")).toBeUndefined();
  mocks.cap.mockRejectedValueOnce(Object.assign(new Error("file: already exists"), { code: "conflict" }));
  await type("b.txt");
  await act(async () => { button("Create")?.click(); });
  await vi.waitFor(() => expect(button("Open b.txt")).toBeTruthy());
  await act(async () => { button("Open b.txt")?.click(); });
  await vi.waitFor(() => expect(root.querySelector('.tabs li[data-on="true"]')?.textContent).toContain("b.txt"));
  expect(dialog()).toBeNull();
});

it("keeps a new workspace's file name when an earlier creation is refused late", async () => {
  let refuse!: (error: Error) => void;
  const pending = new Promise<never>((_, reject) => { refuse = reject; });
  void pending.catch(() => {});
  mocks.cap.mockReturnValueOnce(pending);
  const dialog = () => document.querySelector('[role="dialog"]');
  const name = () => dialog()?.querySelector<HTMLInputElement>('input[placeholder="notes.md or plans/launch.md"]');
  const type = (value: string) => act(() => {
    name()!.value = value;
    name()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    await click('[aria-label="New file"]');
    await type("old-workspace.txt");
    await act(() => { [...dialog()!.querySelectorAll("button")].find(b => b.textContent === "Create")!.click(); });
    expect(mocks.cap).toHaveBeenCalledTimes(1);
    await act(() => contextEvents.listener?.({ workspace: "other-fixture" }));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await click('[aria-label="New file"]');
    await type("new-workspace.txt");
    await act(async () => { refuse(new Error("Old workspace refused this name")); await pending.catch(() => {}); });
    expect(name()?.value).toBe("new-workspace.txt");
    expect(dialog()?.textContent).not.toContain("Old workspace refused this name");
    expect(mocks.cap).toHaveBeenCalledTimes(1);
  } finally { refuse(new Error("Fixture cleanup")); }
});

it("asks before closing even when the last edit has not repainted the tab", async () => {
  await click('.trow[title="a.txt"]');
  const view = await editorView();
  const close = root.querySelector<HTMLButtonElement>('[aria-label="Close a.txt"]')!;
  await act(() => {
    view.dispatch({ changes: { from: view.state.doc.length, insert: " unsaved line" } });
    close.click();
  });
  expect(root.querySelector('.tab')).not.toBeNull();
  const review = document.querySelector('[role="dialog"]');
  expect(review?.textContent).toContain("Save changes to a.txt?");
  expect(view.state.doc.toString()).toBe("a unsaved line");
  expect(mocks.write).not.toHaveBeenCalled();
  await act(() => { [...review!.querySelectorAll("button")].find(b => b.textContent === "Cancel")!.click(); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(view.state.doc.toString()).toBe("a unsaved line");
});

it("closes cleanly if the buffer returned to the saved text before the tab repaints", async () => {
  await click('.trow[title="a.txt"]');
  const view = await editorView();
  await act(() => { view.dispatch({ changes: { from: 1, insert: "x" } }); });
  await vi.waitFor(() => expect(root.textContent).toContain("Unsaved"));
  await act(() => {
    view.dispatch({ changes: { from: 1, to: 2 } });
    root.querySelector<HTMLButtonElement>('[aria-label="Close a.txt"]')!.click();
  });
  expect(root.querySelector('.tab')).toBeNull();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(mocks.write).not.toHaveBeenCalled();
});

it("keeps a dirty tab open when save fails, and after edits during save", async () => {
  await click('.trow[title="a.txt"]');
  const view = await editorView();
  act(() => { view.dispatch({ changes: { from: 1, insert: "x" } }); }); await flush();
  await click('[aria-label="Close a.txt"]');
  mocks.write.mockRejectedValueOnce(new Error("disk full"));
  const save = () => [...document.querySelectorAll('button')].find((b) => b.textContent === "Save")!;
  await act(async () => { save().click(); }); await flush();
  expect(root.querySelector('.tab')).toBeTruthy();
  expect(root.textContent).toContain("disk full");
  await click('[aria-label="Close a.txt"]');
  let finish!: () => void;
  mocks.write.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  await act(async () => { save().click(); }); await flush();
  act(() => { view.dispatch({ changes: { from: 2, insert: "y" } }); });
  await act(async () => { finish(); }); await flush();
  expect(root.querySelector('.tab')).toBeTruthy();
  expect(root.textContent).toContain("Unsaved");
});

// Both hosts refuse invalid UTF-8 when read as text. Editor shows a binary note instead of an editable buffer.
it("opens a file the host refuses as non-UTF-8 text as a binary note, not an error", async () => {
  mocks.read.mockRejectedValueOnce(Object.assign(new Error('file is not valid UTF-8 text; read it with encoding "base64"'), { code: "invalid_input" }));
  await click('.trow[title="a.txt"]');
  expect(root.querySelector('.tab')?.textContent).toContain("a.txt");
  expect(root.textContent).toContain("binary file");
  expect(root.textContent).not.toContain("not valid UTF-8");
  expect(root.querySelector(".cm-host")?.classList.contains("off")).toBe(true); // the editor stays mounted, hidden
  expect(mocks.write).not.toHaveBeenCalled();
});

it("shows a PDF as one, not as its code to edit", async () => {
  mocks.read.mockResolvedValueOnce("%PDF-1.4\n1 0 obj\n");
  await click('.trow[title="a.txt"]');
  expect(root.textContent).toContain("This is a PDF, and the Editor shows only text.");
  expect(root.querySelector(".cm-host")?.classList.contains("off")).toBe(true);
});

it("opens saved UTF-8 that contains literal replacement characters as editable text", async () => {
  const saved = "Decoded log: \uFFFD\uFFFD\uFFFD";
  mocks.read.mockResolvedValueOnce(saved);
  await click('.trow[title="a.txt"]');
  expect(root.textContent).not.toContain("binary file");
  expect((await editorView()).state.doc.toString()).toBe(saved);
  expect(mocks.write).not.toHaveBeenCalled();
});

it("asks for no editor while no file is open", () => {
  expect(chunk.requests).toBe(0);
  expect(root.querySelector(".cm-editor")).toBeNull();
  expect(root.querySelector(".cm-host")?.classList.contains("off")).toBe(true);
});

it("says why when the editor cannot be loaded, opens no tab, and loads it on the next try", async () => {
  chunk.fail = true;
  await press('.trow[title="a.txt"]');
  await vi.waitFor(() => expect(root.textContent).toContain("The text editor could not be loaded"));
  expect(root.querySelector('.tab')).toBeNull();
  expect(root.querySelector(".cm-editor")).toBeNull();
  expect(lazy.loadedEditorCore()).toBeUndefined();
  // The same failure again reads the same.
  await press('.trow[title="a.txt"]');
  await vi.waitFor(() => expect(chunk.requests).toBe(2));
  await expect(lazy.loadEditorCore()).rejects.toThrow("The text editor could not be loaded. Open the file again to retry.");
  expect(root.querySelector('.tab')).toBeNull();
  chunk.fail = false;
  await press('.trow[title="a.txt"]');
  const view = await editorView();
  expect(view.state.doc.toString()).toBe("a");
  expect(root.querySelectorAll('.tabs li')).toHaveLength(1);
  expect(root.textContent).not.toContain("could not be loaded");
});

it("loads the editor once for files opened together, and each gets one tab", async () => {
  let release!: () => void;
  chunk.hold = new Promise<void>((resolve) => { release = resolve; });
  await press('.trow[title="a.txt"]');
  await press('.trow[title="b.txt"]');
  await press('.trow[title="b.txt"]');
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(3)); // the files are read while the chunk is still on its way
  expect(chunk.requests).toBe(1);
  expect(root.querySelector('.tab')).toBeNull(); // no tab before its text can show
  release();
  await editorView();
  await vi.waitFor(() => expect([...root.querySelectorAll('.tabs li')].map((t) => t.textContent?.includes("b.txt"))).toEqual([false, true]));
  expect(root.querySelector('.tabs li[data-on="true"]')?.textContent).toContain("b.txt"); // the one asked for last is in front
  expect(chunk.requests).toBe(1);
});

it("leaves the tab picked meanwhile in front when a file's editor arrives late, and keeps the late file one click away", async () => {
  let release!: () => void;
  chunk.hold = new Promise<void>((resolve) => { release = resolve; });
  const selected = () => root.querySelector('.tabs li[data-on="true"]')?.textContent;
  await press('.trow[title="a.txt"]');
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1));
  // b.txt is not text, so it needs no editor and opens while a.txt still waits for one.
  mocks.read.mockRejectedValueOnce(Object.assign(new Error("file is not valid UTF-8 text"), { code: "invalid_input" }));
  await press('.trow[title="b.txt"]');
  await vi.waitFor(() => expect(selected()).toContain("b.txt"));
  release();
  await vi.waitFor(() => expect(root.querySelectorAll('.tabs li')).toHaveLength(2));
  expect(selected()).toContain("b.txt");
  await press('.tabs li[data-on="false"] button');
  expect((await editorView()).state.doc.toString()).toBe("a");
  expect(selected()).toContain("a.txt");
});

it("keeps the tab picked while the remembered tab is still restoring", async () => {
  act(() => render(null, root));
  kv.get.mockImplementation(async (key: string) => (key === "files.away" ? undefined : { paths: ["a.txt"], active: "a.txt" }));
  let release!: () => void;
  chunk.hold = new Promise<void>((resolve) => { release = resolve; });
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1));

  mocks.read.mockRejectedValueOnce(Object.assign(new Error("file is not valid UTF-8 text"), { code: "invalid_input" }));
  const selected = () => root.querySelector('.tabs li[data-on="true"]')?.textContent;
  await press('.trow[title="b.txt"]');
  await vi.waitFor(() => expect(selected()).toContain("b.txt"));
  release();
  await vi.waitFor(() => expect(root.querySelectorAll('.tabs li')).toHaveLength(2));
  expect(selected()).toContain("b.txt");
});

it("brings the remembered tab back by itself when the editor could not be loaded at first", async () => {
  act(() => render(null, root));
  kv.get.mockImplementation(async (key: string) => (key.startsWith("mini.editor.open") ? { paths: ["a.txt"], active: "a.txt" } : undefined));
  chunk.fail = true;
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.textContent).toContain("The text editor could not be loaded"));
  expect(root.querySelector(".tab")).toBeNull();
  chunk.fail = false;
  await vi.waitFor(() => expect(root.querySelector('.tabs li[data-on="true"]')?.textContent).toContain("a.txt"), { timeout: 5000 });
  expect(root.textContent).not.toContain("could not be loaded");
});

it("builds nothing for a file whose editor was still loading when the Editor closed", async () => {
  let release!: () => void;
  chunk.hold = new Promise<void>((resolve) => { release = resolve; });
  await press('.trow[title="a.txt"]');
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1));
  expect(chunk.requests).toBe(1);
  act(() => render(null, root));
  release();
  await lazy.loadEditorCore(); // settles after the open that was waiting on the same load
  expect(chunk.buffers).toBe(0);
  expect(root.querySelector(".cm-editor")).toBeNull();
});

it("retires old actions on Cancel and saves a dirty tab only once on a fresh review", async () => {
  const button = (name: string) => {
    const found = [...document.querySelectorAll('[role="dialog"] button')].find(node => node.textContent === name);
    if (!(found instanceof HTMLButtonElement)) throw new Error(`Missing ${name} action`);
    return found;
  };
  await click('.trow[title="a.txt"]');
  const view = await editorView();
  await act(() => view.dispatch({ changes: { from: 1, insert: " unsaved" } }));
  await click('[aria-label="Close a.txt"]');
  const canceledSave = button("Save"), canceledDiscard = button("Don't save");
  const cancel = button("Cancel");
  await act(() => { cancel.click(); canceledDiscard.click(); canceledSave.click(); });
  expect(root.querySelector('[aria-label="Close a.txt"]')).not.toBeNull();
  expect(view.state.doc.toString()).toBe("a unsaved");
  expect(mocks.write).not.toHaveBeenCalled();

  await click('[aria-label="Close a.txt"]');
  const save = button("Save");
  await act(() => { save.click(); save.click(); });
  await vi.waitFor(() => expect(root.querySelector('.tabs li')).toBeNull());
  expect(mocks.write).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/a\.txt$/), "a unsaved", undefined);
});
