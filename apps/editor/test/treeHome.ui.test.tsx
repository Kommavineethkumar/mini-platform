// @vitest-environment happy-dom
// In a project the file list is the project's (Labs, src/desk/treeHome.ts), through the whole Editor over a fake host: what it starts from,
// each list as it was left, every file and back, a file outside, new files, a folder that is gone, the welcome screen, and the switch off.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { isApplePlatform, parseProjectDesk, parseProjectHere, setProjectDesk, setProjectHere } from "@mini/kit";
import { App } from "../src/App";
import { loadEditorCore } from "../src/editorCoreLazy";
import { WORKSPACE } from "../src/paths";

type Change = { path: string; kind: string };
const h = vi.hoisted(() => ({
  disk: new Map<string, string>(), kv: new Map<string, unknown>(), gates: new Map<string, Promise<void>>(), listed: [] as string[], created: [] as string[],
  heard: new Map<string, Set<(v: unknown) => unknown>>(), watched: new Map<string, (c: unknown[]) => void>(), ctx: { workspace: "w" },
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => {
  const rel = (p: string) => p.replace(/^\$\{workspace\}\/?/, ""), gone = (m: string) => Object.assign(new Error(m), { code: "not_found" });
  const text = (p: string) => { const t = h.disk.get(rel(p)); if (t === undefined) throw gone("file not found"); return t; };
  const on = (name: string, fn: (v: unknown) => unknown) => { const set = h.heard.get(name) ?? new Set(); h.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; };
  return { mini: {
    settings: {}, get context() { return h.ctx; }, view: {},
    cap: async (_c: string, op: string, input: { path: string; content: string }) => { if (op !== "create") throw new Error(op); h.created.push(rel(input.path)); h.disk.set(rel(input.path), input.content); return {}; },
    fs: {
      list: async (p: string) => {
        const dir = rel(p), at = dir ? `${dir}/` : "", seen = new Map<string, { name: string; kind: string; size: number; mtime: number }>();
        h.listed.push(dir);
        await h.gates.get(dir);
        for (const [path, t] of h.disk) if (path.startsWith(at)) { const [name = "", more] = path.slice(at.length).split("/"); seen.set(name, { name, kind: more === undefined ? "file" : "dir", size: t.length, mtime: 1 }); }
        if (dir && !seen.size) throw gone("folder not found"); // as the host says it
        return [...seen.values()];
      },
      stat: async (p: string) => ({ exists: true, kind: "file", size: text(p).length, mtime: 1 }), read: async (p: string) => text(p),
      write: async (p: string, t: string) => { h.disk.set(rel(p), t); }, watch: async (p: string, fn: (c: unknown[]) => void) => { h.watched.set(rel(p), fn); return () => { h.watched.delete(rel(p)); }; },
    },
    kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); }, list: async () => [] },
    call: async (id: string, { path, name }: { path: string; name: string }) => {
      if (id !== "files.rename.v1") throw new Error(id);
      const to = path.includes("/") ? `${path.slice(0, path.lastIndexOf("/"))}/${name}` : name;
      for (const [p, t] of [...h.disk]) if (p === path || p.startsWith(`${path}/`)) { h.disk.delete(p); h.disk.set(to + p.slice(path.length), t); }
      return { from: path, path: to };
    },
    invoke: async () => ({ status: "error" }), sidebar: { set: async () => {}, on: () => () => {} }, handle: () => () => {}, intents: { send: async () => ({ ok: true }) },
    ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} }, on,
  } };
});
// happy-dom reports a selection change in the middle of a CodeMirror update; browsers do it afterwards (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 30_000 });

