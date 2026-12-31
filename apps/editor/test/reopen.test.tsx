// @vitest-environment happy-dom
// Quitting and reopening the Editor: the open files, the one in front and its cursor come back per workspace (session.ts).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { loadEditorCore } from "../src/editorCoreLazy";
import { sessionKey } from "../src/session";

const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), cap: vi.fn() }));
const handlers = vi.hoisted(() => new Map<string, () => Promise<{ saved: boolean }>>());
const ctx = vi.hoisted(() => ({ workspace: "ws-a" }));
const viewNow = vi.hoisted(() => ({} as { instance?: string; params?: unknown }));
const settings = vi.hoisted(() => ({} as Record<string, boolean>));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
// The host kv: one map that outlives unmount/mount, and refuses a call whose expectedWorkspace is not the current one (as the host does).
const kvHost = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  const check = (ws?: string) => { if (kvHost.away) throw Object.assign(new Error("Mini is not answering."), { code: "network_error" }); if (ws !== undefined && ws !== ctx.workspace) throw new Error("storage.kv workspace changed; retry in the original workspace"); };
  return {
    data, fail: false, away: false,
    get: vi.fn(async (k: string, ws?: string) => { if (kvHost.fail) throw new Error("kv unavailable"); check(ws); return data.get(`${ws}|${k}`); }),
    set: vi.fn(async (k: string, v: unknown, ws?: string) => { if (kvHost.fail) throw new Error("kv unavailable"); check(ws); data.set(`${ws}|${k}`, v); }),
    delete: vi.fn(async (k: string, ws?: string) => { check(ws); data.delete(`${ws}|${k}`); }),
  };
});
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  settings, fs: mocks, cap: mocks.cap, kv: kvHost, context: ctx, view: viewNow, ui: { setTitle: () => {}, toast: () => {} },
  handle: (name: string, cb: () => Promise<{ saved: boolean }>) => { handlers.set(name, cb); return () => { handlers.delete(name); }; },
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection, so CodeMirror's observer
// starts a nested update that throws and the outer dispatch never reaches its listeners (the cursor moves, the app is
// not told). Browsers and WebViews fire it asynchronously. Deferring it here loops (each flush rewrites the selection),
// and these tests only move the cursor through dispatch, never the DOM selection, so the event is dropped.
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
let disk: Record<string, string>;
const slot = (ws: string) => `${ws}|${sessionKey(ws)}`;
const hide = () => window.dispatchEvent(new Event("pagehide")); // what the webview fires on its way out: flushes the debounced write
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el!.click(); }); await flush(); };
const tabNames = () => [...root.querySelectorAll<HTMLElement>(".tab")].map((t) => t.getAttribute("title") ?? t.textContent ?? "");
const view = () => EditorView.findFromDOM(root.querySelector(".cm-editor")!)!;
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); await flush(); };
const unmount = () => { act(() => render(null, root)); root.remove(); listeners.clear(); };

// The first load of the editor chunk takes longer than `flush` waits on a busy machine.
beforeAll(async () => { await loadEditorCore(); });
beforeEach(async () => {
  delete viewNow.instance; delete viewNow.params;
  delete settings["general.reopenWindowsAndTabs"];
  localStorage.clear(); listeners.clear(); vi.clearAllMocks(); ctx.workspace = "ws-a"; kvHost.data.clear(); kvHost.fail = false; kvHost.away = false;
  disk = { "a.txt": "a\n", "b.txt": "line1\nline2\nline3\nline4\n", "c.txt": "c\n" };
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => {
    const f = disk[p.split("/").pop()!];
    if (f === undefined) throw Object.assign(new Error("not found"), { code: "not_found" });
    return { kind: "file", size: f.length, mtime: 1 };
  });
  mocks.read.mockImplementation(async (p: string) => disk[p.split("/").pop()!] ?? "");
  await mount();
});
afterEach(() => { if (root.isConnected) unmount(); });

const cursorLine = () => { const v = view(); return v.state.doc.lineAt(v.state.selection.main.head).number; };

it("reopens the same files with the same one in front at the same line", async () => {
  await click('.trow[title="a.txt"]'); await click('.trow[title="b.txt"]');
  // "Open at line", the way search and other apps move the cursor.
  await act(async () => { listeners.get("command")?.({ name: "view.params", args: { params: { path: "b.txt", line: 3 } } }); }); await flush();
  await vi.waitFor(() => expect(cursorLine()).toBe(3));
  unmount();
  vi.clearAllMocks(); await mount();
  expect(tabNames().join(" ")).toMatch(/a\.txt.*b\.txt/);
  // The editor is created after the file's read resolves, which a busy machine can take longer than flush() allows.
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe(disk["b.txt"]));
  expect(cursorLine()).toBe(3);
});

