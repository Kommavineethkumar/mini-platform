// @vitest-environment happy-dom
// Pick several notes (Labs), as a person meets it: the view runs against the real worker on a storage in memory.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, type CollabScope } from "@mini/types";
import type { Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const at = vi.hoisted(() => ({
  fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>,
  settings: {} as Record<string, unknown>, collab: undefined as unknown,
  settingsCbs: new Set<(s: Record<string, unknown>) => void>(), contextCbs: new Set<(s: Record<string, unknown>) => void>(),
  context: { workspace: "local:ws_1", account: "acc_1", org: "org_1" },
  gate: undefined as Promise<void> | undefined, listing: undefined as Promise<void> | undefined,
  toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), cap: vi.fn(),
}));
vi.mock("../src/api", () => {
  const ctx = () => at.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error)?.message ?? e),
    api: {
      list: async () => { await at.listing; return (await worker["notes.list.v1"]({}, ctx())).notes; },
      get: async (id: string) => (await worker["notes.get.v1"]({ id }, ctx())).note,
      search: async (query: string) => (await worker["notes.search.v1"]({ query, limit: 100 }, ctx())).notes,
      create: (text: string) => worker["notes.create.v1"]({ text }, ctx()),
      update: async (id: string, patch: { text?: string; pinned?: boolean }, _ws?: string, expectedUpdatedAt?: number) => { await at.gate; return (await worker["notes.update.v1"]({ id, ...patch, ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }) }, ctx())).note; },
      toTrash: async (id: string, _ws: string, expectedUpdatedAt: number) => { await at.gate; const r = await worker["notes.delete.v1"]({ id, expectedUpdatedAt }, ctx()); return { deleted: r.deleted, trashedAt: r.undo?.input.expectedTrashedAt }; },
      fromTrash: async (id: string, _ws: string, expectedTrashedAt: number) => (await worker["notes.restore.v1"]({ id, expectedTrashedAt }, ctx())).note,
      remove: vi.fn(), restore: vi.fn(), trash: async () => (await worker["notes.trash.list.v1"]({}, ctx())).notes, revisions: async () => [], restoreRevision: vi.fn(),
    },
  };
});
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get context() { return at.context; }, get settings() { return at.settings; }, get collab() { return at.collab; }, view: { params: {}, slot: "pane" },
    kv: { get: async (key: string) => at.fake.store.get(key) ?? null, set: async (key: string, value: unknown) => { at.fake.store.set(key, value); }, list: async () => [] },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { const all = name === "settings" ? at.settingsCbs : name === "context" ? at.contextCbs : undefined; all?.add(cb); return () => all?.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: at.toast, toastError: at.toastError, openView: at.openView }, cap: at.cap, updateSettings: vi.fn(),
  },
}));
import { createCollabRoom, type CollabHost } from "@mini/sdk";
import { RUN_ACTIONS } from "@mini/sdk/runs";
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const put = (id: string, text: string, updatedAt: number, more: Partial<Note> = {}) => at.fake.store.set(`note:${id}`, { id, text, pinned: false, createdAt: updatedAt, updatedAt, ...more });
const stored = (id: string) => at.fake.store.get(`note:${id}`) as Note;
const start = async (settings: Record<string, unknown> = { labsPickNotes: true }) => { at.settings = settings; await act(async () => { render(<App />, host); }); await tick(); };
const row = (id: string) => { const el = host.querySelector<HTMLElement>(`button.item[data-row="${id}"]`); if (!el) throw new Error(`no row ${id}`); return el; };
const press = async (el: Element | null | undefined, init: MouseEventInit = {}) => { expect(el).toBeTruthy(); await act(async () => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); }); await tick(); };
const key = async (el: Element, k: string, init: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await tick(2); };
const picked = () => [...host.querySelectorAll<HTMLElement>("li[data-picked] button.item")].map((el) => el.dataset.row);
const button = (name: string | RegExp, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => { const said = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? said === name : name.test(said); });
const result = () => host.querySelector('[data-mini-region="note-list/job-result"] .pick-grow')?.textContent;
const CTRL = { ctrlKey: true };

