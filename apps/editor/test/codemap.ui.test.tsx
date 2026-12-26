// @vitest-environment happy-dom
// A map of your code (Labs, `labsCodeMap`) through the app: where it is offered, the sheet with the drawing, where it goes and who sees
// it, and exactly what Canvas is handed.
import { EditorView } from "@codemirror/view";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";

const f = vi.hoisted(() => ({ on: new Map<string, Set<(data: unknown) => void>>(), settings: {} as Record<string, unknown>, openView: vi.fn(), toastError: vi.fn(), kept: new Map<string, unknown>(), scope: null as unknown, apps: [] as unknown[], files: {} as Record<string, string> }));
const at = (p: string) => p.replace(/^\$\{workspace\}\/?/, "");
vi.mock("@mini/sdk", async (real) => ({ ...(await real<typeof import("@mini/sdk")>()), mini: {
  get settings() { return f.settings; }, context: { workspace: "ws-a" }, handle: () => () => {}, view: {}, request: async () => f.apps,
  get collab() { return { scope: () => f.scope, onScope: () => () => {}, room: async () => { throw new Error("offline"); } }; },
  kv: { get: async (k: string) => f.kept.get(k), set: async (k: string, v: unknown) => { f.kept.set(k, v); }, delete: async () => {}, list: async () => [] },
  fs: {
    list: async (p: string) => { const dir = at(p), out = new Map<string, string>(); for (const k of Object.keys(f.files)) if (!dir || k.startsWith(`${dir}/`)) { const [name = "", ...more] = (dir ? k.slice(dir.length + 1) : k).split("/"); out.set(name, more.length ? "dir" : "file"); } return [...out].map(([name, kind]) => ({ name, kind })); },
    read: async (p: string) => { const t = f.files[at(p)]; if (t === undefined) throw new Error("gone"); return t; }, write: async () => ({}), watch: async () => () => {},
    stat: async (p: string) => { const text = f.files[at(p)]; return text === undefined ? { exists: false } : { exists: true, kind: "file", size: text.length, mtime: 1 }; },
  },
  intents: { send: async () => ({ ok: true }) }, ui: { setTitle: () => {}, toast: () => {}, toastError: f.toastError, openView: f.openView },
  on: (event: string, cb: (data: unknown) => void) => { const set = f.on.get(event) ?? new Set(); f.on.set(event, set.add(cb)); return () => { set.delete(cb); }; },
} }));
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 30_000 });

let root: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const until = (fn: () => void) => vi.waitFor(async () => { await flush(); fn(); }, { timeout: 8_000 });
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const words = (sel: string) => document.querySelector(sel)?.textContent ?? "";
const start = async () => { await act(async () => { render(<App />, root); }); await flush(); await act(async () => { root.querySelector<HTMLElement>('.trow[title="shop.ts"]')?.click(); }); await until(() => expect(root.querySelector(".cm-content")?.textContent).toContain("price")); };
const row = async (name: string) => { if (!document.querySelector('[role="menuitem"]')) await press(root.querySelector('.phead [aria-label="More"]')); const all = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')], one = () => all().find((m) => m.textContent?.startsWith(name)); if (!one()) await press(all().find((m) => m.textContent?.startsWith("More"))).catch(() => {}); return one(); };
const goals = () => [...document.querySelectorAll<HTMLElement>(".cmap-goal")];
const sent = () => f.openView.mock.calls[0]?.[0] as { app: string; params: { fromEditor: Record<string, never> } };

beforeEach(() => {
  vi.clearAllMocks(); f.on.clear(); f.kept.clear(); f.settings = { labsCodeMap: true }; f.scope = { kind: "personal", label: { workspace: "Mine" } }; f.apps = [{ id: "dev.mini.canvas", enabled: true }];
  f.files = { "shop.ts": 'import { price } from "./lib/price";\nexport const shop = price;\n', "page.ts": 'import { shop } from "./shop";\n', "lib/price.ts": "export const price = 1;\n", "other.ts": "" };
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); localStorage.clear(); });

