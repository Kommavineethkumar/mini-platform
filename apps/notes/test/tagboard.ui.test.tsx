// @vitest-environment happy-dom
// The board of notes by tag (labs, labsCards) as a person meets it: the view runs against the real worker on a storage in memory.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const at = vi.hoisted(() => ({
  fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>,
  settings: {} as Record<string, unknown>, collab: undefined as unknown, reads: [] as string[], listFails: false,
  settingsCbs: new Set<(s: Record<string, unknown>) => void>(), storageCbs: new Set<(e: unknown) => void>(), commands: new Set<(c: unknown) => void>(),
  before: undefined as (() => void) | undefined,
  toast: vi.fn(), toastError: vi.fn(), updateSettings: vi.fn(),
}));
vi.mock("../src/api", () => {
  const ctx = () => at.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error)?.message ?? e),
    api: {
      list: async () => (await worker["notes.list.v1"]({}, ctx())).notes,
      get: async (id: string) => (await worker["notes.get.v1"]({ id }, ctx())).note,
      search: async (query: string) => (await worker["notes.search.v1"]({ query, limit: 100 }, ctx())).notes,
      create: (text: string) => worker["notes.create.v1"]({ text }, ctx()),
      update: async (id: string, patch: { text?: string; pinned?: boolean }, _ws?: string, expectedUpdatedAt?: number) => { at.before?.(); return (await worker["notes.update.v1"]({ id, ...patch, ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }) }, ctx())).note; },
      toTrash: vi.fn(), fromTrash: vi.fn(), remove: async (id: string) => (await worker["notes.delete.v1"]({ id }, ctx())).deleted, restore: vi.fn(),
      trash: async () => (await worker["notes.trash.list.v1"]({}, ctx())).notes, revisions: async () => [], restoreRevision: vi.fn(),
    },
  };
});
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    context: { workspace: "local:ws_1", account: "acc_1", org: "org_1" }, get settings() { return at.settings; }, get collab() { return at.collab; }, view: { params: {}, slot: "pane" },
    kv: {
      get: async (key: string) => { at.reads.push(key); return at.fake.store.get(key) ?? null; }, set: async (key: string, value: unknown) => { at.fake.store.set(key, value); },
      list: async (prefix: string) => { at.reads.push(prefix); if (at.listFails) throw new Error("The disk is busy."); return [...at.fake.store.keys()].filter((k) => k.startsWith(prefix)).sort(); },
      getMany: async (keys: string[]) => Object.fromEntries(keys.map((k) => [k, at.fake.store.get(k)])),
    },
    on: (name: string, cb: (s: never) => void) => { const all = (name === "settings" ? at.settingsCbs : name === "storage.changed" ? at.storageCbs : name === "command" ? at.commands : new Set()) as Set<unknown>; all.add(cb); return () => all.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: at.toast, toastError: at.toastError, openView: vi.fn() }, updateSettings: at.updateSettings,
  },
}));
import { App } from "../src/App";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 12) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const DAY = 86_400_000;
const put = (id: string, text: string, ago: number, more: Partial<Note> = {}) => at.fake.store.set(`note:${id}`, { id, text, pinned: false, createdAt: Date.now() - ago, updatedAt: Date.now() - ago, ...more });
const stored = (id: string) => at.fake.store.get(`note:${id}`) as Note;
const start = async (settings: Record<string, unknown> = { labsCards: true }, cards = true) => {
  at.settings = settings;
  if (cards) at.fake.store.set("cards:view", { on: true, by: "day", as: "board" });
  await act(async () => { render(<App />, host); }); await tick();
};
const groups = () => [...host.querySelectorAll(".cards-name")].map((h) => h.textContent);
const button = (name: string | RegExp, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => { const said = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? said === name : name.test(said); });
const press = async (el: Element | null | undefined, init: MouseEventInit = {}) => { expect(el).toBeTruthy(); await act(async () => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); }); await tick(); };
const key = async (el: Element | null, k: string, init: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }); await act(async () => { el?.dispatchEvent(e); }); await tick(); return e; };
const focus = async (el: HTMLElement) => { await act(async () => { el.focus(); el.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); }); };
const here = () => (document.activeElement as HTMLElement | null)?.dataset.row;
const box = () => host.querySelector<HTMLTextAreaElement>("textarea.body");