beforeEach(() => {
  vi.clearAllMocks();
  at.cap.mockResolvedValue({ actions: [{ id: RUN_ACTIONS.recipe.run, appId: RUN_ACTIONS.recipe.app }] });
  at.fake = fakeCtx(); at.collab = undefined; at.gate = undefined; at.listing = undefined; at.context = { ...at.context, workspace: "local:ws_1" };
  put("n_a", "Tiles #kitchen\nBlue", 50); put("n_b", "Shelves\nOak", 40); put("n_c", "Paint\nClay", 30); put("n_d", "Books\nGardens", 20);
});
afterEach(() => { render(null, host); });

describe("the switch", () => {
  it("off: no box, no bar, and Ctrl with a press opens the note", async () => {
    await start({});
    expect(host.querySelector(".pick-box, .pick-foot, .pickable")).toBeNull();
    await press(row("n_b"), CTRL);
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe("Shelves\nOak");
  });
  it("lets go of everything when it is turned off while the app is open", async () => {
    await start();
    await press(row("n_b"), CTRL);
    expect(picked()).toEqual(["n_b"]);
    at.settings = {};
    await act(async () => { for (const cb of at.settingsCbs) cb({}); }); await tick();
    expect(host.querySelector(".pick-bar, .pick-box")).toBeNull();
    expect(button("Trash", host)).toBeTruthy();
  });
});

describe("picking", () => {
  it("by the box, Ctrl, Shift and the keyboard; a plain press opens", async () => {
    await start();
    await press(host.querySelector('[aria-label="Pick “Shelves”"]'));
    expect(picked()).toEqual(["n_b"]);
    expect(host.querySelector("textarea.body")).toBeNull();
    await press(row("n_d"), { shiftKey: true });
    expect(picked()).toEqual(["n_b", "n_c", "n_d"]);
    await press(row("n_c"), CTRL);
    expect(picked()).toEqual(["n_b", "n_d"]);
    expect(host.querySelector('.pick-foot [role="status"]')?.textContent).toBe("2 notes picked. ");
    expect(row("n_b").textContent).toMatch(/^Picked, /);
    await key(row("n_b"), "Escape");
    expect(picked()).toEqual([]);
    await key(row("n_a"), " ");
    await key(row("n_a"), "ArrowDown", { shiftKey: true });
    expect(picked()).toEqual(["n_a", "n_b"]);
    expect(document.activeElement).toBe(row("n_b"));
    await key(row("n_b"), "a", CTRL);
    expect(picked()).toHaveLength(4);
    await press(row("n_c"));
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe("Paint\nClay");
    expect(picked()).toHaveLength(4);
  });
  it("leaves keys alone while an input method is composing", async () => {
    await start();
    await key(row("n_a"), " ", { isComposing: true });
    expect(picked()).toEqual([]);
  });
});

