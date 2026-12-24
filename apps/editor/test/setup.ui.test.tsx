// @vitest-environment happy-dom
// How projects are set up, side by side (Labs, src/desk/useSetup.ts, SetupGrid.tsx) through the whole Editor, over a fake host whose workspace
// has a folder a project: when it is offered, what is listed and read for it, the cells, their details, the comparison one opens, and copies
// that never replace a file.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { parseProjectDesk, setProjectDesk } from "@mini/kit";
import { App } from "../src/App";
import { loadEditorCore } from "../src/editorCoreLazy";
import { WORKSPACE } from "../src/paths";

const h = vi.hoisted(() => ({
  disk: new Map<string, { text: string; mtime: number }>(), kv: new Map<string, unknown>(), lists: [] as string[], stats: [] as string[], reads: [] as string[], wrote: [] as string[], toast: vi.fn(), failed: vi.fn(), sizes: new Map<string, number>(), shut: new Set<string>(),
  heard: new Map<string, Set<(v: unknown) => unknown>>(), settings: {} as Record<string, unknown>, race: null as null | (() => void), ctx: { workspace: "w" },
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => {
  const rel = (p: string) => p.replace(/^\$\{workspace\}\/?/, ""), err = (code: string) => Object.assign(new Error(code), { code });
  const file = (p: string) => { const f = h.disk.get(rel(p)); if (!f) throw err("not_found"); return f; };
  const folder = (p: string) => [...h.disk.keys()].some((k) => k.startsWith(`${rel(p)}/`));
  const on = (name: string, fn: (v: unknown) => unknown) => { const set = h.heard.get(name) ?? new Set(); h.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; };
  return { mini: {
    get settings() { return h.settings; }, get context() { return h.ctx; }, view: {},
    fs: {
      list: async (p: string) => {
        h.lists.push(rel(p)); if (rel(p) && !folder(p)) throw err(h.shut.has(rel(p)) ? "forbidden" : "not_found"); if (h.shut.has(rel(p))) throw err("forbidden");
        const dir = rel(p), at = dir ? `${dir}/` : "", seen = new Map<string, { name: string; kind: string; size: number; mtime: number }>();
        for (const [path, f] of h.disk) if (path.startsWith(at)) { const [name = "", more] = path.slice(at.length).split("/"); seen.set(name, { name, kind: more === undefined ? "file" : "dir", size: h.sizes.get(path) ?? f.text.length, mtime: f.mtime }); }
        return [...seen.values()];
      },
      // As the real host answers: a missing file is an answer, not an error.
      stat: async (p: string) => { h.stats.push(rel(p)); const f = h.disk.get(rel(p)); return f ? { exists: true, kind: "file", size: h.sizes.get(rel(p)) ?? f.text.length, mtime: f.mtime } : folder(p) ? { exists: true, kind: "dir", size: 0, mtime: 1 } : { exists: false }; },
      read: async (p: string) => { h.reads.push(rel(p)); return file(p).text; },
      write: async (p: string, text: string) => { h.wrote.push(rel(p)); h.disk.set(rel(p), { text, mtime: (h.disk.get(rel(p))?.mtime ?? 0) + 1 }); }, watch: () => () => {},
    },
    cap: async (cap: string, op: string, a: { path: string; content: string; createDirs?: boolean }) => {
      if (cap !== "host.fs" || op !== "create") throw err("invalid_input");
      h.race?.();
      if (h.disk.has(rel(a.path))) throw err("conflict");
      if (!a.createDirs) throw err("not_found");
      h.wrote.push(`create ${rel(a.path)}`); h.disk.set(rel(a.path), { text: a.content, mtime: 1 });
    },
    kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); }, list: async () => [] },
    sidebar: { set: async () => {}, on: () => () => {} }, handle: () => () => {}, intents: { send: async () => ({ ok: true }) }, ui: { setTitle: () => {}, toast: h.toast, toastError: h.failed }, on,
  } };
});
// happy-dom reports a selection change in the middle of a CodeMirror update; browsers do it afterwards (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 30_000 });