it("leaves remembered files closed when the profile disables reopen", async () => {
  await click('.trow[title="b.txt"]');
  unmount();
  expect(kvHost.data.get(slot("ws-a"))).toMatchObject({ active: "b.txt" });
  settings["general.reopenWindowsAndTabs"] = false;
  await mount();
  expect(tabNames()).toEqual([]);
  await click('.trow[title="a.txt"]');
  expect(tabNames()).toEqual(["a.txt"]);
});

it("skips a file deleted since, without an error banner", async () => {
  await click('.trow[title="a.txt"]'); await click('.trow[title="c.txt"]');
  unmount();
  delete disk["c.txt"];
  await mount();
  expect(tabNames().join(" ")).toContain("a.txt");
  expect(tabNames().join(" ")).not.toContain("c.txt");
  expect(root.querySelector(".error, [role=alert]")?.textContent ?? "").not.toMatch(/not found/i);
});

it("keeps each workspace's tabs apart across a switch", async () => {
  await click('.trow[title="a.txt"]');
  hide(); await flush(); // the host moves on before the app is told, so a write after that point would be refused
  ctx.workspace = "ws-b";
  await act(async () => { listeners.get("context")?.({ workspace: "ws-b" }); }); await flush();
  expect(tabNames()).toEqual([]);
  await click('.trow[title="c.txt"]');
  hide(); await flush();
  ctx.workspace = "ws-a";
  await act(async () => { listeners.get("context")?.({ workspace: "ws-a" }); }); await flush();
  expect(tabNames().join(" ")).toContain("a.txt");
  expect(tabNames().join(" ")).not.toContain("c.txt");
  unmount(); ctx.workspace = "ws-b"; await mount();
  expect(tabNames().join(" ")).toContain("c.txt");
  expect(tabNames().join(" ")).not.toContain("a.txt");
});

it("remembers in host kv, per workspace, not in localStorage", async () => {
  // Only the open-tabs key: opening a file also writes the recent files list (recent.ts), which is not debounced.
  const sessionSets = () => kvHost.set.mock.calls.filter((c) => c[0] === sessionKey("ws-a"));
  await click('.trow[title="a.txt"]');
  expect(sessionSets()).toHaveLength(0); // debounced: nothing yet
  hide(); await flush();
  expect(sessionSets()).toHaveLength(1);
  expect(sessionSets()[0][2]).toBe("ws-a");
  expect(kvHost.data.get(slot("ws-a"))).toMatchObject({ paths: ["a.txt"], active: "a.txt" });
  expect(localStorage.getItem(sessionKey("ws-a"))).toBeNull();
});

it("a write that lands after a workspace switch is refused, never stored under the new workspace", async () => {
  await click('.trow[title="a.txt"]');
  ctx.workspace = "ws-b"; // no pagehide first: the debounced write is still waiting when the switch arrives
  await act(async () => { listeners.get("context")?.({ workspace: "ws-b" }); }); await flush();
  expect(kvHost.data.has(slot("ws-b"))).toBe(false);
  expect(kvHost.data.has(slot("ws-a"))).toBe(false);
  expect(tabNames()).toEqual([]);
});

it("moves an old localStorage entry to kv and deletes it, then restores from it", async () => {
  unmount();
  localStorage.setItem(sessionKey("ws-a"), JSON.stringify({ paths: ["a.txt", "b.txt"], active: "a.txt" }));
  await mount();
  expect(tabNames().join(" ")).toMatch(/a\.txt.*b\.txt/);
  expect(localStorage.getItem(sessionKey("ws-a"))).toBeNull();
  expect(kvHost.data.get(slot("ws-a"))).toMatchObject({ paths: ["a.txt", "b.txt"], active: "a.txt" });
});

it("with a value in kv, the old localStorage entry is deleted and kv wins", async () => {
  unmount();
  kvHost.data.set(slot("ws-a"), { paths: ["c.txt"], active: "c.txt" });
  localStorage.setItem(sessionKey("ws-a"), JSON.stringify({ paths: ["a.txt"], active: "a.txt" }));
  await mount();
  expect(tabNames().join(" ")).toContain("c.txt");
  expect(tabNames().join(" ")).not.toContain("a.txt");
  expect(localStorage.getItem(sessionKey("ws-a"))).toBeNull();
});

