// @vitest-environment happy-dom
// The same file in another project (Labs, src/desk/useTwins.ts) through the whole Editor, over a fake host whose workspace has a folder a
// project: when it is offered, what is asked for that, the comparison, a part brought over and undone, and a copy that never replaces a file.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { parseProjectDesk, setProjectDesk } from "@mini/kit";
import { App } from "../src/App";
import { loadEditorCore } from "../src/editorCoreLazy";
import { WORKSPACE } from "../src/paths";

const h = vi.hoisted(() => ({
  disk: new Map<string, { text: string; mtime: number }>(), kv: new Map<string, unknown>(), stats: [] as string[], reads: [] as string[], wrote: [] as string[], toast: vi.fn(), failed: vi.fn(), sizes: new Map<string, number>(),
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
        const dir = rel(p), at = dir ? `${dir}/` : "", seen = new Map<string, { name: string; kind: string; size: number; mtime: number }>();
        for (const [path, f] of h.disk) if (path.startsWith(at)) { const [name = "", more] = path.slice(at.length).split("/"); seen.set(name, { name, kind: more === undefined ? "file" : "dir", size: f.text.length, mtime: 1 }); }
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
const text = () => view().state.doc.toString();
const type = async (t: string) => { await act(async () => { view().dispatch({ changes: { from: 0, insert: t }, userEvent: "input.type" }); }); await flush(); };
const place = () => root.querySelector<HTMLElement>(".status .ed-twin");
const menuRows = () => all('[role="menuitem"]', document).map((b) => b.textContent ?? "");
const menuRow = async (label: string) => { const b = all('[role="menuitem"]', document).find((x) => x.textContent === label); if (!b) throw new Error(`no row ${label}: ${menuRows().join(", ")}`); await click(b); };
const more = () => click(one('button[aria-label="More"]'));
const choices = () => all('.diff-bar [role="radio"]').map((b) => `${b.textContent}${b.getAttribute("aria-checked") === "true" ? " *" : ""}`);
const lines = () => all(".twin .dr:not(.ctx):not(.gap)").map((r) => (r.classList.contains("twin-part") ? r.querySelector("button")?.getAttribute("aria-label") : `${r.querySelector(".sg")?.getAttribute("aria-label")}: ${r.querySelector(".tx")?.textContent}`));
const button = (label: string) => { const b = all(".ed-pane button").find((x) => x.textContent === label || x.getAttribute("aria-label") === label); if (!b) throw new Error(`no button ${label}`); return b; };
const has = (label: string) => all(".ed-pane button").some((x) => x.textContent === label);
const put = (path: string, t: string) => { h.disk.set(path, { text: t, mtime: (h.disk.get(path)?.mtime ?? 0) + 1 }); };
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush(); };
const dirty = () => !!root.querySelector('.tab [aria-label="Unsaved changes"]');

beforeAll(async () => { await loadEditorCore(); });
beforeEach(() => {
  h.disk = new Map(Object.entries({
    "shop/conf.json": "{\n  one\n  two\n  three\n  four\n  five\n  six\n}\n", "trip/conf.json": "{\n  ONE\n  two\n  three\n  four\n  five\n  six\n  seven\n}\n",
    "shop/same.txt": "alike\n", "trip/same.txt": "alike\n", "shop/src/only.ts": "here\n", "shop/.env": "KEY=1\n", "notes.md": "by hand\n", "trip/notes.md": "x\n",
  }).map(([p, t]) => [p, { text: t, mtime: 1 }]));
  h.kv.clear(); h.heard.clear(); h.sizes.clear(); h.stats = []; h.reads = []; h.wrote = []; h.settings = {}; h.race = null; h.ctx = { workspace: "w" }; h.toast.mockClear(); h.failed.mockClear(); localStorage.clear();
  asked = [];
  vi.spyOn(window, "parent", "get").mockReturnValue({ postMessage: (m: { type?: string; project?: string | null }) => { if (m.type === "project.go") asked.push(m.project ?? null); } } as unknown as Window);
});
afterEach(() => { act(() => render(null, root)); root.remove(); setProjectDesk(null); vi.restoreAllMocks(); });

it("says quietly that another project has the file, without reading it, and compares on a press", async () => {
  await start("shop/conf.json");
  expect([place()?.textContent, h.stats.filter((p) => p.startsWith("trip/")), h.reads]).toEqual(["Also in Trip", ["trip/conf.json"], ["shop/conf.json"]]);
  await click(place() as HTMLElement);
  expect([choices(), h.reads]).toEqual([["Unsaved changes", "Last checkpoint", "Trip *"], ["shop/conf.json", "trip/conf.json"]]);
  expect(one(".twin-sides").textContent).toBe("− Trip, only read+ Shop, edited here");
  expect(lines()).toEqual(["Bring over line 2 from Trip", "In Trip:   ONE", "Here:   one", "Bring over line 8 from Trip", "In Trip:   seven"]);
  expect(one(".diff-bar .num").textContent).toBe("+1 −2");
});

it("offers nothing for a file that is nowhere else, by hand in a project, too large, or a folder there", async () => {
  h.disk.set("shop/big.txt", { text: "a", mtime: 1 }); h.disk.set("trip/big.txt", { text: "b", mtime: 1 }); h.sizes.set("trip/big.txt", 3_000_000);
  h.disk.set("shop/thing", { text: "a", mtime: 1 }); h.disk.set("trip/thing/in.txt", { text: "b", mtime: 1 });
  await start("shop/src/only.ts");
  for (const path of ["shop/src/only.ts", "notes.md", "shop/big.txt", "shop/thing"]) {
    await open(path); await more();
    expect([path, place(), menuRows().filter((r) => /Compare with|Copy to/.test(r))]).toEqual([path, null, path === "shop/src/only.ts" ? ["Copy to Trip"] : []]);
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
  }
});

it("without the desk's word nothing is asked and nothing shows", async () => {
  await start("shop/conf.json", "off");
  await open("shop/same.txt"); await more();
  expect([place(), menuRows().filter((r) => /Compare|Copy to|project/.test(r)), h.stats.filter((p) => p.startsWith("trip/"))]).toEqual([null, [], []]);
  await click(all('.phead [role="tab"]').find((b) => b.textContent === "Changes") as HTMLElement);
  expect([choices(), root.querySelector(".twin-sides"), one(".status").textContent?.includes("Diff · read-only")]).toEqual([["Unsaved changes *", "Last checkpoint"], null, true]);
});

it("brings one part over as an edit, goes on to the next one, and takes it back", async () => {
  await start("shop/conf.json"); await more(); await menuRow("Compare with Trip");
  const was = text();
  await click(button("Bring over line 2 from Trip"));
  expect([text(), dirty(), document.activeElement?.getAttribute("aria-label")]).toEqual([was.replace("one", "ONE"), true, "Bring over line 8 from Trip"]);
  expect([one('.twin [role="status"]').textContent, h.wrote]).toEqual(["Brought over line 2.", []]);
  await click(button("Bring over line 8 from Trip"));
  expect([text(), one(".twin").textContent, document.activeElement?.getAttribute("aria-label"), has("Bring all over")]).toEqual([h.disk.get("trip/conf.json")?.text, "Brought over line 8.Same as in Trip", "Same as in Trip", false]);
  await click(button("Undo"));
  expect([text(), lines()[0], document.activeElement?.getAttribute("aria-label")]).toEqual([was.replace("one", "ONE"), "Bring over line 8 from Trip", "Bring over line 8 from Trip"]);
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true })); }); await flush();
  expect([text(), has("Undo"), dirty()]).toEqual([was, false, false]);
});