// The cards' code comes when they are first shown; here it is there already.
beforeAll(async () => { await import("../src/tagboard/TagBoardPage"); await import("../src/cards/CardGrid"); });
beforeEach(() => {
  vi.clearAllMocks();
  at.fake = fakeCtx(); at.collab = undefined; at.reads = []; at.before = undefined; at.listFails = false;
  put("n_pin", "Studio\n- [x] Proofs\n- [ ] Frames\n- [ ] Van #studio", 9 * DAY, { pinned: true });
  put("n_a", "Kitchen budget\nUnder what we said. #home", 0);
  put("n_b", "Lisbon\n\n> Tram early\n\n#trip", 1000);
  put("n_c", "Old map", 400 * DAY, { kind: "clip" });
});
afterEach(async () => { render(null, host); await tick(2); });

const cols = () => [...host.querySelectorAll<HTMLElement>(".tboard-col")];
const col = (tag: string) => { const el = cols().find((c) => c.dataset.group === tag); if (!el) throw new Error(`no group ${tag}`); return el; };
const names = () => cols().map((c) => c.dataset.group);
const inCol = (tag: string) => [...col(tag).querySelectorAll(".note-card .title")].map((t) => t.textContent);
const cardIn = (tag: string, id: string) => { const el = col(tag).querySelector<HTMLElement>(`.note-card[data-row="${id}"]`); if (!el) throw new Error(`no ${id} in ${tag}`); return el; };
const layout = (name: string) => [...document.querySelectorAll('[aria-label="Show as"] button')].find((b) => b.textContent === name);
const row = (name: string | RegExp) => [...document.querySelectorAll('[role="menuitem"]')].find((m) => (typeof name === "string" ? m.textContent === name : name.test(m.textContent ?? "")));
const undo = async () => { await act(async () => { for (const cb of at.commands) cb({ name: "toast.action", args: { action: "Undo" } }); }); await tick(30); };
const drag = async (from: HTMLElement, to: HTMLElement, init: { altKey?: boolean } = {}) => {
  const was = document.elementFromPoint;
  document.elementFromPoint = () => to;
  const dataTransfer = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "", dropEffect: "" };
  // Preact hears "dragstart" where the DOM has ondragstart, and "DragStart" where it does not (happy-dom).
  const fire = async (el: HTMLElement, name: string) => { const type = `on${name.toLowerCase()}` in el ? name.toLowerCase() : name; const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer, clientX: 10, clientY: 10, altKey: false, ...init }); await act(async () => { el.dispatchEvent(e); }); return e; };
  await fire(from, "DragStart"); await fire(to, "DragEnter"); const over = await fire(to, "DragOver"); await fire(to, "Drop"); await fire(from, "DragEnd"); await tick(30);
  document.elementFromPoint = was;
  return { over, dataTransfer };
};

