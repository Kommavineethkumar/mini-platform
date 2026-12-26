// @vitest-environment happy-dom
// Finding a file, a text or a name across projects (Labs, src/desk/useFinding.ts) through the whole Editor, over a fake host whose
// workspace has a folder a project: whose a file is, the project's first, a file opened in its own project, and where a search looks.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { formatShortcut, isApplePlatform, parseProjectDesk, setProjectDesk } from "@mini/kit";
import { App } from "../src/App";
import { loadEditorCore } from "../src/editorCoreLazy";
import { WORKSPACE } from "../src/paths";
import { sessionKey } from "../src/session";

const h = vi.hoisted(() => ({
  disk: new Map<string, string>(), kv: new Map<string, unknown>(), gates: new Map<string, Promise<void>>(), said: vi.fn(), wrote: [] as string[], listed: [] as string[],
  heard: new Map<string, Set<(v: unknown) => unknown>>(), settings: {} as Record<string, unknown>, files: null as null | ((input: { query: string; path?: string }) => unknown),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => {
  const rel = (p: string) => p.replace(/^\$\{workspace\}\/?/, ""), gone = () => Object.assign(new Error("not found"), { code: "not_found" });
  const text = (p: string) => { const t = h.disk.get(rel(p)); if (t === undefined) throw gone(); return t; };
  const on = (name: string, fn: (v: unknown) => unknown) => { const set = h.heard.get(name) ?? new Set(); h.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; };
  return { mini: {
    get settings() { return h.settings; }, context: { workspace: "w" }, view: {},
    fs: {
      list: async (p: string) => {
        const dir = rel(p), at = dir ? `${dir}/` : "", seen = new Map<string, { name: string; kind: string; size: number; mtime: number }>();
        h.listed.push(dir);
        for (const [path, t] of h.disk) if (path.startsWith(at)) { const [name = "", more] = path.slice(at.length).split("/"); seen.set(name, { name, kind: more === undefined ? "file" : "dir", size: t.length, mtime: 1 }); }
        return [...seen.values()];
      },
      stat: async (p: string) => ({ exists: true, kind: "file", size: text(p).length, mtime: 1 }), read: async (p: string) => { await h.gates.get(rel(p)); return text(p); },
      write: async (p: string, t: string) => { h.wrote.push(rel(p)); h.disk.set(rel(p), t); }, watch: () => () => {},
    },
    kv: { get: async (k: string) => { await h.gates.get(k); return structuredClone(h.kv.get(k)); }, set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); }, list: async () => [] },
    invoke: async (_id: string, input: { query: string; path?: string }) => { h.said(input); return h.files ? { status: "ok", output: h.files(input) } : { status: "error" }; },
    sidebar: { set: async () => {}, on: () => () => {} }, handle: () => () => {}, intents: { send: async () => ({ ok: true }) }, ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} }, on,
  } };
});
// happy-dom reports a selection change in the middle of a CodeMirror update; browsers do it afterwards (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 30_000 });