it("brings everything over in one step, keeps Windows line breaks, and writes nothing but this file on Save", async () => {
  put("shop/conf.json", "{\r\n  one\r\n  two\r\n}\r\n");
  await start("shop/conf.json"); await click(place() as HTMLElement); await click(button("Bring all over"));
  expect(text()).toBe(h.disk.get("trip/conf.json")?.text);
  await click(all(".phead button").find((b) => b.textContent === "Save") as HTMLElement);
  expect([h.wrote, h.disk.get("shop/conf.json")?.text]).toEqual([["shop/conf.json"], h.disk.get("trip/conf.json")?.text.replace(/\n/g, "\r\n")]);
});

it("follows the other file on disk, and says so when it is gone or can't be shown", async () => {
  await start("shop/conf.json"); await click(place() as HTMLElement);
  put("trip/conf.json", h.disk.get("shop/conf.json")?.text ?? ""); await back();
  expect(one(".twin").textContent).toBe("Same as in Trip");
  put("trip/conf.json", "a\0b"); await back();
  expect(one(".twin").textContent).toContain("conf.json in Trip can't be shown as text");
  h.disk.delete("trip/conf.json"); await back();
  expect(one(".twin").textContent).toContain("conf.json is not in Trip anymore");
  put("trip/conf.json", "{\n"); await click(button("Try again"));
  expect(lines().length).toBeGreaterThan(0);
});