describe("jobs", () => {
  const pick = async (...ids: string[]) => { for (const id of ids) await press(row(id), CTRL); };
  it("adds a tag to the open note and another, shows it in the note, and one Undo puts both back", async () => {
    await start();
    await press(row("n_b"));
    await pick("n_a", "n_b");
    await press(button("Tag…"));
    const kitchen = [...document.querySelectorAll<HTMLElement>(".pick-tag")].find((b) => b.textContent?.includes("#kitchen"));
    expect(kitchen?.getAttribute("aria-checked")).toBe("mixed");
    await press(kitchen);
    await press(button("Add to 1 note"));
    expect(result()).toBe("Added #kitchen to 1 note.");
    expect(stored("n_b").text).toBe("Shelves\nOak\n\n#kitchen");
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe("Shelves\nOak\n\n#kitchen");
    expect(stored("n_a").text).toBe("Tiles #kitchen\nBlue");
    expect(picked()).toEqual([]);
    await press(button("Undo"));
    expect(result()).toBe("Put back 1 note.");
    expect(stored("n_b").text).toBe("Shelves\nOak");
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe("Shelves\nOak");
  });
  it("moves to Trash what is still as it was picked, names the one that changed, and restores with Undo", async () => {
    await start();
    await pick("n_a", "n_c", "n_d");
    put("n_c", "Paint\nClay, twice", 60);
    await press(button("Move to Trash"));
    expect(result()).toBe("Moved 2 of 3 notes to Trash.");
    expect(host.querySelector(".pick-left")?.textContent).toContain("Paint It changed after you picked it, so it was left alone.");
    expect(stored("n_c").trashedAt).toBeUndefined();
    expect(host.querySelectorAll("li.pickable button.item")).toHaveLength(2);
    await press(button("Undo"));
    expect(result()).toBe("Put back 2 notes.");
    expect(host.querySelectorAll("li.pickable button.item")).toHaveLength(4);
  });
  it("closes the open note before it goes to Trash, saving what was typed first", async () => {
    await start();
    await press(row("n_b"));
    const box = host.querySelector<HTMLTextAreaElement>("textarea.body");
    await act(async () => { if (box) { box.value = "Shelves\nOak and pine"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
    await pick("n_b", "n_d");
    await press(button("Move to Trash"));
    expect(result()).toBe("Moved 2 notes to Trash.");
    expect(stored("n_b")).toMatchObject({ text: "Shelves\nOak and pine", trashedAt: expect.any(Number) });
    expect(host.querySelector("textarea.body")).toBeNull();
  });
  it("shows how far it is, stops between two notes, and never runs two jobs at once", async () => {
    await start();
    await pick("n_b", "n_c", "n_d");
    let open = () => {};
    at.gate = new Promise((r) => { open = () => r(); });
    const pin = button("Pin");
    await act(async () => { pin?.click(); pin?.click(); }); await tick();
    expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-label")).toBe("Pinning 1 of 3");
    await press(button("Stop"));
    expect(host.textContent).toContain("Stopping after this note…");
    open(); await tick();
    expect(result()).toBe("Pinned 1 of 3 notes. Stopped before the rest.");
    expect(["n_b", "n_c", "n_d"].filter((id) => stored(id).pinned)).toHaveLength(1);
  });
  it("a job cut short by another workspace leaves none of its notes in that one's list", async () => {
    await start();
    await pick("n_b", "n_c");
    let open = () => {};
    at.gate = new Promise((r) => { open = () => r(); });
    await act(async () => { button("Pin")?.click(); }); await tick();
    at.context = { ...at.context, workspace: "local:ws_2" };
    open(); await tick();
    at.fake = fakeCtx(); put("n_x", "Other place\nWords", 5);
    await act(async () => { for (const cb of at.contextCbs) cb(at.context); }); await tick(20);
    expect([...host.querySelectorAll("li.pickable button.item .title")].map((t) => t.textContent)).toEqual(["Other place"]);
    await pick("n_x");
    // The list is read again after a job; what it shows until then is looked at here.
    let listed = () => {};
    at.listing = new Promise((r) => { listed = () => r(); });
    await press(button("Pin"));
    expect(result()).toBe("Pinned 1 note.");
    expect([...host.querySelectorAll("li.pickable button.item .title")].map((t) => t.textContent)).toEqual(["Other place"]);
    listed(); await tick();
  });
  it("joins in the order asked for, keeps the notes unless told otherwise, and Undo moves only the new one to Trash", async () => {
    await start();
    await pick("n_b", "n_c");
    await press(button("Join…")); await vi.waitFor(() => { expect(host.querySelector(".join")).toBeTruthy(); });
    expect([...host.querySelectorAll(".join-name")].map((n) => n.textContent)).toEqual(["Shelves", "Paint"]);
    await press(button("Move “Paint” up"));
    expect(host.querySelector(".join-page h1")?.textContent).toBe("Paint and 1 more");
    await press(button("Join 2 notes"));
    expect(result()).toBe("Joined 2 notes into “Paint and 1 more”.");
    expect(host.querySelector<HTMLTextAreaElement>("textarea.body")?.value).toBe("# Paint and 1 more\n\n## Paint\n\nClay\n\n## Shelves\n\nOak\n");
    expect(host.querySelectorAll("li.pickable button.item")).toHaveLength(5);
    await press(button("Undo"));
    expect(result()).toBe("The joined note is in Trash.");
    expect(host.querySelector("textarea.body")).toBeNull();
    expect(host.querySelectorAll("li.pickable button.item")).toHaveLength(4);
  });
});

it("a shared space offers files and nothing else, and says so", async () => {
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "local:ws_1" };
  const scope = { kind: "workspace", key: collabScopeKey("workspace", ids), ...ids, label: { workspace: "Design", org: "Acme" }, role: "viewer", capabilities: capabilitiesFor("viewer", "workspace"), self: { id: "usr_me", name: "Me" } } as CollabScope;
  const rooms: { close(): void }[] = [];
  const kv = { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] };
  const room = async (name: string, opts: object = {}) => {
    const made = await createCollabRoom({ kv, scope: () => scope, onScope: () => () => {}, workspace: () => "local:ws_1", appId: () => "dev.mini.notes" } as unknown as CollabHost, name, { ...opts, driver: () => ({
      load: async () => ({ head: 2, ops: name === "notes" ? ["Rota", "Budget"].map((text, i) => ({ op: "set", id: `n_${i}`, seq: i + 1, value: { id: `n_${i}`, text, pinned: false, createdAt: 1, updatedAt: 1 } })) : [] }),
      send: async () => ({ head: 2, applied: [], rejected: [] }), presence() {}, listen: () => () => {}, close() {},
    }) } as never);
    rooms.push(made);
    return made;
  };
  at.collab = { scope: () => scope, teamScope: () => scope, onScope: () => () => {}, room, setMode: vi.fn() };
  await start(); await tick(30);
  await press(row("n_0"), CTRL); await press(row("n_1"), CTRL);
  const bar = host.querySelector<HTMLElement>("fieldset.pick-bar");
  expect(bar?.textContent).toContain("These notes are shared with others. Here, picked notes can only be saved as files.");
  expect([...(bar?.querySelectorAll(".pick-acts button") ?? [])].map((b) => b.textContent)).toEqual(["Save as Markdown files"]);
  for (const r of rooms) r.close();
});

describe("Run a recipe on these…", () => {
  const more = async () => { await press(button("More for picked notes")); return [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')]; };
  const row1 = (rows: HTMLElement[]) => rows.find((r) => r.textContent?.startsWith("Run a recipe on"));
  it("opens Recipes with the picked notes' ids and titles, none of their words, and counts a recipe note as left out", async () => {
    put("n_r", "Weekly\n\n1. Say hello", 60, { kind: "recipe" });
    await start();
    for (const id of ["n_r", "n_a", "n_b"]) await press(row(id), CTRL);
    const it1 = row1(await more());
    expect(it1?.textContent).toBe("Run a recipe on these 2…");
    await press(it1);
    expect(at.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.recipes", view: "main", params: { forThings: {
      things: [{ kind: "note", id: "n_a", title: stored("n_a").text.split("\n")[0] }, { kind: "note", id: "n_b", title: "Shelves" }], left: [{ why: "runs", n: 1 }],
    } } });
    expect(JSON.stringify(at.openView.mock.calls)).not.toMatch(/Oak|Blue|hello/);
    expect(picked()).toEqual(["n_r", "n_a", "n_b"]);
  });
  it("is not there without Recipes", async () => {
    at.cap.mockResolvedValue({ actions: [] });
    await start();
    await press(row("n_a"), CTRL);
    expect(row1(await more())).toBeUndefined();
  });
});
