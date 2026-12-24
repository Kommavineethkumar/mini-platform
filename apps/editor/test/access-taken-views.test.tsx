// @vitest-environment happy-dom
// What it can touch, round one hundred and sixty-three: the Editor's other views follow the word that the person took its
// workspace folder back on Mini's map. While it is taken, Quick Open, Find in Files, the pinned files' check and Copy ask the
// folder nothing: Quick Open's list and Find in Files' results show the one calm line with Open in Library, the pinned rows keep
// what each file was last found to be, and a Copy is refused calmly. An answer sent before the word is dropped. Put back, Quick
// Open reads the folder again, an open Find in Files runs again and each pinned file is checked once more.
// Round one hundred and sixty-six: while taken, Quick Open still lists the open tabs (they need no read of the folder) under the
// calm line, and picking one works; the word publishes the pinned rows at once, not after a check still at the host; and a Copy
// refused while taken says why on the banner.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { placesKey, spotAt } from "../src/place";
import { moreRow } from "@mini/kit/src/testing/more";

/** The host's folder prefix, as the Editor writes it (paths.ts WORKSPACE). */
const W = vi.hoisted(() => `${"$"}{workspace}/`);
const disk = vi.hoisted(() => ({ files: new Map<string, string>() }));
const notFound = vi.hoisted(() => () => Object.assign(new Error("not found"), { code: "not_found" }));
const mocks = vi.hoisted(() => ({
  list: vi.fn(), stat: vi.fn(), read: vi.fn(), write: vi.fn(), watch: vi.fn(), remove: vi.fn(), invoke: vi.fn(), cap: vi.fn(),
}));
const host = vi.hoisted(() => ({ listeners: new Map<string, Set<(v: unknown) => void>>(), opened: [] as unknown[], handlers: new Map<string, (input: unknown) => unknown>() }));
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return {
    data,
    get: vi.fn(async (k: string, ws?: string) => data.get(`${ws}|${k}`)),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => { data.set(`${ws}|${k}`, structuredClone(v)); }),
    delete: vi.fn(async (k: string, ws?: string) => { data.delete(`${ws}|${k}`); }),
  };
});
const sidebar = vi.hoisted(() => ({ set: vi.fn(async (_entries: unknown[]) => 0) }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", async () => {
  const { makeDuplicate } = await import("../../../sdk/js/src/viewDuplicate");
  const handle = (name: string, fn: (input: unknown) => unknown) => { host.handlers.set(name, fn); return () => { if (host.handlers.get(name) === fn) host.handlers.delete(name); }; };
  return { mini: {
    settings: {}, fs: mocks, cap: mocks.cap, kv: kvHost, invoke: mocks.invoke, context: { workspace: "ws-a" }, view: {}, handle, duplicate: makeDuplicate(handle),
    ui: { setTitle: () => {}, toast: () => {}, openView: (t: unknown) => { host.opened.push(t); } },
    sidebar: { set: sidebar.set, on: () => () => {} },
    on: (name: string, fn: (v: unknown) => void) => {
      const set = host.listeners.get(name) ?? new Set();
      set.add(fn);
      host.listeners.set(name, set);
      return () => { set.delete(fn); };
    },
  } };
});

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const LINE = "The Editor can no longer reach this folder. You can allow it again on the Editor's page in the Library.";
const OLD = "first line\nthe spot is here\nlast line\n";
let root: HTMLDivElement;
const need = <T,>(value: T | null | undefined): T => { if (value == null) throw new Error("expected a value"); return value; };
const rel = (p: string) => p.slice(W.length);
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
/** Press Pin in the path bar's More menu ("Pin this file"). */
const pinViaMore = async () => {
  await act(async () => { need(root.querySelector<HTMLButtonElement>('button[aria-label="More"]')).click(); });
  const row = moreRow("Pin this file");
  await act(async () => { need(row).click(); });
};
const say = async (lost: string[], back: string[] = []) => {
  await act(async () => { for (const fn of host.listeners.get("access") ?? []) fn({ lost, back }); });
  await flush();
};
const key = async (k: string, shiftKey = false) => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, metaKey: true, shiftKey, bubbles: true, cancelable: true })); }); await flush(); };
const held = (where: string) => root.querySelector(`[data-access-taken="${where}"]`);
const quickRows = () => [...root.querySelectorAll(".qo .res .n")].map((n) => n.textContent);
const findRows = () => [...root.querySelectorAll('.fif [role="option"]')];
const findType = async (text: string) => {
  const input = need(root.querySelector<HTMLInputElement>('input[aria-label="Find in files"]'));
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  await flush();
};
const askedFolder = () => mocks.list.mock.calls.length + mocks.stat.mock.calls.length + mocks.read.mock.calls.length + mocks.invoke.mock.calls.length + mocks.cap.mock.calls.length;
const clearAsks = () => { for (const m of [mocks.list, mocks.stat, mocks.read, mocks.invoke, mocks.cap, mocks.remove]) m.mockClear(); };
const rows = () => (sidebar.set.mock.calls.at(-1)?.[0] ?? []) as { id: string; subtitle?: string }[];
const subtitleOf = (id: string) => rows().find((r) => r.id === id)?.subtitle;
const call = async (name: string, input: unknown) => { let out: unknown; await act(async () => { out = await need(host.handlers.get(name))(input); }); await flush(); return out; };
const openTree = async (name: string) => {
  await act(async () => { need(root.querySelector<HTMLElement>(`.trow[title="${name}"]`)).click(); });
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  await vi.waitFor(() => expect(root.querySelector(`.tab[data-on="true"][title="${name}"]`)).toBeTruthy());
  await flush();
};
const openA = () => openTree("a.txt");
const activeTab = () => root.querySelector('.tab[data-on="true"]')?.getAttribute("title");
const quickType = async (text: string) => {
  const input = need(root.querySelector<HTMLInputElement>('input[aria-label="Go to file"]'));
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
};

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); for (const m of Object.values(mocks)) m.mockReset(); host.listeners.clear(); host.handlers.clear(); host.opened.length = 0; kvHost.data.clear();
  disk.files = new Map([["a.txt", "one"], ["b.md", "all new text\n"]]);
  mocks.list.mockImplementation(async () => [...disk.files.keys()].map((name) => ({ name, kind: "file", size: need(disk.files.get(name)).length, mtime: 1 })));
  mocks.stat.mockImplementation(async (p: string) => { const t = disk.files.get(rel(p)); if (t === undefined) throw notFound(); return { kind: "file", size: t.length, mtime: 1 }; });
  mocks.read.mockImplementation(async (p: string) => { const t = disk.files.get(rel(p)); if (t === undefined) throw notFound(); return t; });
  mocks.watch.mockImplementation(async () => () => {});
  mocks.invoke.mockResolvedValue({ status: "error" }); // Files cannot search here: the Editor scans the folder itself
  mocks.cap.mockImplementation(async (_id: string, op: string, a: { path: string; content: string }) => {
    if (op === "create") { if (disk.files.has(rel(a.path))) throw new Error("File exists"); disk.files.set(rel(a.path), a.content); }
    return {};
  });
  mocks.remove.mockImplementation(async (p: string) => { disk.files.delete(rel(p)); });
  // b.md lost the spot kept in it; gone.md is not in the folder.
  kvHost.data.set(`ws-a|${placesKey("ws-a")}`, { v: 1, pins: [{ path: "b.md", at: 1, spot: spotAt(OLD, OLD.indexOf("spot")) }, { path: "gone.md", at: 2 }] });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('.trow[title="a.txt"]')).toBeTruthy());
  await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("Quick Open asks nothing while taken, shows the one calm line, and reads the folder again once it is put back", async () => {
  // Indexed once while the folder was there.
  await key("p");
  await vi.waitFor(() => expect(quickRows()).toEqual(["a.txt", "b.md"]));
  await act(async () => { root.querySelector<HTMLElement>(".qo-scrim")?.click(); });
  await say(["host.fs"]);
  clearAsks();
  await key("p");
  expect(held("quick-open")?.textContent).toContain(LINE);
  expect(quickRows()).toEqual([]);
  expect(root.querySelector(".qo")?.textContent).not.toContain("No file matches");
  expect(askedFolder()).toBe(0);
  await act(async () => { need(held("quick-open")?.querySelector("button")).click(); });
  expect(host.opened).toEqual([expect.objectContaining({ app: "core", view: "library", params: expect.objectContaining({ appId: "dev.mini.editor" }) })]);

  // Put back while it is open: the old index is stale, so the folder is read again and shows what is there now.
  disk.files.set("c.txt", "three");
  await say([], ["host.fs"]);
  expect(held("quick-open")).toBeNull();
  await vi.waitFor(() => expect(quickRows()).toEqual(["a.txt", "b.md", "c.txt"]));
});

