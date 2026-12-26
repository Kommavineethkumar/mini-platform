// @vitest-environment happy-dom
// What it can touch: the Editor follows the person's own press on Mini's map. Its folder taken back: every watch ends, the
// open buffers and their unsaved text stay, one banner says so and Save says why it waits. Put back: the watches start again
// and the open file is read again without losing unsaved text.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({ write: vi.fn(), cap: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), watch: vi.fn() }));
const host = vi.hoisted(() => ({ listeners: new Map<string, Set<(v: unknown) => void>>(), opened: [] as unknown[], ask: vi.fn(async (capability: string) => ({ capability, state: "off", ok: false, canAsk: false, answer: "no" })) }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, cap: mocks.cap, access: { ask: host.ask }, context: { workspace: "ws-a" }, view: {}, handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {}, openView: (t: unknown) => { host.opened.push(t); } },
  on: (name: string, fn: (v: unknown) => void) => {
    const set = host.listeners.get(name) ?? new Set();
    set.add(fn);
    host.listeners.set(name, set);
    return () => { set.delete(fn); };
  },
} }));

let root: HTMLDivElement;
let disk: { text: string; mtime: number };
const watchers = new Map<string, { cb: (c: { name?: string; kind: string }[]) => void; off: ReturnType<typeof vi.fn> }>();
const need = <T,>(value: T | null | undefined): T => { if (value == null) throw new Error("expected a value"); return value; };
const view = () => need(EditorView.findFromDOM(need(root.querySelector<HTMLElement>(".cm-editor"))));
const say = async (lost: string[], back: string[] = []) => {
  await act(async () => { for (const fn of host.listeners.get("access") ?? []) fn({ lost, back }); });
};
const banner = (kind = "folder") => root.querySelector(`[data-access-taken="${kind}"]`);
const type = async (text: string) => { await act(async () => { view().dispatch({ changes: { from: view().state.doc.length, insert: text } }); }); };
const saveButton = () => [...root.querySelectorAll<HTMLButtonElement>(".phead button")].find((b) => b.textContent === "Save");

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); watchers.clear(); host.listeners.clear(); host.opened.length = 0;
  disk = { text: "one", mtime: 1 };
  mocks.list.mockResolvedValue([{ name: "a.txt", kind: "file" }]);
  mocks.stat.mockImplementation(async () => ({ kind: "file", size: disk.text.length, mtime: disk.mtime }));
  mocks.read.mockImplementation(async () => disk.text);
  mocks.write.mockImplementation(async (_p: string, text: string) => { disk = { text, mtime: disk.mtime + 1 }; });
  mocks.watch.mockImplementation(async (path: string, cb: never) => { const off = vi.fn(); watchers.set(path, { cb, off }); return off; });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="a.txt"]')).toBeTruthy());
  await act(async () => { need(root.querySelector<HTMLElement>('.trow[title="a.txt"]')).click(); });
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe("one"));
  await vi.waitFor(() => expect(watchers.has(WORKSPACE)).toBe(true));
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("keeps the buffer and its unsaved text, stops watching, and Save says why it waits", async () => {
  await type(" mine");
  await say(["host.fs"]);
  expect(banner()?.textContent).toContain("The Editor can no longer reach this folder.");
  expect(banner()?.textContent).toContain("Your open files stay here; saving waits until access comes back.");
  expect(need(watchers.get(WORKSPACE)).off).toHaveBeenCalled();
  expect(view().state.doc.toString()).toBe("one mine");

  mocks.read.mockClear(); mocks.stat.mockClear();
  await act(async () => { need(saveButton()).click(); });
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.read).not.toHaveBeenCalled();
  expect(banner()?.textContent).toContain("a.txt is not saved yet. Your text stays here; save again once access comes back.");
  expect(root.querySelector(".ed-save-fail, [role=\"alert\"]")).toBeNull();
  expect(view().state.doc.toString()).toBe("one mine");

  // Coming back to the Editor reads nothing from the folder while it is taken.
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(mocks.stat).not.toHaveBeenCalled();

  const press = (label: string) => act(async () => { need([...need(banner()).querySelectorAll("button")].find((b) => b.textContent?.trim() === label)).click(); });
  // Mini's card is asked for with why; after a no the text is still there and still held.
  await press("Allow again…");
  expect(host.ask).toHaveBeenCalledWith("host.fs", { reason: expect.stringContaining("save the files") });
  await vi.waitFor(() => expect(banner()?.textContent).toContain("You said no"));
  await press("Open in Library");
  expect(host.opened).toEqual([expect.objectContaining({ app: "core", view: "library", params: expect.objectContaining({ appId: "dev.mini.editor", section: "granted" }) })]);
});

it("when access comes back, the banner goes, the watch starts again and unsaved text is kept", async () => {
  await type(" mine");
  await say(["host.fs"]);
  const watches = mocks.watch.mock.calls.length;
  await say([], ["host.fs"]);
  expect(banner()).toBeNull();
  await vi.waitFor(() => expect(mocks.watch.mock.calls.length).toBeGreaterThan(watches));
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalled());
  expect(view().state.doc.toString()).toBe("one mine");
  expect(root.textContent).not.toContain("changed on disk");
  await act(async () => { need(saveButton()).click(); });
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledWith(expect.stringContaining("a.txt"), "one mine", undefined));
});

it("a disk copy that changed under unsaved text goes to the changed-on-disk banner, never over the text", async () => {
  await type(" mine");
  await say(["host.fs"]);
  disk = { text: "theirs", mtime: 1 }; // the same time stamp: the text itself is compared
  await say([], ["host.fs"]);
  await vi.waitFor(() => expect(root.textContent).toContain("a.txt changed on disk while you have unsaved edits."));
  expect(view().state.doc.toString()).toBe("one mine");
  expect(mocks.write).not.toHaveBeenCalled();
});

it("a file with no unsaved text takes the disk copy when access comes back", async () => {
  await say(["host.fs"]);
  disk = { text: "two", mtime: 2 };
  await say([], ["host.fs"]);
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe("two"));
});

it("says what lost storage means, keeps the folder watched, and ignores access it does not know", async () => {
  await say(["vault"]);
  expect(root.querySelector("[data-access-taken]")).toBeNull();
  await say(["storage.kv"]);
  expect(banner("storage")?.textContent).toContain("can't remember your open files or keep a backup of unsaved text");
  expect(banner()).toBeNull();
  expect(need(watchers.get(WORKSPACE)).off).not.toHaveBeenCalled();
  await say(["host.fs"]);
  expect(banner("storage")).toBeNull();
  expect(banner()?.textContent).toContain("It can't keep a backup of unsaved text either");
  await say([], ["host.fs", "storage.kv"]);
  expect(root.querySelector("[data-access-taken]")).toBeNull();
});

it("starts over in another workspace", async () => {
  await say(["host.fs"]);
  expect(banner()).not.toBeNull();
  await act(async () => { for (const fn of host.listeners.get("context") ?? []) fn({ workspace: "ws-b" }); });
  expect(banner()).toBeNull();
});

it("follows what the host says by itself: an access that ended, and one allowed for longer than a call", async () => {
  const hostSays = (data: unknown) => act(async () => { for (const fn of host.listeners.get("app.event") ?? []) fn({ name: "access", data }); });
  await hostSays({ capability: "host.fs", allowed: false });
  expect(banner()).not.toBeNull();
  await hostSays({ capability: "host.fs", allowed: true, once: true });
  expect(banner()).not.toBeNull();
  await hostSays({ capability: "host.fs", allowed: true });
  await vi.waitFor(() => expect(banner()).toBeNull());
});