let root: HTMLDivElement, asked: (string | null)[];
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const mount = async () => { root = document.body.appendChild(document.createElement("div")); await act(async () => { render(<App />, root); }); await flush(); };
const all = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const one = (sel: string) => { const el = root.querySelector<HTMLElement>(sel); if (!el) throw new Error(`no ${sel}`); return el; };
const names = () => all(".tab:not([data-exit])").map((t) => t.dataset.tab);
const front = () => root.querySelector<HTMLElement>('.tab[data-on="true"]')?.dataset.tab ?? null;
const PROJECTS = [
  { id: "shop", name: "Shop", color: "#0a84ff", folder: `${WORKSPACE}/shop`, ids: [] as string[] }, { id: "trip", name: "Trip", color: "#34c759", folder: "trip", ids: [] as string[] },
  { id: "bare", name: "Bare", color: "#ff9f0a", ids: ["notes.md"] },
];
const go = async (here: string | null, projects: unknown[] = PROJECTS) => { await act(async () => { setProjectDesk(parseProjectDesk({ workspace: "w", projects, here })); }); await flush(); };
const mod = isApplePlatform() ? { metaKey: true } : { ctrlKey: true };
const press = async (key: string, to: EventTarget = window, o: KeyboardEventInit = {}) => { await act(async () => { to.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const field = (label: string) => one(`input[aria-label="${label}"]`) as HTMLInputElement;
const type = async (el: HTMLInputElement, t: string) => { await act(async () => { el.value = t; el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const quick = async (q = "") => { await press("p", window, mod); await vi.waitFor(() => expect(root.querySelector(".qo .res")).toBeTruthy()); if (q) await type(field("Go to file"), q); };
const rows = () => all(".qo .res").map((r) => r.title);
const find = async (q: string) => { await press("f", window, { ...mod, shiftKey: true }); await vi.waitFor(() => expect(root.querySelector(".fif")).toBeTruthy()); await type(field("Find in files"), q); };
const found = () => all('.fif [role="listbox"] > [role="group"]').map((g) => g.getAttribute("aria-label"));
const button = (label: string) => { const b = all(".qo button").find((x) => x.textContent === label); if (!b) throw new Error(`no button ${label}`); return b; };
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await flush(); };
const where = () => all('.find-where [role="radio"]').map((b) => `${b.textContent}${b.getAttribute("aria-checked") === "true" ? " *" : ""}`);
const status = () => one(".fif-status").textContent;
const gate = (key: string) => { let free = () => {}; h.gates.set(key, new Promise<void>((r) => { free = r; })); return async () => { h.gates.delete(key); await act(async () => { free(); }); await flush(); }; };

beforeAll(async () => { await loadEditorCore(); });
beforeEach(() => {
  h.disk = new Map([["package.json", "{}\n"], ["notes.md", "a stall\n"], ["shop/package.json", "{}\n"], ["shop/cart.ts", "one stall\ntwo stall\n"], ["trip/package.json", "{}\n"], ["trip/map.ts", "export function route() {}\n// stall\n"]]);
  h.kv.clear(); h.gates.clear(); h.heard.clear(); h.said.mockClear(); h.wrote = []; h.listed = []; h.settings = {}; h.files = null; localStorage.clear();
  asked = [];
  // The shell: the person's pick goes to it as a message.
  vi.spyOn(window, "parent", "get").mockReturnValue({ postMessage: (m: { type?: string; project?: string | null }) => { if (m.type === "project.go") asked.push(m.project ?? null); } } as unknown as Window);
});
afterEach(() => { act(() => render(null, root)); root.remove(); setProjectDesk(null); vi.restoreAllMocks(); });

it("a file in a project's folder says so on its tab and among the recent files, without being added by hand", async () => {
  await mount(); await go(null);
  await click(await vi.waitFor(() => one('.trow[title="shop"]'))); await click(one('.trow[title="shop/cart.ts"]')); await click(one('.trow[title="notes.md"]'));
  expect(all(".tab").map((t) => [t.title, !!t.querySelector(".mini-project-tile")])).toEqual([["shop/cart.ts · In Shop", true], ["notes.md · In Bare", true]]);
  await go("trip");
  // Nothing of Trip was opened yet: what is in its folder comes first (desk/treeHome.ts).
  expect(all(".welcome-rf").map((b) => b.title)).toEqual(["trip/map.ts", "trip/package.json", "notes.md · In Bare", "shop/cart.ts · In Shop"]);
  await go("shop"); await press("p", window, mod); await type(field("Go to file"), "cart"); await press("Enter", field("Go to file"));
  expect([names(), one(".tab").title, one(".tab").querySelector(".mini-project-tile")]).toEqual([["shop/cart.ts"], "shop/cart.ts", null]);
});

it("Quick open tells two files with one name apart by project, and lists the project's first", async () => {
  await mount(); await go("trip"); await quick();
  expect(rows().slice(0, 3)).toEqual(["trip/map.ts", "trip/package.json", "notes.md · In Bare"]);
  await type(field("Go to file"), "package.json");
  expect(rows()).toEqual(["trip/package.json", "package.json", "shop/package.json · In Shop"]);
  const [own, , other] = all(".qo .res");
  expect([own?.querySelector(".mini-project-tile"), other?.textContent, other?.querySelector(".desk-of-n")?.textContent]).toEqual([null, "package.jsonshop, in ShopShop", "Shop"]);
  // Outside projects every project's file says so.
  await go(null);
  expect(rows()).toEqual(["package.json", "shop/package.json · In Shop", "trip/package.json · In Trip"]);
});

it("opens a file in its own project: Mini goes there, and the file is in front there and nowhere else", async () => {
  h.kv.set(sessionKey("w", "shop"), { paths: ["shop/package.json"], active: "shop/package.json" });
  await mount(); await go(null); await quick("map"); await press("Enter", field("Go to file"));
  await quick("cart:2");
  expect([one('.qo [aria-selected="true"]').getAttribute("aria-keyshortcuts"), one(".desk-of-go").textContent]).toEqual([`${isApplePlatform() ? "Meta" : "Control"}+Alt+Enter`, `Open in Shop ${formatShortcut("Mod+Alt+Enter")}`]);
  await press("Enter", field("Go to file"), { ...mod, altKey: true });
  expect([asked, root.querySelector(".qo"), names()]).toEqual([["shop"], null, ["trip/map.ts"]]);
  // The shell's word, while what the project remembers is still coming back.
  const free = gate("shop/package.json");
  await go("shop"); await free();
  expect([names().sort(), front(), one(".status").textContent?.includes("2")]).toEqual([["shop/cart.ts", "shop/package.json"], "shop/cart.ts", true]);
  await go(null);
  expect([names(), front()]).toEqual([["trip/map.ts"], "trip/map.ts"]);
});

it("the control on the row does the same, for a file that is open where the person is too", async () => {
  await mount(); await go(null); await quick("cart"); await press("Enter", field("Go to file"));
  await quick("cart"); await click(one(".desk-of-go"));
  expect(asked).toEqual(["shop"]);
  await go("shop");
  expect([names(), front()]).toEqual([["shop/cart.ts"], "shop/cart.ts"]);
});

it("forgets the file when the word does not come in time, or another project shows first", async () => {
  await mount(); await go(null);
  const there = async () => { await quick("cart"); await press("Enter", field("Go to file"), { ...mod, altKey: true }); };
  await there(); await go("trip"); await go("shop");
  expect(names()).toEqual([]);
  await go(null); await there();
  const later = Date.now() + 6_000, clock = vi.spyOn(Date, "now").mockReturnValue(later);
  await go("shop");
  clock.mockRestore();
  expect(names()).toEqual([]);
});

it("Find in files starts on the project, walks its folder alone, and keeps the choice for each project", async () => {
  await mount(); await go("shop"); h.listed = [];
  await find("stall");
  await vi.waitFor(() => expect(found()).toEqual(["shop/cart.ts"]));
  expect([where(), new Set(h.listed), h.said.mock.calls.at(-1)?.[0], field("Find in files").placeholder]).toEqual([["Shop *", "Everywhere"], new Set(["shop"]), { query: "stall", path: "shop", maxDepth: 8, byteBudget: 5_000_000 }, "Find text in Shop"]);
  expect(root.querySelector(".fif .mini-project-tile")).toBeNull();
  await click(button("Everywhere"));
  expect(document.activeElement).toBe(field("Find in files"));
  await vi.waitFor(() => expect(found()).toEqual(["notes.md, in Bare", "shop/cart.ts", "trip/map.ts, in Trip"]));
  expect([h.said.mock.calls.at(-1)?.[0], all(".fif-file.head .desk-of-n").map((n) => n.textContent)]).toEqual([{ query: "stall", maxDepth: 8, byteBudget: 5_000_000 }, ["Bare", "Trip"]]);
  expect(one(".fif-hit").getAttribute("aria-label")).toBe("notes.md, in Bare line 1: a stall");
  await press("Escape", field("Find in files")); await find("stall");
  expect(where()).toEqual(["Shop", "Everywhere *"]);
  await press("Escape", field("Find in files")); await go("trip"); await find("stall");
  await vi.waitFor(() => expect(found()).toEqual(["trip/map.ts"]));
  expect(where()).toEqual(["Trip *", "Everywhere"]);
  // Out of the project with the panel open: no choice, and the whole folder again.
  await go(null);
  await vi.waitFor(() => expect(found()).toHaveLength(3));
  expect(where()).toEqual([]);
  await go("bare"); // a project without a folder has nothing to choose
  expect(where()).toEqual([]);
});

it("Replace works on what the project's search lists, an open file of another project left alone", async () => {
  h.settings = { labsReplaceFiles: true };
  await mount(); await go("trip"); await quick("map"); await press("Enter", field("Go to file"));
  await go("shop"); await find("stall");
  await vi.waitFor(() => expect(found()).toEqual(["shop/cart.ts"]));
  await click(button("Replace")); await type(field("Replace with"), "booth");
  await vi.waitFor(() => expect(one(".rep-main").textContent).toBe("Replace 2 in 1 file"));
  // Everywhere lists more, back lists less: the button follows the list.
  await click(button("Everywhere"));
  await vi.waitFor(() => expect(one(".rep-main").textContent).toBe("Replace 4 in 3 files"));
  expect(all(".rep-list > .rep-group > [role='group']").map((g) => g.getAttribute("aria-label"))).toEqual(["notes.md, in Bare", "shop/cart.ts", "trip/map.ts, in Trip"]);
  await act(async () => { button("Shop").click(); });
  expect((one(".rep-main") as HTMLButtonElement).disabled).toBe(true); // nothing to replace until the project was searched
  await vi.waitFor(() => expect(one(".rep-main").textContent).toBe("Replace 2 in 1 file"));
  await flush(); // what the new list resets is done with the frame after it
  await click(one(".rep-main"));
  await vi.waitFor(() => expect(root.querySelector(".rep-end")).toBeTruthy());
  expect([h.wrote, h.disk.get("trip/map.ts"), h.disk.get("notes.md"), h.disk.get("shop/cart.ts")]).toEqual([["shop/cart.ts"], "export function route() {}\n// stall\n", "a stall\n", "one booth\ntwo booth\n"]);
});

it("with nothing in the project, says so and offers to look everywhere, with how much is there", async () => {
  h.files = ({ query, path = "" }) => ({ results: [...h.disk].filter(([p, t]) => p.startsWith(path) && t.includes(query)).map(([p]) => ({ path: p, kind: "file" })), truncated: false });
  await mount(); await go("shop"); await find("route");
  await vi.waitFor(() => expect(status()).toBe("No results for “route” in Shop."));
  await vi.waitFor(() => expect(one(".find-else").textContent).toBe("Look everywhere1 matching line in 1 file"));
  await click(button("Look everywhere"));
  await vi.waitFor(() => expect(found()).toEqual(["trip/map.ts, in Trip"]));
  expect([where(), root.querySelector(".find-else"), document.activeElement === field("Find in files")]).toEqual([["Shop", "Everywhere *"], null, true]);
});

it("does not read the whole workspace to count what is elsewhere when Files is not there", async () => {
  await mount(); await go("shop"); h.listed = []; await find("route");
  await vi.waitFor(() => expect(status()).toBe("No results for “route” in Shop."));
  await flush(50);
  expect([new Set(h.listed), one(".find-else").textContent]).toEqual([new Set(["shop"]), "Look everywhere"]);
});

it("says no name while someone else may be looking", async () => {
  await mount(); await go("shop", PROJECTS.map((p) => ({ ...p, name: "" }))); await find("route");
  await vi.waitFor(() => expect(status()).toBe("No results for “route” in this project."));
  expect(where()).toEqual(["This project *", "Everywhere"]);
  await press("Escape", field("Find in files")); await quick("map");
  expect([one(".qo .res").title, one(".qo .res").textContent]).toEqual(["trip/map.ts · In a project", expect.stringMatching(/^map\.tstrip, in another projectOpen in its project /)]);
});

it("a name is looked for in the project too, with the same choice", async () => {
  h.settings = { labsNames: true };
  await mount(); await go("shop"); await press("t", window, { ...mod, code: "KeyT" });
  await vi.waitFor(() => expect(root.querySelector(".name-find")).toBeTruthy());
  await type(field("Find a name in the project"), "@route");
  await vi.waitFor(() => expect(one(".name-find").textContent).toContain("No name matches “route” in Shop."));
  expect([where(), one(".find-else span").textContent]).toEqual([["Shop *", "Everywhere"], "1 elsewhere"]);
  await click(button("Look everywhere"));
  await vi.waitFor(() => expect(one(".name-find .res").title).toBe("trip/map.ts"));
  expect([one(".name-find .res").textContent?.includes(", in Trip"), where()]).toEqual([true, ["Shop", "Everywhere *"]]);
});

it("without the word there is nothing of it, anywhere", async () => {
  await mount(); await quick("package.json");
  expect(rows()).toEqual(["package.json", "shop/package.json", "trip/package.json"]);
  expect(one(".qo .res").getAttribute("aria-keyshortcuts")).toBeNull();
  await press("Escape", field("Go to file")); await find("stall");
  await vi.waitFor(() => expect(found()).toEqual(["notes.md", "shop/cart.ts", "trip/map.ts"]));
  expect(h.said.mock.calls.at(-1)?.[0]).toEqual({ query: "stall", maxDepth: 8, byteBudget: 5_000_000 });
  await type(field("Find in files"), "nowhere to be found");
  await vi.waitFor(() => expect(status()).toBe("No results for “nowhere to be found”."));
  expect(root.querySelector(".find-where, .find-else, .desk-of, .mini-project-tile")).toBeNull();
});
