// @vitest-environment happy-dom
// A file moved or deleted outside the Editor while it has unsaved edits: the Editor says so, and the text can always be saved.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";

const host = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, disk: {} as Record<string, string>, mtime: {} as Record<string, number>, toasts: [] as string[], kv: {} as Record<string, unknown> }));
const mocks = vi.hoisted(() => ({ write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, Set<(data: unknown) => void>>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get settings() { return host.settings; }, fs: mocks, cap: vi.fn(async () => ({})),
  kv: { get: async (k: string) => host.kv[k], set: async (k: string, v: unknown) => { host.kv[k] = v; }, delete: async (k: string) => { delete host.kv[k]; },
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(host.kv[k]) !== JSON.stringify(was)) return false; if (next == null) delete host.kv[k]; else host.kv[k] = JSON.parse(JSON.stringify(next)); return true; } }, context: { workspace: "ws-auto" }, view: { params: {} }, handle: () => () => {},
  ui: { setTitle: () => {}, toast: (t: string) => { host.toasts.push(t); } },
  on: (event: string, cb: (data: unknown) => void) => { const set = listeners.get(event) ?? new Set(); listeners.set(event, set); set.add(cb); return () => { set.delete(cb); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

let root: HTMLDivElement;
const name = (p: string) => p.split("/").pop() ?? "";
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const click = async (selector: string) => { const el = root.querySelector<HTMLElement>(selector); expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const editor = () => EditorView.findFromDOM(root.querySelector(".cm-editor") as HTMLElement) as EditorView;
const type = (text: string) => act(async () => { const v = editor(); v.dispatch({ changes: { from: v.state.doc.length, insert: text } }); });
async function open(file: string) {
  await click(`.trow[title="${file}"]`);
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
}
const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label);
const press = async (label: string) => { const b = button(label); expect(b, label).toBeTruthy(); await act(async () => { b?.click(); }); await flush(); };
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush(); };
const GONE = "notes.txt was moved or deleted. Your text is still here, but it is not saved.";
/** Another program writes the file: new text and a newer time on disk, with no word to the Editor. */
const outside = (file: string, text: string) => { host.disk[file] = text; host.mtime[file] = (host.mtime[file] ?? 1) + 1; };

beforeEach(async () => {
  localStorage.clear(); listeners.clear(); vi.clearAllMocks();
  host.settings = {}; host.toasts = []; host.kv = {};
  host.disk = { "notes.txt": "one\n", "other.txt": "two\n" }; host.mtime = {};
  mocks.list.mockImplementation(async () => Object.keys(host.disk).map((n) => ({ name: n, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => (!(name(p) in host.disk) ? { exists: false } : { exists: true, kind: "file", size: host.disk[name(p)]?.length ?? 0, mtime: host.mtime[name(p)] ?? 1 }));
  mocks.read.mockImplementation(async (p: string) => { const text = host.disk[name(p)]; if (text === undefined) throw Object.assign(new Error("file not found"), { code: "not_found" }); return text; });
  mocks.write.mockImplementation(async (p: string, text: string) => { outside(name(p), text); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); }); await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("says the file is gone when it is saved, and puts it back with the edits", async () => {
  await open("notes.txt"); await type("mine");
  delete host.disk["notes.txt"];
  await press("Save");
  expect(root.textContent).toContain(GONE);
  expect(root.textContent).not.toContain("Could not save");
  expect(button("Save a copy")).toBeTruthy();
  expect(host.disk["notes.txt"]).toBeUndefined();
  await press("Put the file back");
  expect(host.disk["notes.txt"]).toBe("one\nmine");
  expect(mocks.write.mock.calls[0]?.[2]).toEqual({ createDirs: true }); // its folder may be gone too
  expect(root.textContent).not.toContain("was moved or deleted");
  expect(root.querySelector(".sb.unsaved")).toBeNull();
});

it("says it on coming back to the Editor, but leaves a file with no edits alone", async () => {
  await open("notes.txt");
  delete host.disk["notes.txt"];
  await back();
  expect(root.textContent).not.toContain("was moved or deleted");
  await type("mine"); await back();
  expect(root.textContent).toContain(GONE);
});

it("compares with a file that came back with other words, and never writes over it", async () => {
  await open("notes.txt"); await type("mine");
  delete host.disk["notes.txt"];
  await press("Save");
  outside("notes.txt", "theirs\n");
  await press("Put the file back");
  expect(host.disk["notes.txt"]).toBe("theirs\n");
  expect(root.textContent).toContain("notes.txt changed on disk while you have unsaved edits.");
  expect(editor().state.doc.toString()).toBe("one\nmine");
});

it("says it when the disk version is asked for and there is none", async () => {
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "theirs\n"); await back();
  expect(root.textContent).toContain("changed on disk while you have unsaved edits");
  delete host.disk["notes.txt"];
  await press("Compare versions");
  expect(root.textContent).toContain(GONE);
  await press("Put the file back");
  expect(host.disk["notes.txt"]).toBe("one\nmine");
});

it("offers the same for a draft kept from last time whose file is gone", async () => {
  await open("notes.txt"); await type("mine");
  await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
  act(() => render(null, root)); await flush();
  delete host.disk["notes.txt"];
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.textContent).toContain(GONE), { timeout: 5000 });
  expect(root.textContent).not.toContain("could not be opened as text");
  expect([...root.querySelectorAll("button")].filter((b) => b.textContent === "Save a copy")).toHaveLength(1); // the toolbar says Save, which puts it back
  await press("Save");
  expect(host.disk["notes.txt"]).toBe("one\nmine");
  expect(root.textContent).not.toContain("Recovered your draft");
});

it("does not call a deleted file saved, and Save on it says that it is gone and puts it back", async () => {
  await open("notes.txt");
  expect(root.querySelector(".sb.saved")).toBeTruthy();
  delete host.disk["notes.txt"]; await back();
  expect(root.querySelector(".sb.saved")).toBeNull();
  expect(root.querySelector(".status")?.textContent).toContain("Not in the folder any more");
  expect(root.textContent).not.toContain(GONE);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); }); await flush();
  expect(root.textContent).toContain(GONE);
  await press("Put the file back");
  expect(host.disk["notes.txt"]).toBe("one\n");
  expect(root.querySelector(".sb.saved")).toBeTruthy();
  // Gone again, and back with other words: with no edits here those are simply read in.
  delete host.disk["notes.txt"]; await back();
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); }); await flush();
  outside("notes.txt", "theirs\n"); await back();
  expect(root.textContent).not.toContain(GONE); expect(root.textContent).not.toContain("changed on disk");
  expect(editor().state.doc.toString()).toBe("theirs\n");
});
