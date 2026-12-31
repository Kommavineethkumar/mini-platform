// @vitest-environment happy-dom
// Autosave in the real app: a changed file is saved after a pause when the setting is on, and the person's text is never
// written over a file that changed on disk, nor lost. The pause is shortened here; the rules are in autosave.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { readFileSync } from "node:fs";
import { App } from "../src/App";

const PAUSE = 60;
vi.mock("../src/autosave", async (actual) => ({ ...(await actual<typeof import("../src/autosave")>()), AUTOSAVE_PAUSE_MS: 60 }));

const host = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, disk: {} as Record<string, string>, mtime: {} as Record<string, number>, toasts: [] as string[] }));
const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, Set<(data: unknown) => void>>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get settings() { return host.settings; }, fs: mocks, cap: vi.fn(async () => ({})), context: { workspace: "ws-auto" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast: (t: string) => { host.toasts.push(t); } },
  on: (event: string, cb: (data: unknown) => void) => { const set = listeners.get(event) ?? new Set(); listeners.set(event, set); set.add(cb); return () => { set.delete(cb); }; },
} }));
const emit = (event: string, data: unknown) => act(async () => { for (const cb of listeners.get(event) ?? []) cb(data); });

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const name = (p: string) => p.split("/").pop() ?? "";
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
/** An autosave landed: waited for by what is on disk, not by time (the machine may be busy). */
const onDisk = async (file: string, text: string) => { await vi.waitFor(() => expect(host.disk[file]).toBe(text), { timeout: 5000, interval: 20 }); await flush(); };
const pause = async () => { await act(async () => { await new Promise((r) => setTimeout(r, PAUSE * 2)); }); await flush(); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const editor = () => EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement) as EditorView;
const type = (text: string) => act(async () => { const v = editor(); v.dispatch({ changes: { from: v.state.doc.length, insert: text } }); });
async function open(file: string) {
  await click(`.trow[title="${file}"]`);
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
}
/** Another program writes the file: new text and a newer time on disk, with no word to the Editor. */
const outside = (file: string, text: string) => { host.disk[file] = text; host.mtime[file] = (host.mtime[file] ?? 1) + 1; };

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks();
  host.settings = { autosave: true }; host.toasts = [];
  host.disk = { "notes.txt": "one\n", "other.txt": "two\n" }; host.mtime = {};
  mocks.list.mockImplementation(async () => Object.keys(host.disk).map((n) => ({ name: n, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => ({ kind: "file", size: host.disk[name(p)]?.length ?? 0, mtime: host.mtime[name(p)] ?? 1 }));
  mocks.read.mockImplementation(async (p: string) => host.disk[name(p)] ?? "");
  mocks.write.mockImplementation(async (p: string, text: string) => { outside(name(p), text); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("autosaves a changed file after a pause when the setting is on", async () => {
  await open("notes.txt");
  await type("mine");
  expect(mocks.write).not.toHaveBeenCalled(); // not on the keystroke: after the pause
  expect(root.querySelector(".sb.unsaved")).toBeTruthy();
  await onDisk("notes.txt", "one\nmine");
  expect(mocks.write).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(root.querySelector(".sb.saved")).toBeTruthy());
  expect(host.toasts).toEqual([]); // it says nothing each time; the status bar reads Saved
  // Typing again saves again, on top of what the first autosave wrote.
  await type(" more");
  await onDisk("notes.txt", "one\nmine more");
  expect(root.textContent).not.toContain("changed on disk");
});

it("is off by default: a changed file is not saved until the person saves it", async () => {
  host.settings = {};
  await open("notes.txt");
  await type("mine");
  await pause();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(root.querySelector(".sb.unsaved")).toBeTruthy();
  const manifest = JSON.parse(readFileSync(`${__dirname}/../manifest.json`, "utf8")) as { settings: { key: string; default?: unknown; title: string }[] };
  expect(manifest.settings.find((s) => s.key === "autosave")).toMatchObject({ type: "boolean", default: false, title: "Save automatically" });
});

it("does not autosave over a file that changed on disk since it was opened", async () => {
  await open("notes.txt");
  outside("notes.txt", "theirs\n"); // the race: the Editor has not heard of it when the pause ends
  await type("mine");
  await pause();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(host.disk["notes.txt"]).toBe("theirs\n"); // what the other program wrote is still there
  expect(editor().state.doc.toString()).toBe("one\nmine"); // and so is what the person typed
  expect(root.textContent).toContain("notes.txt changed on disk while you have unsaved edits.");
  // It stays held: more typing does not try to write over the file either.
  await type(" more");
  await pause();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(editor().state.doc.toString()).toBe("one\nmine more");
});

it("does not autosave an untitled buffer", async () => {
  await emit("intent", { intent: "share.text", data: { text: "a thought", title: "Untitled snippet" } });
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  await type(" and more");
  await pause();
  expect(mocks.write).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')).toBeNull(); // and it does not ask for a name on its own
  expect(editor().state.doc.toString()).toBe("a thought and more");
});

it("saves a file left behind in another tab", async () => {
  await open("notes.txt");
  await type("mine");
  await open("other.txt"); // before the pause ends
  await onDisk("notes.txt", "one\nmine");
  expect(mocks.write).toHaveBeenCalledTimes(1);
  expect(host.disk).toEqual({ "notes.txt": "one\nmine", "other.txt": "two\n" });
});

it("starts with files already changed when the setting is turned on, and stops when it is turned off", async () => {
  host.settings = {};
  await open("notes.txt");
  await type("mine");
  await pause();
  expect(mocks.write).not.toHaveBeenCalled();
  host.settings = { autosave: true };
  await emit("settings", host.settings);
  await onDisk("notes.txt", "one\nmine");
  await type("!");
  host.settings = { autosave: false };
  await emit("settings", host.settings);
  await pause();
  expect(host.disk["notes.txt"]).toBe("one\nmine");
});

it("says once when an autosave fails, keeps the text, and tries again only after a save works", async () => {
  await open("notes.txt");
  mocks.write.mockRejectedValueOnce(new Error("the disk is full"));
  await type("mine");
  await vi.waitFor(() => expect(root.textContent).toContain("Could not save notes.txt"), { timeout: 5000 });
  expect(editor().state.doc.toString()).toBe("one\nmine");
  await type(" more");
  await pause();
  expect(mocks.write).toHaveBeenCalledTimes(1); // not tried again after every pause
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); // the person saves
  await onDisk("notes.txt", "one\nmine more");
  await type("!");
  await onDisk("notes.txt", "one\nmine more!");
});

it("a save of the file in front is said by the status bar alone, so no notice lies over the buttons above it", async () => {
  host.settings = {};
  await open("notes.txt");
  const save = async () => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true })); }); await flush(); };
  const said = () => [...root.querySelectorAll('.status [role="status"]')].map((e) => e.textContent).filter((t) => t?.startsWith("Saved"));
  await type("mine"); await save();
  await onDisk("notes.txt", "one\nmine");
  expect(root.querySelector(".sb.saved")).toBeTruthy();
  expect(host.toasts).toEqual([]);
  expect(said()).toEqual(["Saved notes.txt"]);
  // A second save is news to a screen reader too.
  await type("!"); await save();
  expect(said()).toEqual(["Saved notes.txt\u00a0"]);
});

