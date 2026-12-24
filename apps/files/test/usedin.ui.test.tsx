// @vitest-environment happy-dom
// Where a file is used (Labs), as a person meets it: Files' real view and worker on a fake disk, with the real Notes and Recipes
// workers behind Mini's dispatcher (`mini.invoke`), each called as the host would call it: by Files, with no agent run.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import notesManifest from "../../notes/manifest.json";
import notesWorker from "../../notes/src/worker";
import recipesManifest from "../../recipes/manifest.json";
import recipesWorker from "../../recipes/src/worker";
import filesManifest from "../manifest.json";
import { App } from "../src/App";
import { LATER_KEY } from "../src/usedin/later";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { moreRow, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const FILES = { kind: "app", appId: "dev.mini.files" } as const;
vi.mock("../src/api", () => {
  const ctx = () => ({ ...disk.fake.ctx, actor: FILES, settings: sdk.settings }) as typeof disk.fake.ctx;
  return { explain: (e: unknown) => String((e as Error).message), api: {
    list: (path = "", includeHidden = false, includeGit = false) => worker["files.list.v1"]({ path, includeHidden, includeGit }, ctx()),
    search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
    read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
    rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
    checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
    recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
    bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
    trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
    restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
    copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
    move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
  } };
});
const sdk = vi.hoisted(() => ({
  toast: vi.fn(), openView: vi.fn(), invoke: vi.fn(), settings: {} as Record<string, unknown>, context: { workspace: "local:ws_1" }, slot: "full-page", asked: [] as string[],
  listeners: new Map<string, Set<(value: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; }, get settings() { return sdk.settings; }, hostUrl: "http://mini.test",
  view: { params: {}, get slot() { return sdk.slot; } },
  on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
  handle: () => () => {},
  cap: async (capability: string, op: string, args: unknown) => { sdk.asked.push(`${capability}/${op}`); return capability === "actions.invoke" ? { actions: catalogue() } : disk.fake.ctx.cap(capability, op, args); },
  invoke: (action: string, input: unknown) => sdk.invoke(action, input),
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {}, openView: sdk.openView },
  kv: { get: async (key: string) => disk.fake.store.get(key), set: async (key: string, value: unknown) => { disk.fake.store.set(key, value); } },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const catalogue = () => [notesManifest, recipesManifest].flatMap((m) => m.actions.map((a) => ({ id: a.id, appId: m.id, appName: m.name, sideEffect: a.sideEffect, handler: a.handler })));
const allowed = filesManifest.capabilities.find((c) => c.id === "actions.invoke")?.actions ?? [];
let notes: ReturnType<typeof createTestHost>, recipes: ReturnType<typeof createTestHost>;
const note = (id: string, text: string, updatedAt = 1) => [`note:${id}`, { id, text, pinned: false, createdAt: 1, updatedAt }] as const;
const noteText = (id: string) => (notes.kv.get(`note:${id}`) as { text: string }).text;
const root = document.body.appendChild(document.createElement("div"));
const settle = async (ms = 0) => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((done) => setTimeout(done, i ? 0 : ms)); }); };
const DISK = { "Pictures/a b.png": "png", "Pictures/c.png": "png", "Pictures/stays.txt": "t", "plan.md": "# Plan", "Docs/x.md": "x" };