it("off, or without Canvas: not offered", async () => {
  f.settings = {};
  await start();
  expect(await row("Draw this on a canvas")).toBeUndefined();
  await act(async () => { render(null, root); });
  f.settings = { labsCodeMap: true }; f.apps = [];
  await start();
  expect(await row("Draw this on a canvas")).toBeUndefined();
});

it("shows the drawing first, and hands it to a new canvas of one's own", async () => {
  await start();
  await press(await row("Draw this on a canvas"));
  await until(() => expect(document.querySelectorAll(".cmap-card")).toHaveLength(3));
  expect(words(".cmap-said")).toBe("shop.ts, what it uses and what uses it3 files, 2 arrows.");
  expect(document.querySelector(".cmap-svg")?.getAttribute("aria-label")).toBe("shop.ts, what it uses and what uses it: 3 files, 2 arrows");
  expect(goals().map((g) => `${g.getAttribute("aria-checked")} ${g.textContent}`)).toEqual(["true A new canvas of your ownOn this device. Only you see it.", "false The canvas of this workspaceOn this device."]);
  expect(f.openView).not.toHaveBeenCalled();
  await press(document.querySelector(".cmap-draw"));
  const { app, params: { fromEditor: p } } = sent() as unknown as { app: string; params: { fromEditor: { own: { board: string; title: string }; map: { of: unknown; cards: { name: string }[] } } } };
  expect([app, p.own.title, p.map.of]).toEqual(["dev.mini.canvas", "Map of shop.ts", { kind: "file", path: "shop.ts" }]);
  expect(p.own.board).toMatch(/^canvas\.copy\.[0-9a-f-]{36}$/);
  expect(p.map.cards.map((c) => c.name)).toEqual(["price.ts", "page.ts", "shop.ts"]);
  expect(document.querySelector(".cmap")).toBeNull();
});

it("in a team it says who sees it before it goes there", async () => {
  f.scope = { kind: "workspace", label: { workspace: "Harbour" } };
  await start();
  await press(await row("Draw this on a canvas"));
  await until(() => expect(document.querySelector(".cmap-svg")).not.toBeNull());
  const team = goals().at(-1);
  expect([team?.getAttribute("aria-checked"), team?.textContent]).toEqual(["false", "The canvas of HarbourEveryone who can open it sees these names of files and folders."]);
  await press(team);
  await press(document.querySelector(".cmap-draw"));
  expect("own" in sent().params.fromEditor).toBe(false);
});

it("a file with nothing around it is said to have nothing to draw", async () => {
  await start();
  await act(async () => { root.querySelector('.trow[title="other.ts"]')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5 })); });
  await flush();
  await press([...document.querySelectorAll('[role="menuitem"]')].find((m) => m.textContent === "Draw this on a canvas"));
  await until(() => expect(words(".cmap-look")).toContain("other.ts uses no other file here, and none uses it."));
  expect((document.querySelector(".cmap-draw") as HTMLButtonElement).disabled).toBe(true);
});

it("puts the selected lines on a canvas, and the next ones on the same", async () => {
  await start();
  const put = async () => {
    await act(async () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); v?.dispatch({ selection: { anchor: v.state.doc.line(2).from + 2, head: v.state.doc.line(2).to } }); });
    await flush();
    await press(await row("Put on a canvas"));
    await until(() => expect(words(".cmap-lines")).toContain("shop.ts, line 2"));
  };
  await put();
  expect(words(".cmap-lines pre")).toBe("export const shop = price;");
  await until(() => expect(words(".cmap-lines b")).toBe("shop"));
  await press(document.querySelector(".cmap-draw"));
  const first = sent().params.fromEditor as unknown as { title: string; own: { board: string; title: string }; lines: { text: string; source: unknown } };
  expect([first.title, first.own.title, first.lines.text, first.lines.source]).toEqual(["shop", "Code from shop.ts", "export const shop = price;", { kind: "file", path: "shop.ts", line: 2, to: 2, title: "shop" }]);
  f.openView.mockClear();
  await put();
  expect(goals().map((g) => g.querySelector("b")?.textContent)).toEqual(["A new canvas of your own", "“Code from shop.ts”", "The canvas of this workspace"]);
  await press(document.querySelector(".cmap-draw"));
  expect((sent().params.fromEditor as unknown as { own: unknown }).own).toEqual(first.own);
});
