// @vitest-environment happy-dom
// Keep a second file in view (Labs, `labsTwoFiles`) through the app: off, on, flipped while open, swapped, and when things go wrong.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { toHostPath, WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({
  stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn(), kvGet: vi.fn(), write: vi.fn(), watched: new Map<string, (c: unknown[]) => void>(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kept: new Map<string, unknown>(), context: { workspace: "ws-one" },
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: { stat: mocks.stat, read: mocks.read, list: mocks.list, write: mocks.write, watch: async (p: string, fn: (c: unknown[]) => void) => { mocks.watched.set(p, fn); return () => { mocks.watched.delete(p); }; } },
  context: mocks.context, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast }, intents: { send: async () => ({}) },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => { mocks.kvGet(k); return mocks.kept.get(k); }, set: async (k: string, v: unknown) => { mocks.kept.set(k, v); }, delete: async () => {}, list: async () => [] },
} }));

const KEY = "mini.editor.twofiles.v1", ON = { labsTwoFiles: true };
interface F { text: string; mtime: number; size?: number; dir?: boolean }
let files: Record<string, F>, root: HTMLDivElement, width = 1000;
const rel = (p: string) => p.replace(`${WORKSPACE}/`, "").replace(WORKSPACE, "");
const watched: { el: Element; fn: ResizeObserverCallback }[] = [];
class Watch { constructor(private fn: ResizeObserverCallback) {} observe(el: Element) { watched.push({ el, fn: this.fn }); } unobserve() {} disconnect() { for (let i = watched.length - 1; i >= 0; i--) if (watched[i]?.fn === this.fn) watched.splice(i, 1); } }
const resize = async (w: number) => { width = w; await act(async () => { for (const x of [...watched]) if (x.el.classList.contains("body")) x.fn([{ contentRect: { width: w } } as ResizeObserverEntry], {} as ResizeObserver); }); };
const say = (name: string, v: unknown) => act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); });
const flip = async (s: Record<string, unknown>) => { mocks.settings = s; await say("settings", s); };
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const row = (name: string) => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 120); }); });
const blur = async () => { await new Promise((r) => { requestAnimationFrame(r); }); root.querySelector<HTMLElement>(".cm-host .cm-content")?.blur(); };
const open = async (name: string) => {
  const slow = { timeout: 5000 }; // the first open loads the whole editor
  await vi.waitFor(() => expect(row(name)).not.toBeNull(), slow);
  await act(async () => { row(name)?.click(); });
  await vi.waitFor(() => expect(front()).toBe(name), slow);
  await blur();
};
const front = () => root.querySelector('.tabs [data-on="true"]')?.getAttribute("title");
const viewIn = (q: string) => { const el = root.querySelector<HTMLElement>(`${q} .cm-editor`); return el && EditorView.findFromDOM(el); };
const editor = () => { const v = viewIn(".cm-host"); if (!v) throw new Error("no editor"); return v; };
const side = () => root.querySelector<HTMLElement>(".two-page");
const sideText = () => viewIn(".two-page")?.state.doc.toString();
const more = async (label: string | RegExp) => {
  await act(async () => { root.querySelector<HTMLElement>('[aria-label="More"]')?.click(); });
  const items = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')];
  const it = items.find((b) => (typeof label === "string" ? b.textContent?.includes(label) : label.test(b.textContent ?? "")));
  if (it) await act(async () => { it.click(); });
  else await act(async () => { root.querySelector<HTMLElement>('[aria-label="More"]')?.click(); });
  return !!it;
};
const press = async (name: string, how: MouseEventInit) => { await vi.waitFor(() => expect(row(name)).not.toBeNull()); await act(async () => { row(name)?.dispatchEvent(new MouseEvent("click", { bubbles: true, ...how })); }); };