it("a kv failure leaves the editor working with no restore", async () => {
  await click('.trow[title="a.txt"]');
  hide(); await flush();
  unmount();
  kvHost.fail = true;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await mount();
  expect(tabNames()).toEqual([]);
  expect(root.querySelector(".cm-editor, .trow")).toBeTruthy();
  await click('.trow[title="c.txt"]'); // still usable
  expect(tabNames().join(" ")).toContain("c.txt");
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
});

it("a list that could not be read while Mini starts is kept, and its files open once Mini answers", async () => {
  await click('.trow[title="b.txt"]'); await click('.trow[title="a.txt"]');
  hide(); await flush(); unmount();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  kvHost.away = true;
  await mount();
  expect(tabNames()).toEqual([]);
  kvHost.away = false;
  hide(); await flush(); // the empty strip is what this view would write
  expect(kvHost.data.get(slot("ws-a"))).toMatchObject({ paths: ["b.txt", "a.txt"], active: "a.txt" });
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe(disk["a.txt"]), { timeout: 5000 });
  await vi.waitFor(() => expect(tabNames().join(" ")).toMatch(/b\.txt.*a\.txt/));
  warn.mockRestore();
});

it("a list that could not be read for another reason is not written over by an empty strip", async () => {
  await click('.trow[title="a.txt"]');
  hide(); await flush(); unmount();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  kvHost.fail = true;
  await mount();
  hide(); await flush();
  expect(kvHost.data.get(slot("ws-a"))).toMatchObject({ paths: ["a.txt"] });
  warn.mockRestore();
});

it("a remembered file Mini gave no answer for comes back with the others once it answers", async () => {
  await click('.trow[title="b.txt"]'); await click('.trow[title="a.txt"]');
  hide(); await flush(); unmount();
  const real = mocks.stat.getMockImplementation()!;
  let away = true;
  mocks.stat.mockImplementation(async (p: string) => { if (away && p.endsWith("a.txt")) throw Object.assign(new Error("Mini is not answering."), { code: "network_error" }); return real(p); });
  await mount();
  await vi.waitFor(() => expect(tabNames().join(" ")).toContain("b.txt")); // what could be read is there meanwhile
  hide(); await flush();
  expect(kvHost.data.get(slot("ws-a"))).toMatchObject({ paths: ["b.txt", "a.txt"], active: "a.txt" });
  away = false;
  await vi.waitFor(() => expect(tabNames().join(" ")).toMatch(/b\.txt.*a\.txt/), { timeout: 5000 });
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe(disk["a.txt"])); // in front again, since nothing else was picked
  hide(); await flush();
  expect((kvHost.data.get(slot("ws-a")) as { paths: string[] }).paths.sort()).toEqual(["a.txt", "b.txt"]);
});

it("a late restore does not close or displace tabs the user opened meanwhile", async () => {
  await click('.trow[title="a.txt"]');
  hide(); await flush();
  unmount();
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const real = kvHost.get.getMockImplementation()!;
  kvHost.get.mockImplementationOnce(async (k: string, ws?: string) => { await gate; return real(k, ws); });
  await mount();
  await click('.trow[title="c.txt"]'); // opened while the read is still out
  expect(tabNames().join(" ")).toContain("c.txt");
  await act(async () => { release(); }); await flush();
  expect(tabNames().join(" ")).toMatch(/a\.txt/);
  expect(tabNames().join(" ")).toContain("c.txt");
  expect(view().state.doc.toString()).toBe(disk["c.txt"]); // c.txt stays in front
  hide(); await flush();
  expect((kvHost.data.get(slot("ws-a")) as { paths: string[] }).paths.sort()).toEqual(["a.txt", "c.txt"]);
});

it("recovers an edited file after the frame is removed with no browser storage", async () => {
  await click('.trow[title="a.txt"]');
  act(() => { const v = view(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "unsaved" } }); });
  hide(); await flush(); unmount(); localStorage.clear();
  await mount();
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe("unsaved"));
  expect(root.querySelector('[aria-label="Unsaved changes"]')).toBeTruthy();
  expect(mocks.write).not.toHaveBeenCalled();
});