let root: HTMLDivElement, asked: (string | null)[];
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const all = (sel: string, from: ParentNode = root) => [...from.querySelectorAll<HTMLElement>(sel)];
const one = (sel: string) => { const el = root.querySelector<HTMLElement>(sel); if (!el) throw new Error(`no ${sel}`); return el; };
const click = async (el: HTMLElement) => { await act(async () => { el.focus(); el.click(); }); await flush(); };
const PROJECTS = [
  { id: "shop", name: "Shop", color: "#0a84ff", folder: `${WORKSPACE}/shop`, ids: ["notes.md"] }, { id: "trip", name: "Trip", color: "#34c759", folder: "trip", ids: [] as string[] },
  { id: "bare", name: "Bare", color: "#ff9f0a", ids: [] as string[] },
];
const go = async (here: string | null, projects: unknown[] = PROJECTS) => { await act(async () => { setProjectDesk(parseProjectDesk({ workspace: "w", projects, here })); }); await flush(); };
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...h.heard.get(name) ?? []]) fn(v); }); await flush(); };
const open = (path: string, more: object = {}) => say("command", { name: "view.params", args: { params: { path, ...more } } });
const start = async (path: string, here: string | null | "off" = null, projects?: unknown[]) => { root = document.body.appendChild(document.createElement("div")); await act(async () => { render(<App />, root); }); await flush(); if (here !== "off") await go(here, projects); await open(path); };
const view = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const type = async (t: string) => { await act(async () => { view().dispatch({ changes: { from: 0, insert: t }, userEvent: "input.type" }); }); await flush(); };
const more = () => click(one('button[aria-label="More"]'));
const menuRows = () => all('[role="menuitem"]', document).map((b) => b.textContent ?? "");
const menuRow = async (label: string) => { const find = () => all('[role="menuitem"]', document).find((x) => x.textContent === label); if (!find()) { const rest = all('[role="menuitem"]', document).find((x) => x.textContent === "More…"); if (rest) await click(rest); } const b = find(); if (!b) throw new Error(`no row ${label}: ${menuRows().join(", ")}`); await click(b); };
const ROW = "Compare how projects are set up";
const show = async () => { await more(); await menuRow(ROW); };
/** Each row of the grid: the file, then what every cell says. */
const table = () => Object.fromEntries(all(".setup-t tbody tr:not(.setup-more)").map((r) => [r.querySelector("th")?.textContent, all("td", r).map((c) => [...c.querySelectorAll(".setup-w, .setup-c, .setup-copy")].map((x) => x.textContent).join(" | ") || (c.textContent ?? ""))]));
const heads = () => all(".setup-t thead button").map((b) => `${b.textContent}${b.getAttribute("aria-pressed") === "true" ? " *" : ""}`);
const dialog = () => root.querySelector<HTMLElement>(".mini-dialog");
const button = (label: string) => { const b = all(".mini-dialog button").find((x) => x.textContent === label || x.getAttribute("aria-label") === label); if (!b) throw new Error(`no button ${label}: ${all(".mini-dialog button").map((x) => x.getAttribute("aria-label") ?? x.textContent).join(", ")}`); return b; };
const said = () => root.querySelector('.setup [role="status"]')?.textContent;
const put = (path: string, t: string) => { h.disk.set(path, { text: t, mtime: (h.disk.get(path)?.mtime ?? 0) + 1 }); };
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush(); };
const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
const TS = '{\n  // how it is built\n  "compilerOptions": { "strict": true, "target": "ES2022", },\n}\n';