async function mount(on = true) {
  sdk.settings = on ? { labsUsedIn: true, labsPick: true } : { labsPick: true };
  disk.fake = fakeCtx(DISK);
  const sidebar = { "shell.sidebar": () => ({ entries: [] }), "storage.docs": () => { throw new Error("Unknown capability storage.docs."); } };
  notes = createTestHost({ manifest: notesManifest, caps: sidebar, kv: Object.fromEntries([
    note("n_1", "Garden\n![Beds](Pictures/a%20b.png)", 5), note("n_2", "List\n- [the beds](Pictures/a%20b.png) by Friday", 9), note("n_3", "Nothing here"), note("n_4", "Plan\nSee [it](plan.md)"),
  ]) });
  const recipe = { id: "look", title: "Look", description: "", icon: "wand", category: "other", prompt: "x", steps: [], apps: [], actions: [], mode: "ask", inputs: [{ name: "folder", label: "Folder", type: "folder" }] };
  recipes = createTestHost({ manifest: recipesManifest, caps: sidebar, kv: { "recipe:look": recipe, "routine:rt_1": { id: "rt_1", recipeId: "look", label: "Weekly look", inputs: { folder: "Pictures" }, schedule: { kind: "daily", at: "09:00" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1 } } });
  sdk.invoke.mockImplementation(async (action: string, input: unknown) => {
    // What the host checks: a named action, or a pattern for one that changes nothing.
    if (!allowed.some((p) => p === action || (p.startsWith("*.") && action.endsWith(p.slice(1)) && action.includes(".used.")))) return { status: "denied", error: { code: "forbidden" } };
    try { return { status: "ok", output: await (action.startsWith("notes.") ? notes.run(notesWorker, action, input, { actor: FILES }) : recipes.run(recipesWorker, action, input, { actor: FILES })) }; }
    catch (e) { return { status: "error", error: { message: String(e) } }; }
  });
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"]')).not.toBeNull());
  await settle(200);
}
afterEach(async () => { await act(() => render(null, root)); sdk.toast.mockClear(); sdk.openView.mockClear(); sdk.invoke.mockReset(); sdk.asked.length = 0; sdk.slot = "full-page"; });

const row = (name: string) => { const el = [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((r) => r.querySelector(".file-name")?.textContent === name); if (!el) throw new Error(`no row ${name}`); return el; };
const click = async (el: Element | null | undefined, ms = 200) => { if (!el) throw new Error("nothing to press"); await act(() => { (el as HTMLElement).click(); }); await settle(ms); };
const open = async (folder: string, file: string) => { await click(row(folder)); await click(row(file)); };
const tabs = () => [...root.querySelectorAll<HTMLButtonElement>(".used-tab")];
const said = () => sdk.toast.mock.calls.at(-1);
const named = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const rename = async (to: string) => {
  await press(moreRow(root, "Rename file"));
  await settle();
  const field = document.body.querySelector<HTMLInputElement>('[aria-modal="true"] input');
  if (!field) throw new Error("no name field");
  await act(() => { field.value = to; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(named("Rename"), 200);
};

describe("the tabs on a file", () => {
  it("say which apps point at it, and open the very place", async () => {
    await mount();
    await open("Pictures", "a b.png");
    expect(tabs().map((t) => [...t.querySelectorAll(".used-app, .used-count, .sr-only")].map((s) => s.textContent))).toEqual([["Notes", "2", "2 notes"]]);
    const tab = tabs()[0] as HTMLElement;
    expect(tab.getAttribute("aria-expanded")).toBe("false");
    await click(tab);
    expect(tab.getAttribute("aria-expanded")).toBe("true");
    const places = [...root.querySelectorAll<HTMLButtonElement>(".used-slip button")];
    expect(places.map((p) => [p.querySelector("strong")?.textContent, p.querySelector(".used-what > span")?.textContent])).toEqual([["List", "the beds by Friday"], ["Garden", "Shown as a picture"]]);
    await click(places[1]);
    expect(sdk.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_1", line: 1 } });
    // Escape puts the slip away and leaves the keyboard on its tab.
    await act(() => { places[1]?.focus(); places[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".used-slip")).toBeNull();
    expect(document.activeElement).toBe(tabs()[0]);
  });
  it("are not there when nothing points at it", async () => {
    await mount();
    await open("Pictures", "c.png");
    expect(root.querySelector(".used")).toBeNull();
  });
  it("show in a narrow side panel once the file is open", async () => {
    sdk.slot = "sidebar-panel";
    await mount();
    expect(root.querySelector(".used")).toBeNull();
    await open("Pictures", "a b.png");
    expect(root.querySelector(".files.narrow .preview-column:not(.hidden-narrow) .used-tab")).not.toBeNull();
  });
  it("are gone with the switch off, and nobody is asked", async () => {
    await mount(false);
    await open("Pictures", "a b.png");
    await rename("Beds.png");
    expect(said()).toEqual(["Renamed to Pictures/Beds.png", "Undo"]);
    expect(root.querySelector(".used")).toBeNull();
    expect(sdk.invoke).not.toHaveBeenCalled();
    expect(sdk.asked).not.toContain("actions.invoke/list");
    expect(noteText("n_1")).toContain("Pictures/a%20b.png");
  });
});

describe("a file that moves", () => {
  it("takes its links along, says so, and Undo brings them back", async () => {
    await mount();
    await open("Pictures", "a b.png");
    await rename("Beds.png");
    await vi.waitFor(() => expect(said()).toEqual(["Renamed to Pictures/Beds.png. 2 notes still point to it.", "Undo"]));
    expect(noteText("n_1")).toBe("Garden\n![Beds](Pictures/Beds.png)");
    expect(noteText("n_2")).toBe("List\n- [the beds](Pictures/Beds.png) by Friday");
    await settle(200);
    expect(tabs()).toHaveLength(1);
    await act(() => { for (const fn of sdk.listeners.get("command") ?? []) fn({ name: "toast.action", args: { action: "Undo" } }); });
    await vi.waitFor(() => expect(said()).toEqual(["Renamed back to a b.png. 2 notes point to it again."]));
    expect(noteText("n_1")).toBe("Garden\n![Beds](Pictures/a%20b.png)");
    expect(disk.fake.files.has("Pictures/a b.png")).toBe(true);
  });
  it("in Trash, says what still shows it, and changes nothing there", async () => {
    await mount();
    await open("Pictures", "a b.png");
    await press(moreRow(root, "Move to Trash"));
    await vi.waitFor(() => expect(said()).toEqual(["Moved a b.png to Trash. 2 notes still point to it.", "Undo"]));
    expect(noteText("n_1")).toContain("Pictures/a%20b.png");
  });
  it("many at once are one sentence, and one Undo", async () => {
    await mount();
    await click(row("Pictures"));
    for (const name of ["a b.png", "c.png"]) await act(() => { row(name).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })); });
    await click(named("Move to…"));
    await click(named("Up"));
    await click(named("Move here"), 300);
    const line = () => root.querySelector('[data-mini-region="file-column/job-result"] .pick-grow')?.textContent;
    await vi.waitFor(() => expect(line()).toBe("Moved 2 items to the workspace folder. 2 notes still point to them."));
    expect(noteText("n_1")).toBe("Garden\n![Beds](a%20b.png)");
    await click([...root.querySelectorAll<HTMLButtonElement>('[data-mini-region="file-column/job-result"] button')].find((b) => b.textContent === "Undo"), 300);
    await vi.waitFor(() => expect(line()).toBe("Put back 2 items. 2 notes point to them again."));
    expect(noteText("n_1")).toBe("Garden\n![Beds](Pictures/a%20b.png)");
  });
});

describe("files somebody else moved", () => {
  const elsewhere = async (actor: unknown, path: string, name: string) => {
    await worker["files.rename.v1"]({ path, name }, { ...disk.fake.ctx, actor, settings: sdk.settings } as never);
    await act(() => { for (const fn of sdk.listeners.get("storage.changed") ?? []) fn({ key: LATER_KEY, workspace: "local:ws_1" }); });
    await settle(50);
  };
  it("by an agent: the notes stay as they are until the person says so", async () => {
    await mount();
    await elsewhere({ kind: "agent", appId: "dev.mini.agent" }, "Pictures/a b.png", "Beds.png");
    await vi.waitFor(() => expect(root.querySelector(".used-offer > span")?.textContent).toBe("An agent or another app moved a file. 2 notes still name the old place."));
    expect(noteText("n_1")).toContain("Pictures/a%20b.png");
    expect(sdk.invoke.mock.calls.some(([id]) => String(id).endsWith(".moved.v1"))).toBe(false);
    await click(named("Update links"));
    await vi.waitFor(() => expect(said()).toEqual(["Links updated. 2 notes still point to it."]));
    expect(noteText("n_1")).toBe("Garden\n![Beds](Pictures/Beds.png)");
    expect(root.querySelector(".used-offer")).toBeNull();
    expect(disk.fake.store.has(LATER_KEY)).toBe(false);
  });
  it("by an agent, and the person leaves them: nothing changes, and it is not asked again", async () => {
    await mount();
    await elsewhere({ kind: "agent" }, "Pictures/a b.png", "Beds.png");
    await vi.waitFor(() => expect(root.querySelector(".used-offer")).not.toBeNull());
    await click(root.querySelector('.used-offer [aria-label="Leave them as they are"]'));
    expect(noteText("n_1")).toContain("Pictures/a%20b.png");
    expect(disk.fake.store.has(LATER_KEY)).toBe(false);
  });
  it("by an agent, with nothing pointing there: nothing is said", async () => {
    await mount();
    await elsewhere({ kind: "agent" }, "Docs/x.md", "y.md");
    await vi.waitFor(() => expect(disk.fake.store.has(LATER_KEY)).toBe(false));
    expect(root.querySelector(".used-offer")).toBeNull();
  });
  it("by the person from Mini's bar: the links follow by themselves", async () => {
    await mount();
    await elsewhere({ kind: "user" }, "Pictures", "Photos");
    await vi.waitFor(() => expect(noteText("n_1")).toBe("Garden\n![Beds](Photos/a%20b.png)"));
    expect((recipes.kv.get("routine:rt_1") as { inputs: { folder: string } }).inputs.folder).toBe("Photos");
    await vi.waitFor(() => expect(said()).toEqual(["2 notes and 1 routine still point to it."]));
  });
});

// Last: the app that never answers holds the moves after it, as it would in a real view.
it("a move is said without the other apps when they do not answer in time", async () => {
  await mount();
  await open("Pictures", "a b.png");
  sdk.invoke.mockImplementation(() => new Promise(() => {}));
  await rename("Beds.png");
  await vi.waitFor(() => expect(said()).toEqual(["Renamed to Pictures/Beds.png", "Undo"]), { timeout: 10_000 });
});