it("Quick Open drops an index begun before the word, and the next open reads again", async () => {
  let release = () => {};
  mocks.list.mockImplementationOnce(() => new Promise((done) => { release = () => done([{ name: "late.txt", kind: "file", size: 1, mtime: 1 }]); }));
  await key("p");
  expect(root.querySelector(".qo")?.textContent).toContain("Indexing files");
  await say(["host.fs"]);
  await act(async () => { release(); });
  await flush();
  expect(quickRows()).toEqual([]);
  expect(held("quick-open")?.textContent).toContain(LINE);
  await act(async () => { root.querySelector<HTMLElement>(".qo-scrim")?.click(); });
  await say([], ["host.fs"]);
  clearAsks();
  await key("p");
  await vi.waitFor(() => expect(quickRows()).toEqual(["a.txt", "b.md"]));
  expect(mocks.list).toHaveBeenCalled();
});

it("Quick Open lists the open tabs under the calm line while taken, and picking one works, asking nothing", async () => {
  // Indexed once while the folder was there: c.txt is in that index but not open.
  disk.files.set("c.txt", "three");
  await key("p");
  await vi.waitFor(() => expect(quickRows()).toEqual(["a.txt", "b.md", "c.txt"]));
  await act(async () => { root.querySelector<HTMLElement>(".qo-scrim")?.click(); });
  await openA();
  await openTree("b.md");
  await say(["host.fs"]);
  clearAsks();
  await key("p");
  // The calm line and Open in Library stand above the open tabs, in place of the folder's index.
  expect(held("quick-open")?.textContent).toContain(LINE);
  expect(need(held("quick-open")).compareDocumentPosition(need(root.querySelector(".qo-list"))) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(quickRows()).toEqual(["a.txt", "b.md"]);
  await quickType("a.t");
  expect(quickRows()).toEqual(["a.txt"]);
  await quickType("three");
  expect(quickRows()).toEqual([]);
  expect(root.querySelector(".qo")?.textContent).toContain("No open file matches");
  await quickType("");
  expect(quickRows()).toEqual(["a.txt", "b.md"]);
  // Picking an open tab brings it to the front; nothing is held and nothing is read.
  await act(async () => { need([...root.querySelectorAll<HTMLElement>(".qo .res")].find((r) => r.textContent?.includes("a.txt"))).click(); });
  await flush();
  expect(root.querySelector(".qo")).toBeNull();
  expect(activeTab()).toBe("a.txt");
  expect(root.querySelector('[data-access-taken="folder"]')?.textContent).not.toContain("can't be opened");
  expect(askedFolder()).toBe(0);
});

it("Find in Files searches nothing while taken, shows the calm line, and runs again once it is put back", async () => {
  await say(["host.fs"]);
  clearAsks();
  await key("f", true);
  await findType("one");
  expect(askedFolder()).toBe(0);
  expect(held("find-in-files")?.textContent).toContain(LINE);
  expect(findRows()).toHaveLength(0);
  expect(root.querySelector(".fif .err")).toBeNull();
  expect(root.querySelector(".fif")?.textContent).not.toContain("Retry search");
  await act(async () => { need(held("find-in-files")?.querySelector("button")).click(); });
  expect(host.opened).toHaveLength(1);

  await say([], ["host.fs"]);
  expect(held("find-in-files")).toBeNull();
  await vi.waitFor(() => expect(findRows().map((r) => r.getAttribute("aria-label"))).toEqual(["a.txt line 1: one"]));
});

it("Find in Files drops a search begun before the word", async () => {
  let answer = (_v: unknown) => {};
  mocks.invoke.mockImplementationOnce(() => new Promise((done) => { answer = done; }));
  await key("f", true);
  await findType("one");
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  await say(["host.fs"]);
  clearAsks();
  await act(async () => { answer({ status: "ok", output: { results: [{ path: "a.txt", kind: "file" }], truncated: false } }); });
  await flush();
  expect(findRows()).toHaveLength(0);
  expect(held("find-in-files")?.textContent).toContain(LINE);
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.list).not.toHaveBeenCalled();
});