it("saves by itself once Mini answers again, and takes its own notice away", async () => {
  await open("notes.txt");
  mocks.write.mockRejectedValueOnce(Object.assign(new Error("fetch failed"), { code: "network_error" }));
  await type("mine");
  await vi.waitFor(() => expect(root.textContent).toContain("Could not save notes.txt"), { timeout: 5000 });
  // Nothing is typed and nothing is pressed.
  await onDisk("notes.txt", "one\nmine");
  await vi.waitFor(() => expect(root.textContent).not.toContain("Could not save notes.txt"));
});

it("a file closed before the pause is over is saved and closed with no question, and one that could not be saved is asked about", async () => {
  await open("notes.txt"); await type("mine");
  await act(async () => { root.querySelector<HTMLElement>('.tab[data-tab="notes.txt"] .x')?.click(); }); await flush();
  await vi.waitFor(() => expect(root.querySelector('.tab[data-tab="notes.txt"]')).toBeNull());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.disk["notes.txt"]).toBe("one\nmine");
  await open("notes.txt"); await type("!");
  mocks.write.mockRejectedValueOnce(Object.assign(new Error("file: permission denied by the operating system"), { code: "forbidden" }));
  await act(async () => { root.querySelector<HTMLElement>('.tab[data-tab="notes.txt"] .x')?.click(); }); await flush();
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Save changes to notes.txt?"));
  expect(root.querySelector('.tab[data-tab="notes.txt"]')).toBeTruthy();
});