beforeEach(() => {
  width = 1000; watched.length = 0; mocks.heard.clear(); mocks.kept.clear(); mocks.watched.clear(); mocks.kvGet.mockClear(); mocks.toast.mockClear(); mocks.write.mockReset(); mocks.context.workspace = "ws-one";
  files = { "plan.md": { text: "# Plan\n\nThe van leaves at nine.\n", mtime: 1 }, "rota.csv": { text: "name,day\nPriya,Friday\n", mtime: 1 }, "notes.txt": { text: "Bring the keys.\n", mtime: 1 } };
  vi.stubGlobal("ResizeObserver", Watch);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  mocks.list.mockImplementation(async () => Object.entries(files).map(([name, f]) => ({ name, kind: f.dir ? "dir" : "file", size: f.text.length })));
  mocks.stat.mockImplementation(async (p: string) => { const f = files[rel(p)]; if (!f) throw Object.assign(new Error("no such file"), { code: "not_found" }); return { kind: f.dir ? "dir" : "file", size: f.size ?? f.text.length, mtime: f.mtime }; });
  mocks.read.mockImplementation(async (p: string) => { const f = files[rel(p)]; if (!f) throw Object.assign(new Error("no such file"), { code: "not_found" }); return f.text; });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("off: no way to keep a file, and nothing read", async () => {
  mocks.settings = {}; mocks.kept.set(KEY, { part: 0.5, files: [["ws-one", "rota.csv"]] });
  await mount(); await open("plan.md");
  expect(side()).toBeNull();
  expect(await more("beside")).toBe(false);
  expect(mocks.kvGet.mock.calls.flat()).not.toContain(KEY);
  const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  await act(async () => { root.querySelector(".tabs .tab")?.dispatchEvent(menu); });
  const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')];
  expect(items.map((b) => b.querySelector(".t")?.textContent)).toEqual(["Rename", "Move to folder", "Show in Files", "Open a terminal here", "Copy path", "Close"]);
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await press("notes.txt", { ctrlKey: true });
  await vi.waitFor(() => expect(front()).toBe("notes.txt"));
});

it("a file kept from More stays while another is edited, takes no edits, and is remembered", async () => {
  mocks.settings = ON;
  await mount(); await open("rota.csv");
  expect(await more("Keep this file beside")).toBe(true);
  await vi.waitFor(() => expect(sideText()).toBe("name,day\nPriya,Friday\n"));
  expect(side()?.textContent).toContain("Same file");
  await open("plan.md");
  expect(sideText()).toBe("name,day\nPriya,Friday\n");
  const v = viewIn(".two-page");
  expect(v?.state.readOnly).toBe(true);
  expect(v?.contentDOM.getAttribute("contenteditable")).toBe("false");
  expect(v?.contentDOM.tabIndex).toBe(0);
  expect(mocks.kept.get(KEY)).toEqual({ part: 0.5, files: [["ws-one", "rota.csv"]] });
  await act(async () => { side()?.querySelector<HTMLElement>('[aria-label="Close rota.csv beside"]')?.click(); });
  expect(side()).toBeNull();
  expect(mocks.kept.get(KEY)).toEqual({ part: 0.5, files: [] });
});

it("shows unsaved edits of a kept tab as they are made, and says unsaved", async () => {
  mocks.settings = ON;
  await mount(); await open("rota.csv"); await more("Keep this file beside");
  await vi.waitFor(() => expect(sideText()).toBeTruthy());
  await blur();
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "id," } }); });
  await vi.waitFor(() => expect(sideText()).toBe("id,name,day\nPriya,Friday\n"));
  await open("plan.md");
  expect(side()?.querySelector(".two-unsaved")).not.toBeNull();
  expect(sideText()).toBe("id,name,day\nPriya,Friday\n");
});

it("Ctrl and a press on a file keeps it without a tab, and it follows the disk", async () => {
  mocks.settings = ON;
  await mount(); await open("plan.md");
  await press("notes.txt", { ctrlKey: true });
  await vi.waitFor(() => expect(sideText()).toBe("Bring the keys.\n"));
  expect(root.querySelectorAll(".tabs .tab")).toHaveLength(1);
  files["notes.txt"] = { text: "Bring the keys and the float.\n", mtime: 2 };
  await act(async () => { mocks.watched.get(toHostPath(""))?.([{ kind: "modified" }]); });
  await vi.waitFor(() => expect(sideText()).toBe("Bring the keys and the float.\n"));
  delete files["notes.txt"];
  await act(async () => { mocks.watched.get(toHostPath(""))?.([{ kind: "removed" }]); });
  await vi.waitFor(() => expect(side()?.textContent).toContain("notes.txt is not in the folder anymore"));
  expect(sideText()).toBe("Bring the keys and the float.\n");
  expect(side()?.textContent).not.toContain("Swap");
});

