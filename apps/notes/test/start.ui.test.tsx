// @vitest-environment happy-dom
// The start page (beside the list while no note is open) as a person meets it: the view runs against the real worker on a storage in memory.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const day = (by: number) => { const d = new Date(); d.setDate(d.getDate() + by); return iso(d); };
const put = (id: string, text: string, ago: number, more: Partial<Note> = {}) => at.fake.store.set(`note:${id}`, { id, text, pinned: false, createdAt: Date.now() - ago, updatedAt: Date.now() - ago, ...more });
const start = async (settings: Record<string, unknown> = {}) => {
  at.settings = settings;
  await act(async () => { render(<App />, host); }); await tick();
};
const press = async (el: Element | null | undefined, init: MouseEventInit = {}) => { expect(el).toBeTruthy(); await act(async () => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); }); await tick(); };
const box = () => host.querySelector<HTMLTextAreaElement>("textarea.body");

beforeEach(() => {
  vi.clearAllMocks();
  at.fake = fakeCtx(); at.collab = undefined; at.reads = []; at.before = undefined; at.listFails = false;
  put("n_a", `Kitchen budget\n- [ ] Pay the tiler ${day(-2)}\n- [ ] Order oak boards ${day(0)}\n- [ ] Some day, a new lamp\n- [ ] Ring Noor ${day(40)}`, 60_000, { look: { icon: "🍳", cover: "gradient:dawn" } });
  put("n_b", "Lisbon\n\nTram early, then the tiles.\n\n#trip", 5 * 60_000);
  put("n_pin", "House rules\nWater the lemon tree.", 9 * DAY, { pinned: true, look: { cover: "color:blue" } });
  put("n_c", "Old map", 40 * DAY);
});
afterEach(async () => { render(null, host); await tick(2); });



const page = () => host.querySelector<HTMLElement>(".start");
const part = (name: string) => [...host.querySelectorAll<HTMLElement>(".start section")].find((s) => s.querySelector("h3")?.textContent === name);
const words = (root: Element | undefined, sel: string) => [...(root?.querySelectorAll(sel) ?? [])].map((e) => e.textContent);

describe("the start page", () => {
  it("has the note to carry on with, the few before it, and the pinned ones with their covers", async () => {
    await start();
    expect(page()?.textContent).toContain("Capture a thought");
    const on = part("Carry on");
    expect(on?.querySelector(".start-lead-title")?.textContent).toBe("🍳Kitchen budget");
    expect(on?.querySelector(".look-cover")?.getAttribute("data-cover")).toBe("gradient:dawn");
    expect(words(on, ".start-rows .start-title")).toEqual(["Lisbon", "Old map"]);
    expect(words(part("Pinned"), ".start-title")).toEqual(["House rules"]);
    expect(part("Today’s page")).toBeUndefined();
    await press(on?.querySelector(".start-lead"));
    expect(box()?.value).toContain("# Kitchen budget".slice(2));
    expect(page()).toBeNull();
  });
  it("shows what is due, ticks it in its note, and lets a slip be taken back", async () => {
    await start();
    const due = () => part("To-dos due");
    expect(words(due(), ".start-todo")).toEqual(["Order oak boards", "Pay the tiler"]);
    expect(words(due(), ".start-when")[0]).toBe("Today");
    const tickBox = () => due()?.querySelector<HTMLInputElement>("li input");
    await act(async () => { tickBox()?.click(); }); await tick(30);
    expect((at.fake.store.get("note:n_a") as Note).text).toContain("- [x] Order oak boards");
    expect(words(due(), ".start-todo")).toHaveLength(2);
    expect(due()?.querySelector("li")?.hasAttribute("data-done")).toBe(true);
    await act(async () => { tickBox()?.click(); }); await tick(30);
    expect((at.fake.store.get("note:n_a") as Note).text).toContain("- [ ] Order oak boards");
    await press(due()?.querySelectorAll("li button")[1]);
    expect(box()?.value).toContain("Pay the tiler");
  });
  it("starts a note from its field, and is there again when that one is left", async () => {
    await start();
    await press(host.querySelector(".start-field"));
    expect(box()?.value).toBe("");
    expect(page()).toBeNull();
  });
  it("has today's page with the journal on: a question to begin with, and what was written on this day before", async () => {
    const lastYear = new Date(); lastYear.setFullYear(lastYear.getFullYear() - 1);
    const key0 = iso(lastYear);
    put("n_day", "A day last year\n\nFirst snow on the roofs.", 365 * DAY);
    at.fake.store.set("today.notes", { notes: { [key0]: "n_day" } });
    await start({ labsToday: true });
    const today = part("Today’s page");
    expect(today?.querySelector(".start-ask")?.textContent).toMatch(/Write a few lines about today$/);
    expect(today?.textContent).toContain("First snow on the roofs.");
    await press(today?.querySelector(".start-today")); await tick(30);
    expect(box()?.value).toContain("**");
  });
});