it.each([1, 2])("offers comparison when disk changed during eviction at mtime %i", async (mtime) => {
  await click('.trow[title="a.txt"]');
  act(() => { const v = view(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: "private changes" } }); });
  hide(); await flush(); unmount(); localStorage.clear();
  disk["a.txt"] = "updated on disk";
  mocks.stat.mockResolvedValue({ kind: "file", size: disk["a.txt"].length, mtime });
  await mount();
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe("private changes"));
  expect(root.textContent).toContain("Compare versions");
  expect(root.textContent).toContain("Save a copy");
  expect(mocks.write).not.toHaveBeenCalled();
});

it("keeps what was typed last when a new version of the Editor comes in, before the draft's own moment", async () => {
  const { fileDraftKey } = await import("../src/hostDrafts");
  await click('.trow[title="a.txt"]');
  act(() => { const v = view(); v.dispatch({ changes: { from: 0, insert: "the last words " } }); });
  // Nothing of the frame runs after this but what it does at once: the shell gives it 300 ms.
  await act(async () => { listeners.get("lifecycle")?.({ state: "discarding" }); }); await flush();
  expect((kvHost.data.get(`ws-a|${fileDraftKey("a.txt")}`) as { text?: string } | undefined)?.text).toMatch(/^the last words /);
});

const checkpoint = async () => {
  const check = handlers.get("view.checkpoint.v1");
  if (!check) throw new Error("Missing Editor checkpoint handler");
  return check();
};
const replaceText = (text: string) => {
  act(() => { const v = view(); v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } }); });
};
const pressSave = async (label: string) => {
  const button = [...root.querySelectorAll<HTMLButtonElement>(".phead button")].find((b) => b.textContent === label);
  if (!button) throw new Error(`Missing ${label} button`);
  await act(async () => { button.click(); });
};

it.each(["missing", "absent", "directory", "binary", "oversized", "read error"])(
  "keeps the draft discoverable across repeated eviction when the original is %s", async (state) => {
    await click('.trow[title="a.txt"]');
    replaceText("unsaved");
    expect(await checkpoint()).toEqual({ saved: true });
    unmount(); localStorage.clear();
    if (state === "missing") delete disk["a.txt"];
    if (state === "absent") mocks.stat.mockResolvedValue({ exists: false });
    if (state === "directory") mocks.stat.mockResolvedValue({ kind: "dir" });
    if (state === "binary") disk["a.txt"] = "not\0text";
    if (state === "oversized") mocks.stat.mockResolvedValue({ kind: "file", mtime: 2, size: 100_000_000 });
    if (state === "read error") mocks.read.mockRejectedValue(new Error("disk unavailable"));
    await mount();
    await vi.waitFor(() => expect(view().state.doc.toString()).toBe("unsaved"));
    expect(root.textContent).toContain("Save a copy");
    expect(root.textContent).not.toContain("Compare versions");
    replaceText(""); // clearing the document is still an edit with no readable baseline
    expect(await checkpoint()).toEqual({ saved: true });
    unmount(); localStorage.clear();
    await mount();
    await vi.waitFor(() => expect(view().state.doc.toString()).toBe(""));
    expect(root.querySelector('[aria-label="Unsaved changes"]')).toBeTruthy();
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.cap).not.toHaveBeenCalled();
  },
);