it("the pinned rows keep what each file was last found to be while taken, asking nothing, and are checked again once put back", async () => {
  await vi.waitFor(() => expect(subtitleOf("b.md")).toBe("Your spot here moved · Workspace folder"));
  expect(subtitleOf("gone.md")).toBe("Not in the folder now · Workspace folder");
  await openA();
  await say(["host.fs"]);
  clearAsks(); sidebar.set.mockClear();
  // A pin pressed while taken publishes the rows again: the open file is the buffer, the others are not looked at.
  await pinViaMore();
  await flush();
  expect(sidebar.set).toHaveBeenCalled();
  expect(askedFolder()).toBe(0);
  expect(subtitleOf("b.md")).toBe("Your spot here moved · Workspace folder");
  expect(subtitleOf("gone.md")).toBe("Not in the folder now · Workspace folder");
  expect(subtitleOf("a.txt")).toBe("Workspace folder");

  disk.files.set("gone.md", "back again");
  disk.files.set("b.md", OLD);
  await say([], ["host.fs"]);
  await vi.waitFor(() => expect(subtitleOf("gone.md")).toBe("Workspace folder"));
  expect(subtitleOf("b.md")).toBe("Workspace folder");
  expect(mocks.stat).toHaveBeenCalledWith(`${W}gone.md`);
});