it("counts the other file's unsaved text, also when it was put aside with its project", async () => {
  await start("trip/conf.json", "trip"); await type("not saved\n");
  await go("shop"); await open("shop/conf.json"); await click(place() as HTMLElement);
  expect([lines()[1], one(".twin-sides").textContent, h.reads.filter((p) => p === "trip/conf.json").length]).toEqual(["In Trip: not saved", "− Trip, with your unsaved edits there+ Shop, edited here", 1]);
  // Saved there: what is on disk again.
  await go("trip"); await click(all(".phead button").find((b) => b.textContent === "Save") as HTMLElement); await go("shop");
  expect([lines()[1], one(".twin-sides").textContent]).toEqual(["In Trip: not saved", "− Trip, only read+ Shop, edited here"]);
});

it("says when both are the same, and opens the other in its project", async () => {
  await start("shop/same.txt", "shop"); await click(place() as HTMLElement);
  expect([one(".twin").textContent, has("Bring all over")]).toEqual(["Same as in Trip", false]);
  await click(button("Open it in Trip"));
  expect(asked).toEqual(["trip"]);
  await go("trip");
  expect([root.querySelector<HTMLElement>('.tab[data-on="true"]')?.dataset.tab, root.querySelector(".ed-pane"), text()]).toEqual(["trip/same.txt", null, "alike\n"]);
});

it("with several, each is a choice, two beside the others and the rest in a menu", async () => {
  const many = ["one", "two", "three", "four"].map((n) => { put(`${n}/same.txt`, `${n}\n`); return { id: n, name: n.toUpperCase(), color: "#34c759", folder: n, ids: [] }; });
  await start("shop/same.txt", null, [PROJECTS[0], ...many]);
  expect(place()?.textContent).toBe("Also in 4 projects");
  await more(); await menuRow("Compare with the same file in…");
  expect(menuRows()).toEqual(["ONE", "TWO", "THREE", "FOUR"]);
  await menuRow("THREE");
  expect([choices(), lines()]).toEqual([["Unsaved changes", "Last checkpoint", "ONE", "THREE *"], ["Bring over line 1 from THREE", "In THREE: three", "Here: alike"]]);
  await click(button("2 more projects")); await menuRow("FOUR");
  expect([choices().pop(), lines()[1]]).toEqual(["FOUR *", "In FOUR: four"]);
  // While someone may be looking the names are left out.
  await go(null, [PROJECTS[0], ...many].map((p) => ({ ...p, name: "" })));
  expect([choices().pop(), one(".twin-sides").textContent]).toEqual(["Another project *", "− Another project, only read+ This project, edited here"]);
});

it("copies a file that is only here to another project, as it is on screen, and never over one that is there", async () => {
  await start("shop/src/only.ts", "shop"); await type("new "); await more(); await menuRow("Copy to Trip");
  expect([h.disk.get("trip/src/only.ts")?.text, h.wrote, h.toast.mock.lastCall, dirty(), place()?.textContent]).toEqual(["new here\n", ["create trip/src/only.ts"], ["Copied to Trip", "Open"], true, "Also in Trip"]);
  await say("command", { name: "toast.action", args: { action: "Open" } });
  expect(asked).toEqual(["trip"]);
  // One that came to be there after the Editor looked.
  put("shop/late.ts", "mine\n"); await open("shop/late.ts"); await more();
  h.race = () => { h.race = null; put("trip/late.ts", "theirs\n"); };
  await menuRow("Copy to Trip");
  expect([h.disk.get("trip/late.ts")?.text, h.toast.mock.lastCall?.[0], place()?.textContent]).toEqual(["theirs\n", "late.ts is already in Trip, so nothing was copied", "Also in Trip"]);
});

it("does not offer to copy a file that may hold passwords, but compares it as it shows it", async () => {
  await start("shop/.env"); await more();
  expect(menuRows().filter((r) => /Copy to/.test(r))).toEqual([]);
  put("trip/.env", "KEY=2\n"); await open("shop/same.txt"); await open("shop/.env");
  expect(place()?.textContent).toBe("Also in Trip");
});