it("Swap: the kept file is edited and the other takes its place; unsaved text is kept", async () => {
  mocks.settings = ON;
  await mount(); await open("plan.md");
  await press("rota.csv", { metaKey: true });
  await vi.waitFor(() => expect(sideText()).toBeTruthy());
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "X" } }); });
  const swap = async () => { await act(async () => { [...(side()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Swap")?.click(); }); await settle(); await blur(); };
  await swap();
  expect(front()).toBe("rota.csv");
  expect(editor().state.doc.toString()).toBe(files["rota.csv"]?.text);
  expect(sideText()).toBe(`X${files["plan.md"]?.text}`);
  expect(side()?.querySelector(".two-unsaved")).not.toBeNull();
  await swap();
  expect(front()).toBe("plan.md");
  expect(editor().state.doc.toString()).toBe(`X${files["plan.md"]?.text}`);
  expect(sideText()).toBe(files["rota.csv"]?.text);
  expect(mocks.write).not.toHaveBeenCalled();
});

it("a tab's menu keeps it beside; a binary and a too large file are said in words", async () => {
  mocks.settings = ON;
  files["logo.bin"] = { text: "a\0b", mtime: 1 }; files["log.txt"] = { text: "x", mtime: 1, size: 3_000_000 };
  await mount(); await open("rota.csv"); await open("plan.md");
  const tab = root.querySelector('.tab[data-flip-key="rota.csv"] .name');
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  await act(async () => { tab?.dispatchEvent(e); });
  expect(e.defaultPrevented).toBe(true);
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')].find((b) => b.textContent?.includes("Keep beside"))?.click(); });
  await vi.waitFor(() => expect(sideText()).toBe(files["rota.csv"]?.text));
  await press("logo.bin", { ctrlKey: true });
  await vi.waitFor(() => expect(side()?.textContent).toContain("can't be shown as text"));
  await press("log.txt", { ctrlKey: true });
  await vi.waitFor(() => expect(side()?.textContent).toContain("too large"));
});

it("hides when the column is narrow and comes back when it is wide", async () => {
  mocks.settings = ON; mocks.kept.set(KEY, { part: 0.4, files: [["ws-one", "rota.csv"]] });
  await mount(); await open("plan.md");
  await vi.waitFor(() => expect(sideText()).toBeTruthy());
  await resize(600);
  expect(side()).toBeNull();
  expect(root.querySelector(".body")?.className).toBe("body");
  await resize(1000);
  await vi.waitFor(() => expect(sideText()).toBeTruthy());
  await resize(600);
  await press("notes.txt", { ctrlKey: true });
  expect(mocks.toast.mock.calls.flat()).toContain("notes.txt shows beside when the Editor is wider");
  expect(await more("Close notes.txt beside")).toBe(true);
});

it("another workspace has its own kept file, or none", async () => {
  mocks.settings = ON; mocks.kept.set(KEY, { part: 0.5, files: [["ws-one", "rota.csv"]] });
  await mount(); await open("plan.md");
  await vi.waitFor(() => expect(sideText()).toBeTruthy());
  mocks.context.workspace = "ws-two";
  await say("context", { workspace: "ws-two" });
  expect(side()).toBeNull();
  mocks.context.workspace = "ws-one";
  await say("context", { workspace: "ws-one" });
  await vi.waitFor(() => expect(sideText()).toBe(files["rota.csv"]?.text));
});

it("the folder taken back: the text stays, said to be as last read, and nothing is read", async () => {
  mocks.settings = ON; mocks.kept.set(KEY, { part: 0.5, files: [["ws-one", "rota.csv"]] });
  await mount(); await open("plan.md");
  await vi.waitFor(() => expect(sideText()).toBeTruthy());
  mocks.stat.mockClear(); mocks.read.mockClear();
  await say("access", { lost: ["host.fs"], back: [] });
  await vi.waitFor(() => expect(side()?.textContent).toContain("Access to the folder was taken back"));
  expect(sideText()).toBe(files["rota.csv"]?.text);
  expect(mocks.read).not.toHaveBeenCalled();
});

it("Both and a kept file replace each other: never three columns", async () => {
  mocks.settings = { ...ON, labsBeside: true };
  await mount(); await open("plan.md");
  const pick = async (label: string) => { await act(async () => { [...root.querySelectorAll<HTMLElement>('[aria-label="View"] [role="tab"]')].find((b) => b.textContent === label)?.click(); }); };
  await pick("Both");
  expect(root.querySelectorAll(".beside-page")).toHaveLength(1);
  await press("rota.csv", { ctrlKey: true });
  await vi.waitFor(() => expect(side()).not.toBeNull());
  expect(root.querySelectorAll(".beside-page")).toHaveLength(1);
  await pick("Both");
  expect(side()).toBeNull();
  expect(root.querySelectorAll(".beside-page")).toHaveLength(1);
});

it("flipped while open: the text and the selection stay, both ways", async () => {
  mocks.settings = {};
  await mount(); await open("plan.md");
  const v = editor();
  await act(async () => { v.dispatch({ changes: { from: 0, insert: "x" }, selection: { anchor: 4, head: 6 } }); });
  await flip(ON);
  await press("rota.csv", { ctrlKey: true });
  await vi.waitFor(() => expect(sideText()).toBeTruthy());
  await flip({});
  expect(side()).toBeNull();
  expect(editor()).toBe(v);
  expect([v.state.selection.main.anchor, v.state.selection.main.head, v.state.doc.toString()]).toEqual([4, 6, `x${files["plan.md"]?.text}`]);
  await flip(ON);
  await vi.waitFor(() => expect(sideText()).toBe(files["rota.csv"]?.text));
});