it("the pinned files' check begun before the word is dropped", async () => {
  await vi.waitFor(() => expect(subtitleOf("gone.md")).toBe("Not in the folder now · Workspace folder"));
  await openA();
  // The rows the opened file brings are out before the check this is about begins.
  for (let n = -1; n !== sidebar.set.mock.calls.length;) { n = sidebar.set.mock.calls.length; await act(async () => { await new Promise((r) => setTimeout(r, 250)); }); }
  disk.files.set("gone.md", "here now");
  let release: (() => void) | null = null;
  mocks.stat.mockImplementationOnce((p: string) => new Promise((done) => { release = () => done({ kind: "file", size: 8, mtime: 1, path: p }); }));
  sidebar.set.mockClear();
  await pinViaMore();
  await vi.waitFor(() => expect(release).not.toBeNull()); // the check is under way at the host
  expect(sidebar.set).not.toHaveBeenCalled();
  clearAsks();
  await say(["host.fs"]);
  // The word publishes the rows at once, without waiting for that check: each keeps what it was last found to be, the new pin included.
  expect(sidebar.set).toHaveBeenCalledTimes(1);
  expect(askedFolder()).toBe(0);
  expect(subtitleOf("gone.md")).toBe("Not in the folder now · Workspace folder");
  expect(subtitleOf("a.txt")).toBe("Workspace folder");
  await act(async () => { release?.(); });
  await flush();
  // The answer sent before the word never shows.
  expect(sidebar.set).toHaveBeenCalledTimes(1);
  expect(subtitleOf("gone.md")).toBe("Not in the folder now · Workspace folder");
});

it("the word that the folder is back publishes at once too, not after a check begun while it was taken", async () => {
  await vi.waitFor(() => expect(subtitleOf("gone.md")).toBe("Not in the folder now · Workspace folder"));
  await say(["host.fs"]);
  disk.files.set("gone.md", "here now");
  // Put back: the word's own check of b.md waits at the host, the others answer.
  let release: (() => void) | null = null;
  mocks.stat.mockImplementationOnce((p: string) => new Promise((done) => { release = () => done({ kind: "file", size: 8, mtime: 1, path: p }); }));
  sidebar.set.mockClear();
  await say([], ["host.fs"]);
  await vi.waitFor(() => expect(release).not.toBeNull());
  // Taken again while that check is out: the rows are published at once, as last found, and its answer is dropped.
  await say(["host.fs"]);
  expect(sidebar.set).toHaveBeenCalledTimes(1);
  expect(subtitleOf("gone.md")).toBe("Not in the folder now · Workspace folder");
  await act(async () => { release?.(); });
  await flush();
  expect(sidebar.set).toHaveBeenCalledTimes(1);
});

it("Copy is refused with the calm line while taken, writing and reading nothing", async () => {
  await openA();
  const made = await call("view.duplicate", { params: null }) as { params: Record<string, unknown> };
  expect(made).toEqual({ params: { path: "a copy.txt" }, title: "a copy.txt" });
  await say(["host.fs"]);
  clearAsks();
  expect(await call("view.duplicate", { params: null })).toBeNull();
  // The answer carries no words, so the banner says why nothing was copied.
  expect(root.querySelector('[data-access-taken="folder"]')?.textContent).toContain("a.txt can't be copied until access comes back.");
  expect(await call("view.duplicate.discard", { params: made.params })).toEqual({ deleted: false, reason: LINE });
  expect(askedFolder()).toBe(0);
  expect(mocks.remove).not.toHaveBeenCalled();
  expect(disk.files.get("a copy.txt")).toBe("one");

  await say([], ["host.fs"]);
  expect(await call("view.duplicate.discard", { params: made.params })).toEqual({ deleted: true });
});