beforeAll(async () => { await loadEditorCore(); });
beforeEach(() => {
  h.disk = new Map(Object.entries({
    "shop/package.json": '{ "name": "shop", "scripts": { "test": "vitest", "lint": "biome" } }', "trip/package.json": '{ "name": "trip", "scripts": { "test": "jest" } }',
    "shop/tsconfig.json": TS, "trip/tsconfig.json": '{"compilerOptions":{"target":"ES2022","strict":true}}',
    "shop/.editorconfig": "root = true\nindent_size = 2\n", "trip/.editorconfig": "root = true\nindent_size = 4\ncharset = utf-8\n",
    "shop/.nvmrc": "22\n", "trip/.nvmrc": "22\n", "shop/biome.json": "{}\n", "shop/.github/workflows/ci.yml": "on: push\n", "trip/Makefile": "all:\n",
    "shop/.env": "KEY=1\n", "shop/.npmrc": "token=1\n", "trip/.env": "KEY=2\n", "shop/src/a.ts": "a\n", "notes.md": "x\n",
  }).map(([p, t]) => [p, { text: t, mtime: 1 }]));
  h.kv.clear(); h.heard.clear(); h.sizes.clear(); h.shut.clear(); h.lists = []; h.stats = []; h.reads = []; h.wrote = []; h.settings = {}; h.race = null; h.ctx = { workspace: "w" }; h.toast.mockClear(); h.failed.mockClear(); localStorage.clear();
  asked = [];
  vi.spyOn(window, "parent", "get").mockReturnValue({ postMessage: (m: { type?: string; project?: string | null }) => { if (m.type === "project.go") asked.push(m.project ?? null); } } as unknown as Window);
});
afterEach(() => { act(() => render(null, root)); root.remove(); setProjectDesk(null); vi.restoreAllMocks(); });

it("shows every setup file with a word a project, held against the one the person is in, and never one with passwords", async () => {
  await start("trip/Makefile", "trip"); h.lists = []; h.reads = [];
  await show();
  expect([heads(), dialog()?.textContent?.includes("Compared with Trip.")]).toEqual([["Trip *", "Shop"], true]);
  expect(table()).toEqual({
    "package.json": ["Has it", "Differs | 3 settings"], "tsconfig.json": ["Has it", "Same, written differently"], ".editorconfig": ["Has it", "Differs | +2 −1"], "biome.json": ["Missing | Copy here", "Only here"],
    Makefile: ["Only here", "Missing | Copy to Shop"], ".nvmrc": ["Has it", "Same"], ".github/workflows/ci.yml": ["Missing | Copy here", "Only here"],
  });
  // The folders are listed, not walked, and only what two of them have is read.
  expect([[...new Set(h.lists)].sort(), [...new Set(h.reads)].sort()]).toEqual([["shop", "shop/.github/workflows", "trip"], ["package.json", "tsconfig.json", ".editorconfig", ".nvmrc"].flatMap((f) => [`shop/${f}`, `trip/${f}`]).sort()]);
  expect([one(".setup-t").getAttribute("role"), all(".setup-t thead th[scope=col]").length, all(".setup-t tbody th[scope=row]").length]).toEqual(["grid", 3, 7]);
});

it("says what differs in a row, by key, and compares with another project on a press on its name", async () => {
  await start("trip/Makefile", "trip"); await show();
  expect(root.querySelector(".setup-details")).toBeNull();
  await click(button("package.json"));
  const details = () => [one(".setup-details h3").textContent, ...all(".setup-details li").map((l) => l.textContent)];
  expect([button("package.json").getAttribute("aria-expanded"), details()]).toEqual(["true", ["Trip · Shop", "scripts.test: jest · vitest", "Only in Shop: scripts.lint: biome", "name: trip · shop"]]);
  h.reads = [];
  await click(button("Shop"));
  // The file in Trip is still the one a press opens, so its values stay in front.
  expect([heads(), table()["biome.json"], table().Makefile, details()[0], h.reads]).toEqual([["Trip", "Shop *"], ["Missing | Copy here", "Only here"], ["Only here", "Missing | Copy to Shop"], "Trip · Shop", []]);
  expect(table()["package.json"]).toEqual(["Differs | 3 settings", "Has it"]);
});

it("the arrow keys go between the cells", async () => {
  await start("trip/Makefile", "trip"); await show();
  expect(document.activeElement?.textContent).toBe("package.json");
  await key("ArrowRight"); await key("ArrowRight");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Differs 3 settings. Compare the one in this project with the one in Shop: package.json".replace("this project", "Trip"));
  await key("ArrowDown"); await key("ArrowDown"); await key("ArrowDown");
  expect([(document.activeElement as HTMLElement).dataset.cell, all('.setup-t tbody [tabindex="0"]').length]).toEqual(["3:1", 1]);
});