describe("the board", () => {
  it("is chosen beside the grid, has a group for each tag after the notes with none, and is remembered", async () => {
    at.fake.store.set("cards:view", { on: true, by: "day" });
    await start({ labsCards: true }, false);
    await press(button(/^Arrange the cards/));
    await press(layout("Board"));
    expect(names()).toEqual(["", "home", "studio", "trip"]);
    expect(inCol("")).toEqual(["Old map"]);
    expect(inCol("home")).toEqual(["Kitchen budget"]);
    expect(at.fake.store.get("cards:view")).toMatchObject({ on: true, by: "day", as: "board" });
    await press(button(/^Arrange the cards/));
    expect([...document.querySelectorAll(".cards-picks legend")].map((l) => l.textContent)).toEqual(["Sort by"]);
    await press(layout("Grid"));
    expect(cols()).toEqual([]);
    expect(groups()).toContain("Pinned");
  });
  it("a card dropped on another group has that tag in its words, and Undo puts them back", async () => {
    await start();
    const before = stored("n_a").text;
    const { over } = await drag(cardIn("home", "n_a"), col("trip"));
    expect(over.defaultPrevented).toBe(true);
    expect(stored("n_a").text).toBe("Kitchen budget\nUnder what we said. #trip".replace(" #trip", "\n\n#trip"));
    expect(inCol("trip")).toEqual(["Kitchen budget", "Lisbon"]);
    expect(inCol("home")).toEqual([]);
    expect(at.toast).toHaveBeenCalledWith("Moved “Kitchen budget” to #trip", "Undo");
    await undo();
    expect(stored("n_a").text).toBe(before);
    expect(inCol("home")).toEqual(["Kitchen budget"]);
  });
  it("with Alt held it stays in the first group too", async () => {
    await start();
    await drag(cardIn("home", "n_a"), col("trip"), { altKey: true });
    expect(inCol("home")).toEqual(["Kitchen budget"]);
    expect(inCol("trip")).toContain("Kitchen budget");
    expect(at.toast).toHaveBeenCalledWith("Added #trip to “Kitchen budget”", "Undo");
  });
  it("Alt+Shift and an arrow bring the card with the keyboard to the group beside it, and the keyboard goes along", async () => {
    await start();
    await focus(cardIn("home", "n_a"));
    const e = await key(cardIn("home", "n_a"), "ArrowRight", { altKey: true, shiftKey: true }); await tick(30);
    expect(e.defaultPrevented).toBe(true);
    expect(stored("n_a").text).toMatch(/#studio$/);
    expect(document.activeElement?.closest("[data-group]")?.getAttribute("data-group")).toBe("studio");
    expect(here()).toBe("n_a");
    await key(document.activeElement, "ArrowRight");
    expect(here()).toBe("n_b");
  });
  it("the button of a card moves it by a press, to a tag that has no group here too", async () => {
    at.fake.store.set("cards:groups", { groups: ["home", "trip"] });
    await start();
    expect(names()).toEqual(["home", "trip"]);
    expect(host.querySelector(".tboard-aside")?.textContent).toContain("2 notes are not in any group");
    await press(col("home").querySelector("[data-move]"));
    await press(row("More tags…"));
    await press(row("#studio"));
    expect(stored("n_a").text).toMatch(/#studio$/);
    expect(inCol("home")).toEqual([]);
  });
  it("a note that cannot take the tag stays where it was, and says why", async () => {
    put("n_code", "Snippet\n```\nopen", 10);
    await start();
    await drag(cardIn("", "n_code"), col("home"));
    expect(inCol("")).toContain("Snippet");
    expect(at.toastError).toHaveBeenCalledWith(expect.stringMatching(/block of code/));
  });
  it("one that was written on since: Undo gives its tag back and keeps the new words", async () => {
    await start();
    await drag(cardIn("home", "n_a"), col("trip"));
    const n = stored("n_a");
    at.fake.store.set("note:n_a", { ...n, text: n.text.replace("Kitchen", "New kitchen"), updatedAt: n.updatedAt + 5 });
    await undo();
    expect(stored("n_a").text).toBe("New kitchen budget\nUnder what we said.\n\n#home");
  });
});

describe("the groups of the board", () => {
  it("a note is added in a group with its tag, one after another", async () => {
    await start();
    await press(button("New note in #trip"));
    const area = col("trip").querySelector<HTMLTextAreaElement>("textarea");
    expect(document.activeElement).toBe(area);
    await act(async () => { if (area) { area.value = "Book the ferry"; area.dispatchEvent(new InputEvent("input", { bubbles: true })); } });
    await key(area ?? null, "Enter"); await tick(30);
    expect(inCol("trip")).toContain("Book the ferry");
    expect([...at.fake.store.values()].some((n) => (n as Note)?.text === "Book the ferry\n\n#trip")).toBe(true);
    expect(area?.value).toBe("");
    await key(area ?? null, "Escape");
    expect(col("trip").querySelector("textarea")).toBeNull();
  });
  it("one is made for a new tag, moved, hidden and kept; its notes are not touched", async () => {
    await start();
    await press(button(/^Add a group/));
    const field = document.querySelector<HTMLInputElement>(".tboard-pick input");
    await act(async () => { if (field) { field.value = "Next Steps"; field.dispatchEvent(new InputEvent("input", { bubbles: true })); } });
    await press([...document.querySelectorAll(".tboard-pick-row")].find((r) => r.textContent === "New group #next-steps"));
    expect(names()).toEqual(["", "home", "studio", "trip", "next-steps"]);
    await press(button("More for #next-steps"));
    await press(row("Move left"));
    expect(names()).toEqual(["", "home", "studio", "next-steps", "trip"]);
    await press(button("More for #home"));
    await press(row("Hide this group"));
    expect(names()).toEqual(["", "studio", "next-steps", "trip"]);
    expect(at.fake.store.get("cards:groups")).toEqual({ groups: ["", "studio", "next-steps", "trip"] });
    expect(stored("n_a").text).toContain("#home");
  });
  it("its heading is dragged to another place", async () => {
    await start();
    const head = col("trip").querySelector<HTMLElement>(".tboard-head");
    if (head) await drag(head, col(""), {});
    // Past the middle of a group nothing is laid out for: after it.
    expect(names()).toEqual(["", "trip", "home", "studio"]);
  });
  it("a filter leaves out the groups it empties, and opening a note and coming back lands on the same card", async () => {
    await start();
    await press([...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("#trip")));
    expect(names()).toEqual(["trip"]);
    expect(host.querySelector(".tboard-aside")).toBeNull();
    await press(cardIn("trip", "n_b"));
    expect(box()?.value).toContain("Lisbon");
    await press(button("Back to notes"));
    expect(names()).toEqual(["trip"]);
    expect(here()).toBe("n_b");
  });
});