let root: HTMLDivElement;
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const mount = async () => { root = document.body.appendChild(document.createElement("div")); await act(async () => { render(<App />, root); }); await flush(); };
const one = (sel: string) => { const el = root.querySelector<HTMLElement>(sel); if (!el) throw new Error(`no ${sel}`); return el; };
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await flush(); };
const row = (path: string) => one(`.trow[data-path="${path}"]`);
const rows = () => [...root.querySelectorAll<HTMLElement>(".trow")].map((r) => r.dataset.path);
const current = () => [...root.querySelectorAll<HTMLElement>('.trow[aria-current="true"]')].map((r) => r.dataset.path);
const head = () => [one(".tree-head .grow").textContent, root.querySelector(".tree-head .tree-other")?.textContent ?? null];
const other = () => click(one(".tree-head .tree-other"));
const front = () => root.querySelector<HTMLElement>('.tab[data-on="true"]')?.dataset.tab ?? null;
const scroll = (top: number) => act(() => { const t = one(".tree"); t.scrollTop = top; t.dispatchEvent(new Event("scroll")); });
const type = async (el: HTMLInputElement, t: string) => { await act(async () => { el.value = t; el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const key = async (k: string, to: EventTarget, o: KeyboardEventInit = {}) => { await act(async () => { to.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const change = async (folder: string, ...changes: Change[]) => { await act(async () => { h.watched.get(folder)?.(changes); await new Promise((r) => setTimeout(r, 400)); }); await flush(); };
const dialog = () => { const d = document.querySelector<HTMLElement>('[role="dialog"]'); if (!d) throw new Error("no dialog"); return d; };
const newFile = async (name: string) => {
  await click(one('.tree-head [aria-label="New file"]'));
  const words = dialog().textContent;
  await type(dialog().querySelector("input") as HTMLInputElement, name);
  await click([...dialog().querySelectorAll("button")].find((b) => b.textContent === "Create") as HTMLElement);
  return words;
};
/** Another file by its name, as Quick open does it. */
const quick = async (path: string) => {
  await key("p", window, isApplePlatform() ? { metaKey: true } : { ctrlKey: true });
  await vi.waitFor(() => expect(root.querySelector(`.qo .res[title^="${path}"]`)).toBeTruthy());
  await click(one(`.qo .res[title^="${path}"]`));
};
const PROJECTS = [
  { id: "shop", name: "Shop", color: "#0a84ff", folder: `${WORKSPACE}/shop`, ids: [] as string[] }, { id: "trip", name: "Trip", color: "#34c759", folder: "plans\\trip", ids: [] as string[] },
  { id: "bare", name: "Bare", color: "#ff9f0a", ids: ["notes.md"] }, { id: "lost", name: "Lost", color: "#ff375f", folder: "lost", ids: [] as string[] },
];
/** The shell says both words: what is in the project, and what the workspace's projects are. */
const say = (here: string | null, o: { workspace?: string; projects?: unknown[] } = {}) => {
  const p = PROJECTS.find((x) => x.id === here);
  setProjectHere(p ? parseProjectHere({ name: p.name, color: p.color, ids: p.ids }) : null);
  setProjectDesk(parseProjectDesk({ workspace: "w", projects: PROJECTS, here, ...o }));
};
const go = async (...a: Parameters<typeof say>) => { await act(async () => { say(...a); }); await flush(); };

beforeAll(async () => { await loadEditorCore(); });
beforeEach(() => {
  h.disk = new Map(["notes.md", "docs/plan.md", "docs/old/first.md", "shop/README.md", "shop/cart.ts", "shop/src/pay.ts", "shop/src/lib/tax.ts", "plans/trip/map.ts"].map((p) => [p, `${p}\n`]));
  h.kv.clear(); h.gates.clear(); h.heard.clear(); h.watched.clear(); h.listed = []; h.created = []; h.ctx = { workspace: "w" }; localStorage.clear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); setProjectDesk(null); setProjectHere(null); vi.restoreAllMocks(); });

const TOP = ["docs", "plans", "shop", "notes.md"], SHOP = ["shop/src", "shop/cart.ts", "shop/README.md"];

it("shows the project's files alone, under its name, as a tree that starts there", async () => {
  await mount(); await go(null);
  expect([rows(), head()]).toEqual([TOP, ["Files", null]]);
  await go("shop");
  expect([rows(), head()]).toEqual([SHOP, ["Shop", "Show all"]]);
  expect([one(".tree-head .mini-project-tile"), one(".tree-head .tree-other").getAttribute("aria-label"), one('[role="tree"]').getAttribute("aria-label")]).toEqual([expect.anything(), "Show all files", "Files in Shop"]);
  await click(row("shop/src"));
  expect(rows()).toEqual(["shop/src", "shop/src/lib", "shop/src/pay.ts", "shop/cart.ts", "shop/README.md"]);
  const at = (p: string) => ["aria-level", "aria-posinset", "aria-setsize"].map((a) => row(p).getAttribute(a)).join(" ");
  expect([at("shop/src"), at("shop/src/lib"), at("shop/README.md")]).toEqual(["1 1 3", "2 1 2", "1 3 3"]);
  // The keys stay in it: Left on a row of the top level goes nowhere, and one Tab stop is there.
  row("shop/cart.ts").focus(); await key("ArrowLeft", row("shop/cart.ts")); await key("ArrowUp", row("shop/cart.ts"));
  expect([(document.activeElement as HTMLElement).dataset.path, root.querySelectorAll('.trow[tabindex="0"]').length]).toEqual(["shop/src/pay.ts", 1]);
  await go("trip"); // written with the other slash
  expect([rows(), head()[0]]).toEqual([["plans/trip/map.ts"], "Trip"]);
  await go("bare");
  expect([rows(), head()]).toEqual([TOP, ["Files", null]]);
});

it("keeps each list as it was left: what is open, how far down, the folder picked and the row the keyboard was on", async () => {
  await mount(); await go(null);
  await click(row("docs")); scroll(40); act(() => row("plans").focus());
  await go("shop");
  expect(one(".tree").scrollTop).toBe(0);
  await click(row("shop/src")); scroll(12);
  await go("trip");
  expect(one(".tree").scrollTop).toBe(0);
  h.listed = [];
  for (const dir of ["", "docs"]) h.gates.set(dir, new Promise(() => {}));
  // Nothing has been read again yet, and the list is there at once, with no other in between.
  const drawn: string[] = [], look = new MutationObserver(() => { drawn.push(rows().join(" ")); });
  look.observe(one(".tree-col"), { childList: true, subtree: true });
  await go(null);
  look.disconnect();
  expect(rows()).toEqual(["docs", "docs/old", "docs/plan.md", "plans", "shop", "notes.md"]);
  expect([...new Set(drawn)]).toEqual([rows().join(" ")]);
  expect([one(".tree").scrollTop, current(), root.querySelector(".tree .tree-note"), row("plans").tabIndex]).toEqual([40, ["docs"], null, 0]);
  expect([...h.listed].sort()).toEqual(["", "docs"]); // looked at again, quietly
  h.gates.clear();
  await go("shop");
  expect([rows().length, one(".tree").scrollTop, current(), row("shop/src").tabIndex]).toEqual([5, 12, ["shop/src"], 0]);
});

it("shows every file and the project's again, on a press, for this project only", async () => {
  await mount(); await go("shop"); await click(row("shop/src"));
  const button = one(".tree-head .tree-other"); button.focus();
  await other();
  // Everything, open around what was on screen; the control stays where it is with the keyboard on it.
  expect([rows(), head()]).toEqual([["docs", "plans", "shop", "shop/src", "shop/src/lib", "shop/src/pay.ts", "shop/cart.ts", "shop/README.md", "notes.md"], ["Files", "Only Shop"]]);
  expect(document.activeElement).toBe(button);
  await click(row("docs"));
  await go("trip"); expect(head()).toEqual(["Trip", "Show all"]);
  await go(null); expect(rows()).toEqual(TOP); // yours outside projects is another list
  await go("shop"); expect([head()[1], rows().includes("docs/plan.md")]).toEqual(["Only Shop", true]);
  await other();
  expect([rows(), head()]).toEqual([["shop/src", "shop/src/lib", "shop/src/pay.ts", "shop/cart.ts", "shop/README.md"], ["Shop", "Show all"]]);
});

it("a file outside the project opens and the list stays; showing all files finds it", async () => {
  await mount(); await go("shop"); await click(row("shop/cart.ts"));
  expect(current()).toEqual(["shop/cart.ts"]);
  await quick("docs/old/first.md");
  expect([front(), rows(), current(), head()[0], row("shop/src").tabIndex]).toEqual(["docs/old/first.md", SHOP, [], "Shop", 0]);
  await other();
  expect([rows().slice(0, 4), current()]).toEqual([["docs", "docs/old", "docs/old/first.md", "docs/plan.md"], ["docs/old/first.md"]]);
  // One of its own opens the folders above it, in whichever list shows.
  await quick("shop/src/lib/tax.ts"); await other();
  expect([current(), rows().slice(0, 3)]).toEqual([["shop/src/lib/tax.ts"], ["shop/src", "shop/src/lib", "shop/src/lib/tax.ts"]]);
  // The folder outside is still followed on disk for the file open from it.
  await vi.waitFor(() => expect([...h.watched.keys()].sort()).toEqual(["", "docs/old", "shop", "shop/src", "shop/src/lib"]));
});

it("a new file goes into the project's folder, or the one picked in it, and the dialog says so", async () => {
  await mount(); await go("shop");
  expect(await newFile("todo.md")).toContain("in shop/");
  expect([h.created, front(), rows()]).toEqual([["shop/todo.md"], "shop/todo.md", [...SHOP, "shop/todo.md"]]);
  await click(row("shop/src"));
  expect(await newFile("more/new.ts")).toContain("in shop/src/");
  expect([h.created[1], rows().includes("shop/src/more/new.ts")]).toEqual(["shop/src/more/new.ts", true]);
  await other();
  expect(await newFile("top.md")).toContain("in the workspace folder");
  await go("trip");
  expect(await newFile("a.ts")).toContain("in plans/trip/");
  expect(h.created.slice(2)).toEqual(["top.md", "plans/trip/a.ts"]);
});

it("follows the disk: what appears in the project's folder is listed, and a folder that goes and comes back says so", async () => {
  await mount(); await go("shop");
  await vi.waitFor(() => expect(h.watched.has("shop")).toBe(true));
  h.disk.set("shop/new.ts", "");
  await change("shop", { path: "shop/new.ts", kind: "created" });
  expect(rows()).toContain("shop/new.ts");
  const kept = [...h.disk].filter(([p]) => p.startsWith("shop/"));
  for (const [p] of kept) h.disk.delete(p);
  await change("", { path: "shop", kind: "removed" });
  expect([rows(), one(".tree-gone [role=status]").textContent]).toEqual([[], "shop folder not found"]);
  for (const [p, t] of kept) h.disk.set(p, t);
  await change("", { path: "shop", kind: "created" });
  expect(rows()).toContain("shop/new.ts");
  await vi.waitFor(() => expect(h.watched.has("shop")).toBe(true));
});

it("a project whose folder is missing says so, offers every file, and makes nothing", async () => {
  await mount(); await go("lost");
  expect([rows(), one(".tree-gone").textContent, head()]).toEqual([[], "lost folder not foundShow all filesRetry", ["Lost", null]]);
  expect(h.created).toEqual([]);
  const all = one(".tree-gone .tree-other"); all.focus(); await click(all);
  expect([rows(), head(), (document.activeElement as HTMLElement).dataset.path]).toEqual([TOP, ["Files", "Only Lost"], "docs"]);
  one(".tree-head .tree-other").focus(); await other();
  expect([!!root.querySelector(".tree-gone"), document.activeElement?.textContent]).toEqual([true, "Show all files"]);
  expect(await newFile("a.ts")).toContain("in lost/, a folder that will be made"); // the person's own doing
  expect([rows(), head()]).toEqual([["lost/a.ts"], ["Lost", "Show all"]]);
});

it("the project's folder renamed in the full list is missing for the project, and its open file goes along", async () => {
  await mount(); await go("shop"); await click(row("shop/cart.ts")); await other();
  act(() => row("shop").focus()); await key("F2", row("shop"));
  await type(dialog().querySelector("input") as HTMLInputElement, "store");
  await click([...dialog().querySelectorAll("button")].find((b) => /Rename/.test(b.textContent ?? "")) as HTMLElement);
  expect([front(), rows().includes("store/cart.ts")]).toEqual(["store/cart.ts", true]);
  await other();
  expect(one(".tree-gone [role=status]").textContent).toBe("shop folder not found");
  await go("shop", { projects: [{ ...PROJECTS[0], folder: "store" }] }); // the project was told
  expect(rows()).toEqual(["store/src", "store/cart.ts", "store/README.md"]);
});

it("the welcome screen starts with the project's own files, until one of them was opened", async () => {
  const seen = () => [...root.querySelectorAll<HTMLElement>(".welcome-recent :is(h3, button)")].map((e) => e.title || e.textContent?.trim());
  await mount(); await go(null);
  expect(seen()).toEqual(["In this folder", "notes.md · In Bare", "Work in another folder"]);
  await go("shop");
  expect([root.querySelectorAll(".tab").length, one(".welcome-t").textContent, seen()]).toEqual([0, "No files open in Shop", ["In this folder", "shop/README.md", "shop/cart.ts"]]);
  await other(); expect(seen()).toEqual(["In this folder", "shop/README.md", "shop/cart.ts"]);
  await other();
  await go(null); await click(row("notes.md")); await go("shop");
  expect(seen()).toEqual(["In this folder", "shop/README.md", "shop/cart.ts", "Recent", "notes.md · In Bare"]);
  await click(one('.welcome-rf[title="shop/cart.ts"]')); await click(one(".tab .x"));
  expect(seen()).toEqual(["In Shop", "shop/cart.ts", "Recent", "notes.md · In Bare"]);
});

it("another workspace starts from its own folder, and the switch off brings the whole list back", async () => {
  await mount(); await go(null); await click(row("docs")); await go("shop"); await click(row("shop/src"));
  h.disk = new Map([["shop/other.ts", ""], ["top.md", ""]]); h.ctx = { workspace: "w2" };
  await act(async () => { for (const fn of [...h.heard.get("context") ?? []]) fn({ workspace: "w2" }); }); await flush();
  expect([rows(), head()]).toEqual([["shop", "top.md"], ["Files", null]]);
  await go("shop", { workspace: "w2" });
  expect(rows()).toEqual(["shop/other.ts"]);
  await act(async () => { setProjectDesk(null); }); await flush();
  expect([rows(), head()]).toEqual([["shop", "top.md"], ["Files", null]]);
});

it("without the shell's word nothing is there, and nothing more is read", async () => {
  await mount();
  await click(row("shop")); await click(row("shop/cart.ts"));
  expect([rows(), root.querySelector(".tree-other, .tree-home"), one(".tree-head").firstElementChild?.outerHTML]).toEqual([["docs", "plans", "shop", ...SHOP, "notes.md"], null, '<span class="grow">Files</span>']);
  expect([h.listed, one('[role="tree"]').getAttribute("aria-label")]).toEqual([["", "shop"], "Files"]);
  expect(await newFile("x.ts")).toContain("in shop/");
});