it("opens a file that differs in the project the person is in, compared with the other one", async () => {
  await start("trip/Makefile", "trip"); await show();
  await click(button("Differs +2 −1. Compare the one in Trip with the one in Shop: .editorconfig"));
  expect([dialog(), one('.tab[data-on="true"]').dataset.tab, one(".twin-sides").textContent, one(".diff-bar .num").textContent, asked, h.wrote]).toEqual([null, "trip/.editorconfig", "− Shop, only read+ Trip, edited here", "+2 −1", [], []]);
  // Back in the panel, what was chosen there stays.
  await show(); await click(button("Shop")); await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
  expect(dialog()).toBeNull();
  await show();
  expect(heads()).toEqual(["Trip", "Shop *"]);
});

it("copies one file that is missing, and the cells follow", async () => {
  await start("trip/Makefile", "trip"); await show();
  await click(button("Copy here from Shop: biome.json"));
  expect([h.wrote, h.disk.get("trip/biome.json")?.text, table()["biome.json"], said()]).toEqual([["create trip/biome.json"], "{}\n", ["Has it", "Same"], "Copied biome.json to Trip."]);
  expect((document.activeElement as HTMLElement).dataset.cell).toBe("3:0");
  // Later it differs: the comparison knows of the copy.
  put("trip/biome.json", "[]\n"); await back();
  await click(button("Differs 1 setting. Compare the one in Trip with the one in Shop: biome.json"));
  expect(one(".twin-sides").textContent).toContain("Trip, edited here");
});

it("copies all that the project lacks after listing it, without the ones left out and without package.json", async () => {
  h.disk.delete("trip/package.json"); h.disk.delete("trip/.nvmrc");
  await start("trip/Makefile", "trip"); await show();
  await click(button("Copy the 3 files Trip lacks…"));
  const boxes = () => all(".setup-list label").map((l) => `${l.textContent}${l.querySelector("input")?.checked ? " *" : ""}`);
  expect([boxes(), one(".setup-from").textContent, one(".setup-list").textContent?.includes("package.json is not in this list"), h.wrote]).toEqual([["biome.json *", ".nvmrc *", ".github/workflows/ci.yml *"], "From Shop", true, []]);
  await click(all(".setup-list input")[1] as HTMLElement);
  await click(button("Copy 2 files"));
  expect([h.wrote, h.disk.has("trip/.nvmrc"), h.disk.has("trip/package.json"), said()]).toEqual([["create trip/biome.json", "create trip/.github/workflows/ci.yml"], false, false, "Copied 2 files to Trip."]);
  expect([table()["biome.json"], table()[".nvmrc"], button("Copy the file Trip lacks…").textContent]).toEqual([["Has it", "Same"], ["Missing | Copy here", "Only here"], "Copy the file Trip lacks…"]);
  // package.json is the project's own, and can still go over alone.
  await click(button("Copy here from Shop: package.json"));
  expect(h.disk.get("trip/package.json")?.text).toBe(h.disk.get("shop/package.json")?.text);
});

it("never replaces a file that came to be there, on disk or in a tab", async () => {
  await start("trip/Makefile", "trip"); await show();
  h.race = () => { h.race = null; put("trip/biome.json", "theirs\n"); };
  await click(button("Copy here from Shop: biome.json"));
  expect([h.disk.get("trip/biome.json")?.text, h.wrote, said(), table()["biome.json"]?.[1]]).toEqual(["theirs\n", [], "biome.json was already there and stayed as it was.", "Differs | +1 −1"]);
});

it("counts unsaved text, there and here, and copies it as it is on screen", async () => {
  await start("trip/.nvmrc", "trip"); await type("20\n");
  await show();
  expect(table()[".nvmrc"]).toEqual(["Has it", "Differs | +1 −0"]);
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
  await open("trip/Makefile"); await type("# mine\n"); await show();
  await click(button("Copy to Shop from Trip: Makefile"));
  expect([h.disk.get("shop/Makefile")?.text, h.disk.get("trip/Makefile")?.text]).toEqual(["# mine\nall:\n", "all:\n"]);
});

