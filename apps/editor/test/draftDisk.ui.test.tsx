// @vitest-environment happy-dom
// Unsaved edits of a file whose version on disk can't be read any more: how its lines ended is kept, and Compare versions says why it can't.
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
  get settings() { return host.settings; }, fs: mocks, cap: vi.fn(async (_c: string, op: string, a: { path?: string; content?: string }) => { if (op === "create" && a.path) host.disk[a.path.split("/").pop() ?? ""] = a.content ?? ""; return {}; }),
  kv: { list: async (prefix: string) => Object.keys(host.kv).filter((k) => k.startsWith(prefix)), getPrefix: async (prefix: string) => Object.entries(host.kv).filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })), get: async (k: string) => host.kv[k], set: async (k: string, v: unknown) => { host.kv[k] = v; }, delete: async (k: string) => { delete host.kv[k]; },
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

/** Mini closes and starts again. */
const again = async () => {
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  act(() => render(null, root)); await flush();
  return () => act(async () => { render(<App />, root); });
};

it("puts a file deleted while Mini was closed back with the line ends it had", async () => {
  host.disk["notes.txt"] = "one\r\ntwo\r\n";
  await open("notes.txt"); await type("mine");
  const start = await again();
  delete host.disk["notes.txt"];
  await start();
  await vi.waitFor(() => expect(button("Put the file back")).toBeTruthy(), { timeout: 5000 });
  await press("Put the file back");
  expect(host.disk["notes.txt"]).toBe("one\r\ntwo\r\nmine");
});

it("keeps plain line ends plain in a file put back", async () => {
  await open("notes.txt"); await type("mine");
  const start = await again();
  delete host.disk["notes.txt"];
  await start();
  await vi.waitFor(() => expect(button("Put the file back")).toBeTruthy(), { timeout: 5000 });
  await press("Put the file back");
  expect(host.disk["notes.txt"]).toBe("one\nmine");
});

/** Another app saved something else under the name: Mini won't give it as text (mini-caps fs.rs). */
const refuse = (message: string) => {
  outside("notes.txt", "x");
  mocks.read.mockImplementation(async (p: string) => { if (name(p) === "notes.txt") throw Object.assign(new Error(message), { code: "invalid_input" }); return host.disk[name(p)]; });
};
const NOT_TEXT = "The disk version of notes.txt can’t be read as text any more: another app may have saved something else under its name. Your draft is still open. To keep it, choose Save a copy.";

it.each([
  ["no longer text", "file is not valid UTF-8 text; read it with encoding \"base64\"", NOT_TEXT],
  ["too large", "file is larger than 10 MB", "The disk version of notes.txt is now too large to read here. Your draft is still open. To keep it, choose Save a copy."],
])("says in plain words that the disk version is %s, for Compare versions and for loading it", async (_what, words, said) => {
  await open("notes.txt"); await type("mine");
  refuse(words);
  await back();
  expect(root.textContent).toContain("notes.txt changed on disk while you have unsaved edits.");
  await press("Compare versions");
  expect(root.textContent).toContain(said);
  expect(root.textContent).not.toContain(words);
  await press("Discard draft and load disk version");
  expect(root.textContent).toContain(said);
  expect(root.textContent).not.toContain(words);
  expect(editor().state.doc.toString()).toBe("one\nmine");
});

it("does not put a file with zero bytes beside the draft or over it", async () => {
  await open("notes.txt"); await type("mine");
  outside("notes.txt", "PK\0\0\0"); await back();
  await press("Compare versions");
  expect(root.textContent).toContain(NOT_TEXT);
  expect(document.querySelector(".ed-cmp")).toBeNull();
  await press("Discard draft and load disk version");
  expect(editor().state.doc.toString()).toBe("one\nmine");
});

it("does not take a saved draft of a file with Windows line ends for unsaved edits", async () => {
  host.disk["notes.txt"] = "one\r\ntwo\r\n";
  await open("notes.txt"); await type("mine");
  await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
  const key = "mini.editor.fileDraft.v2:notes.txt", draft = host.kv[key];
  expect(draft).toBeTruthy();
  await press("Save");
  expect(host.disk["notes.txt"]).toBe("one\r\ntwo\r\nmine");
  // Mini went away before the word that the draft is done with reached it.
  let start = await again();
  host.kv[key] = draft;
  await start();
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy(), { timeout: 5000 });
  await flush();
  expect(host.kv[key]).toBeUndefined();
  // Else the old text would stand in the way of the next version of the file.
  start = await again();
  outside("notes.txt", "theirs\r\n");
  await start();
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy(), { timeout: 5000 });
  expect(editor().state.doc.toString()).toBe("theirs\n");
  expect(root.textContent).not.toContain("changed on disk");
});

it("saves the copy of a text in an older form with the line ends that text has, also after a restart", async () => {
  const bytes = "caf\xe9,1\r\ntea,2\r\n", read = mocks.read.getMockImplementation();
  mocks.read.mockImplementation(async (p: string, o?: { encoding?: string; length?: number }) => {
    if (name(p) !== "notes.txt") return read?.(p);
    if (o?.encoding !== "base64") throw Object.assign(new Error('file is not valid UTF-8 text; read it with encoding "base64"'), { code: "invalid_input" });
    return o.length ? { data: btoa(bytes.slice(0, o.length)) } : btoa(bytes);
  });
  await click('.trow[title="notes.txt"]');
  await press("Open a copy");
  await vi.waitFor(() => expect(editor().state.doc.toString()).toBe("caf\u00e9,1\ntea,2\n"));
  await type("milk,3");
  const start = await again();
  await start();
  await vi.waitFor(() => expect(root.querySelector('.tab[data-tab^="draft:"] button')).toBeTruthy(), { timeout: 5000 });
  await click('.tab[data-tab^="draft:"] button');
  await vi.waitFor(() => expect(editor().state.doc.toString()).toBe("caf\u00e9,1\ntea,2\nmilk,3"));
  await press("Save");
  const make = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => /^(Save|Create)/.test(b.textContent ?? ""));
  expect(make).toBeTruthy();
  await act(async () => { make?.click(); }); await flush();
  expect(host.disk["notes copy.txt"]).toBe("caf\u00e9,1\r\ntea,2\r\nmilk,3");
});

it("brings unsaved text back also when many files have texts from long ago", async () => {
  await open("notes.txt"); await type("mine");
  const start = await again();
  const [key, kept] = Object.entries(host.kv).find(([, v]) => JSON.stringify(v)?.includes("mine")) as [string, { at: number }];
  const old: Record<string, unknown> = {};
  for (let i = 0; i < 25; i++) { host.disk[`old${i}.txt`] = "one\n"; old[key.replace("notes.txt", `old${i}.txt`)] = { ...kept, at: Date.now() - 60 * 86_400_000 }; }
  host.kv = { ...old, [key]: kept }; // and no list of tabs
  localStorage.clear();
  await start();
  await vi.waitFor(() => expect(root.querySelector(".cm-content")?.textContent).toContain("mine"), { timeout: 5000 });
});
