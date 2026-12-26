// @vitest-environment happy-dom
// The timeline of notes (labs, labsCards) as a person meets it: the view runs against the real worker on a storage in memory.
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
const start = async (settings: Record<string, unknown> = { labsCards: true }, cards = true) => {
  at.settings = settings;
  if (cards) at.fake.store.set("cards:view", { on: true, by: "day", as: "timeline" });
  await act(async () => { render(<App />, host); }); await tick();
};
const button = (name: string | RegExp, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => { const said = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? said === name : name.test(said); });
const press = async (el: Element | null | undefined, init: MouseEventInit = {}) => { expect(el).toBeTruthy(); await act(async () => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); }); await tick(); };
const key = async (el: Element | null, k: string, init: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }); await act(async () => { el?.dispatchEvent(e); }); await tick(); return e; };
const focus = async (el: HTMLElement) => { await act(async () => { el.focus(); el.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); }); };
const here = () => (document.activeElement as HTMLElement | null)?.dataset.row;
const box = () => host.querySelector<HTMLTextAreaElement>("textarea.body");

// The cards' code comes when they are first shown; here it is there already.
beforeAll(async () => { await import("../src/cards/CardGrid"); });
beforeEach(() => {
  vi.clearAllMocks();
  at.fake = fakeCtx(); at.collab = undefined; at.reads = []; at.before = undefined; at.listFails = false;
  put("n_pin", "Studio\n- [x] Proofs\n- [ ] Frames\n- [ ] Van #studio", 9 * DAY, { pinned: true });
  put("n_a", "Kitchen budget\nUnder what we said. #home", 0);
  put("n_b", "Lisbon\n\n> Tram early\n\n#trip", 1000);
  put("n_c", "Old map\n#trip", 400 * DAY, { kind: "clip", createdAt: Date.now() - 401 * DAY });
});
afterEach(async () => { render(null, host); await tick(2); });


const days = () => [...host.querySelectorAll<HTMLElement>(".cards-group")].map((g) => ({ name: g.querySelector(".tl-day .cards-name, .tl-day .sr-only")?.textContent, notes: [...g.querySelectorAll(".note-card .title")].map((t) => t.textContent), quiet: g.querySelector(".tl-quiet")?.textContent }));
const slider = () => host.querySelector<HTMLElement>('.tl-bars[role="slider"]');
const layout = (name: string) => [...document.querySelectorAll('[aria-label="Show as"] button')].find((b) => b.textContent === name);

describe("the timeline", () => {
  it("is chosen beside the grid and the board, shows the notes day by day, and is remembered", async () => {
    at.fake.store.set("cards:view", { on: true, by: "tag" });
    await start({ labsCards: true }, false);
    await press(button(/^Arrange the cards/));
    await press(layout("Timeline"));
    expect(at.fake.store.get("cards:view")).toMatchObject({ on: true, by: "tag", as: "timeline" });
    expect(days().map((d) => d.notes)).toEqual([["Kitchen budget", "Lisbon"], ["Studio"], ["Old map"]]);
    expect(days()[0]?.name).toBe("Today");
    expect(days()[2]?.quiet).toMatch(/^Nothing for 1[23] months$/);
    // A pinned note stands on its day; how they are grouped is not asked, and the days are by one of two times.
    expect([...document.querySelectorAll(".cards-picks legend")].map((l) => l.textContent)).toEqual(["By the day they were"]);
    expect([...document.querySelectorAll(".cards-picks label")].map((l) => l.textContent)).toEqual(["Last changed", "Made"]);
    expect(button(/^Arrange the cards/)?.getAttribute("aria-label")).toBe("Arrange the cards, now on a timeline");
    await press(layout("Grid"));
    expect(slider()).toBeNull();
  });
  it("has a strip of all the time there is, which says where the page is and goes elsewhere", async () => {
    await start();
    expect(host.querySelectorAll(".tl-bars > i").length).toBeGreaterThan(50);
    expect(Number(slider()?.getAttribute("aria-valuemax"))).toBe(host.querySelectorAll(".tl-bars > i").length - 1);
    expect(slider()?.getAttribute("aria-valuetext")).toMatch(/, 2 notes$/);
    const scroller = host.querySelector<HTMLElement>(".cards-wide > .scroll");
    const e = await key(slider(), "Home");
    expect(e.defaultPrevented).toBe(true);
    expect(scroller?.scrollTop).toBeGreaterThan(100);
    await act(async () => { scroller?.dispatchEvent(new Event("scroll")); await new Promise((r) => setTimeout(r, 40)); });
    expect(slider()?.getAttribute("aria-valuetext")).toMatch(/, 1 note$/);
  });
  it("walks from card to card with the arrows, opens one, and comes back to it", async () => {
    await start();
    const card = (id: string) => { const el = host.querySelector<HTMLElement>(`.note-card[data-row="${id}"]`); if (!el) throw new Error(`no ${id}`); return el; };
    await focus(card("n_a"));
    await key(card("n_a"), "ArrowDown");
    expect(here()).toBe("n_pin");
    await press(card("n_pin"));
    expect(box()?.value).toContain("Proofs");
    await press(button("Back to notes"));
    expect(here()).toBe("n_pin");
  });
  it("keeps a search and a filter on the days they belong to", async () => {
    await start();
    const input = host.querySelector<HTMLInputElement>(".list-head input");
    if (!input) throw new Error("no search");
    await act(async () => { input.value = "trip"; input.dispatchEvent(new InputEvent("input", { bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 220)); });
    await tick(20);
    expect(days().map((d) => d.notes)).toEqual([["Lisbon"], ["Old map"]]);
  });
});