it("follows what changes in the folders, and reads again only that", async () => {
  await start("trip/Makefile", "trip"); await show(); h.reads = [];
  put("shop/.nvmrc", "20\n"); h.disk.delete("shop/biome.json"); await back();
  // (Coming back also reads the .editorconfig of the file in front, for its indentation.)
  expect([table()[".nvmrc"], table()["biome.json"], h.reads.filter((p) => p !== "trip/.editorconfig")]).toEqual([["Has it", "Differs | +1 −1"], undefined, ["shop/.nvmrc"]]);
});

it("says when a file is too large or no text, and when a folder can't be read", async () => {
  h.sizes.set("shop/.nvmrc", 900_000); put("trip/.editorconfig", "a\0b"); h.shut.add("bare");
  await start("trip/Makefile", "trip", [...PROJECTS.slice(0, 2), { ...PROJECTS[2], folder: "bare" }]); h.reads = []; await show();
  expect([table()[".nvmrc"], table()[".editorconfig"], h.reads.includes("shop/.nvmrc")]).toEqual([["Has it", "Not compared", "Not read"], ["Has it", "Not compared", "Not read"], false]);
});

it("outside projects the first is compared with; more than four wait in a menu; names are left out while someone looks", async () => {
  const many = ["one", "two", "three", "four"].map((n) => { put(`${n}/.nvmrc`, `${n}\n`); return { id: n, name: n.toUpperCase(), color: "#34c759", folder: n, ids: [] }; });
  await start("notes.md", null, [PROJECTS[0], ...many]); await show();
  expect([heads(), table()["tsconfig.json"]]).toEqual([["Shop *", "ONE", "TWO", "THREE"], ["Only here", "Missing | Copy to ONE", "Missing | Copy to TWO", "Missing | Copy to THREE"]]);
  await click(button("1 more project")); await menuRow("FOUR");
  expect(heads()).toEqual(["Shop *", "ONE", "TWO", "FOUR"]);
  await go(null, [PROJECTS[0], ...many].map((p) => ({ ...p, name: "" })));
  expect(heads()[0]).toBe("Another project *");
});

it("the empty screen of a project without any setup offers it, one with some does not", async () => {
  h.disk.set("bare/readme.md", { text: "x", mtime: 1 });
  const three = [...PROJECTS.slice(0, 2), { ...PROJECTS[2], folder: "bare" }], offer = () => all(".welcome button").find((b) => b.textContent === "Set up like another project…");
  root = document.body.appendChild(document.createElement("div")); await act(async () => { render(<App />, root); }); await flush();
  expect([offer(), h.lists.filter(Boolean)]).toEqual([undefined, []]);
  await go("trip", three); expect(offer()).toBeUndefined();
  await go("bare", three);
  await click(offer() as HTMLElement);
  expect([heads(), button("Copy the 5 files Bare lacks…").textContent]).toEqual([["Bare *", "Shop", "Trip"], "Copy the 5 files Bare lacks…"]);
  await click(button("Copy the 5 files Bare lacks…"));
  // Trip has some as well: the choice stands above the list.
  expect(all('.setup-list [role="radio"]').map((b) => `${b.textContent}${b.getAttribute("aria-checked") === "true" ? " *" : ""}`)).toEqual(["Shop *", "Trip"]);
  await click(button("Trip")); await click(button("Copy 4 files"));
  expect(h.wrote).toEqual(["tsconfig.json", ".editorconfig", "Makefile", ".nvmrc"].map((f) => `create bare/${f}`));
  await key("Escape");
  expect([dialog(), offer()]).toEqual([null, undefined]);
});

it("without the desk's word, or with one project that has a folder, nothing is offered or listed", async () => {
  await start("notes.md", "off"); await more();
  await act(async () => { all('[role="menuitem"]', document).find((x) => x.textContent === "More…")?.click(); }); await flush();
  expect([menuRows().filter((r) => /project/i.test(r)), h.lists.filter(Boolean)]).toEqual([[], []]);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
  await go("shop", [PROJECTS[0], PROJECTS[2]]); await more();
  expect([menuRows().includes(ROW), h.lists.filter(Boolean)]).toEqual([false, ["shop"]]); // read by the file list alone
  // The panel goes with the word.
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
  await go("shop"); await show(); expect(dialog()).not.toBeNull();
  await act(async () => { setProjectDesk(null); }); await flush();
  expect(dialog()).toBeNull();
});