it("routes Save to a new copy when the original is missing, even if the path comes back", async () => {
  await click('.trow[title="a.txt"]');
  replaceText("unsaved");
  expect(await checkpoint()).toEqual({ saved: true });
  unmount(); delete disk["a.txt"];
  await mount();
  disk["a.txt"] = "replacement";
  await pressSave("Save a copy");
  const input = document.querySelector<HTMLInputElement>('input[placeholder="notes.md or src/snippet.ts"]');
  if (!input) throw new Error("Missing copy name field");
  await act(async () => { input.value = "copy.txt"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const create = [...document.querySelectorAll("button")].find((b) => b.textContent === "Create copy");
  if (!create) throw new Error("Missing Create copy button");
  await act(async () => { create.click(); });
  await vi.waitFor(() => expect(mocks.cap).toHaveBeenCalledWith("host.fs", "create", expect.objectContaining({
    path: expect.stringMatching(/copy\.txt$/), content: "unsaved",
  })));
  expect(mocks.write).not.toHaveBeenCalled();
});

it("keeps a dirty frame when automatic reopening is disabled", async () => {
  await click('.trow[title="a.txt"]');
  settings["general.reopenWindowsAndTabs"] = false;
  expect(await checkpoint()).toEqual({ saved: true });
  replaceText("keep this view");
  expect(await checkpoint()).toEqual({ saved: false });
});

it("keeps an undo made during a slow save and checkpoints against the new disk version", async () => {
  await click('.trow[title="a.txt"]');
  const original = disk["a.txt"];
  let finish!: () => void;
  mocks.write.mockImplementationOnce((_path: string, text: string) => new Promise<void>((resolve) => {
    finish = () => { disk["a.txt"] = text; resolve(); };
  }));
  replaceText("saving this");
  await pressSave("Save");
  await vi.waitFor(() => expect(mocks.write).toHaveBeenCalledTimes(1));
  replaceText(original);
  expect(await checkpoint()).toEqual({ saved: false });
  await act(async () => { finish(); });
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Unsaved changes"]')).toBeTruthy());
  expect(await checkpoint()).toEqual({ saved: true });
  unmount(); localStorage.clear();
  await mount();
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe(original));
  expect(root.textContent).toContain("Restored unsaved draft");
  expect(root.textContent).not.toContain("Compare versions");
  expect(disk["a.txt"]).toBe("saving this");
});

it("the notices that waited have the keyboard once they are asked for", async () => {
  await click('.trow[title="a.txt"]');
  replaceText("typed and kept");
  expect(await checkpoint()).toEqual({ saved: true });
  unmount(); await mount();
  await vi.waitFor(() => expect(root.textContent).toContain("Restored unsaved draft"));
  mocks.write.mockRejectedValueOnce(new Error("disk offline"));
  await pressSave("Save");
  await vi.waitFor(() => expect(root.querySelector(".ed-more-notices")).toBeTruthy());
  expect(root.textContent).not.toContain("Restored unsaved draft");
  root.querySelector<HTMLElement>(".ed-more-notices")?.focus();
  await click(".ed-more-notices");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("See changes"));
});

const goTo = async (path: string, line: number) => { await act(async () => { listeners.get("command")?.({ name: "view.params", args: { params: { path, line } } }); }); await flush(); await vi.waitFor(() => expect(cursorLine()).toBe(line)); };
const long = (n: number) => `${Array.from({ length: n }, (_, i) => `row number ${i + 1}`).join("\n")}\n`;

it("brings every open file back at its own line, not only the one in front", async () => {
  disk["a.txt"] = long(40); disk["b.txt"] = long(60);
  await goTo("a.txt", 12); await goTo("b.txt", 33);
  unmount(); await mount();
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe(disk["b.txt"]));
  expect(cursorLine()).toBe(33);
  await click('.tab[data-tab="a.txt"] .name');
  expect(cursorLine()).toBe(12);
});

it("opens a file that was closed at the line it was left at, and another program's line still wins", async () => {
  disk["a.txt"] = long(40);
  await click('.trow[title="b.txt"]'); await goTo("a.txt", 21);
  await click('.tab[data-tab="a.txt"] .x');
  await click('.trow[title="a.txt"]');
  expect(cursorLine()).toBe(21);
  await click('.tab[data-tab="a.txt"] .x');
  unmount(); await mount();
  expect(tabNames().join(" ")).not.toContain("a.txt");
  await click('.trow[title="a.txt"]');
  expect(cursorLine()).toBe(21);
  await click('.tab[data-tab="a.txt"] .x');
  await goTo("a.txt", 5);
});

it("finds the line again when the file changed while it was closed", async () => {
  disk["a.txt"] = long(40);
  await click('.trow[title="b.txt"]'); await goTo("a.txt", 21);
  unmount();
  disk["a.txt"] = `added\nadded too\n${disk["a.txt"]}`;
  await mount();
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe(disk["a.txt"]));
  expect(cursorLine()).toBe(23);
});

it("a view Mini opens again with the line it was once asked for goes to where the person was since, a new ask to its line", async () => {
  disk["a.txt"] = long(40);
  viewNow.instance = "p1";
  unmount();
  viewNow.params = { path: "a.txt", line: 7 };
  await mount();
  await vi.waitFor(() => expect(cursorLine()).toBe(7));
  await act(async () => { const v = view(); v.dispatch({ selection: { anchor: v.state.doc.line(30).from } }); }); await flush();
  unmount(); await mount();
  await vi.waitFor(() => expect(view().state.doc.toString()).toBe(disk["a.txt"]));
  await flush();
  expect(cursorLine()).toBe(30);
  unmount();
  viewNow.params = { path: "a.txt", line: 9 };
  await mount();
  await vi.waitFor(() => expect(cursorLine()).toBe(9));
});
