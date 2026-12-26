// @vitest-environment happy-dom
// The Journal in the Notes view: opening and making a past day, moods, the keyboard on the calendar, and what is left alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number };
const mocks = vi.hoisted(() => ({
  db: [] as { id: string; text: string; title: string; pinned: boolean; createdAt: number; updatedAt: number }[],
  kv: new Map<string, unknown>(),
  kvGet: vi.fn(),
  settings: {} as Record<string, unknown>,
  settingsCbs: new Set<(s: Record<string, unknown>) => void>(),
  api: { list: vi.fn(), get: vi.fn(), update: vi.fn(), create: vi.fn(), search: vi.fn(async () => []), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => []), revisions: vi.fn(async () => []), restoreRevision: vi.fn() },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, get settings() { return mocks.settings; }, view: { params: {}, slot: "pane" },
    kv: { get: mocks.kvGet, set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, list: async () => [] },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => { if (name !== "settings") return () => {}; mocks.settingsCbs.add(cb); return () => mocks.settingsCbs.delete(cb); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() }, updateSettings: vi.fn(),
  },
}));
import { App } from "../src/App";
import { DAY_KEY, dayOf, dayTitle } from "../src/today/model";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const tick = async (n = 14) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const back = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return dayOf(d); };
const TODAY = back(0), YESTERDAY = back(1), BEFORE = back(2);
const add = (id: string, text: string, updatedAt: number): Row => ({ id, text, title: text.split("\n")[0] ?? "", pinned: false, createdAt: 1, updatedAt });
const textOf = (id: string) => mocks.db.find((n) => n.id === id)?.text;
const journalWay = () => host.querySelector<HTMLButtonElement>(".journal-way button");
const page = () => host.querySelector<HTMLElement>(".journal-page");
const cell = (day: string) => host.querySelector<HTMLButtonElement>(`[data-day="${day}"]`);
const within = (name: string) => [...(page()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const LONG_AGO = (() => { const d = new Date(); return dayOf(new Date(d.getFullYear() - 1, 4, 14, 12)); })();
const start = async (on = true) => { mocks.settings = on ? { labsToday: true } : {}; await act(async () => { render(<App />, host); }); await tick(); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const box = (): HTMLTextAreaElement => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no note is open"); return ta; };
const OLD = `Yesterday\n\n- [x] Post\n- [ ] Milk\n- [ ] Bread`;
const T = `${dayTitle(TODAY)}\n\n`;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.kv.clear();
  mocks.kvGet.mockImplementation(async (k: string) => structuredClone(mocks.kv.get(k) ?? null));
  mocks.db = [add("n_old", OLD, 5), add("n_first", "The day before\nx", 4), add("n_x", "Other", 3)];
  mocks.kv.set(DAY_KEY, { notes: { [YESTERDAY]: "n_old", [BEFORE]: "n_first" } });
  mocks.api.list.mockImplementation(async () => [...mocks.db].sort((a, b) => b.updatedAt - a.updatedAt));
  mocks.api.get.mockImplementation(async (id: string) => { const n = mocks.db.find((x) => x.id === id); if (!n) throw new Error(`No note with id ${id}`); return n; });
  mocks.api.create.mockImplementation(async (text: string) => { const n = add(`n_new${mocks.db.length}`, text, 50); mocks.db.push(n); return { id: n.id, note: n }; });
  mocks.api.update.mockImplementation(async (id: string, patch: { text?: string }, _ws: unknown, expected?: number) => {
    const n = mocks.db.find((x) => x.id === id);
    if (!n) throw new Error(`No note with id ${id}`);
    if (expected !== undefined && expected !== n.updatedAt) throw new Error("That note changed since, so it was left as it is.");
    const next = { ...n, ...patch, updatedAt: n.updatedAt + 100 };
    mocks.db = mocks.db.map((x) => (x.id === id ? next : x));
    return next;
  });
});
afterEach(() => { render(null, host); });


/** To LONG_AGO, through the year. */
const toLongAgo = async () => {
  await press(within("Year")); await press(within("Previous year"));
  await press([...host.querySelectorAll(".year-month")].find((b) => b.getAttribute("aria-label")?.startsWith("May")));
  await press(cell(LONG_AGO));
};

it("off: no way in", async () => { await start(false); expect(journalWay()).toBeNull(); });

it("shows a day whose title was changed, opens its note as it is, and comes back to the Journal", async () => {
  await start(); await press(journalWay());
  if (!cell(YESTERDAY)) await press(within("Previous month"));
  expect(cell(YESTERDAY)?.getAttribute("aria-label")).toContain("words");
  await press(cell(YESTERDAY));
  expect(page()?.querySelector(".day-card")?.textContent).toContain("Milk");
  await press(within("Open note"));
  expect(box().value).toBe(OLD);
  expect(mocks.api.update).not.toHaveBeenCalled();
  await press(journalWay());
  expect(page()).not.toBeNull();
});

it("starts a day long past once, keeps which note it is, and opens that one the next time", async () => {
  await start(); await press(journalWay()); await toLongAgo();
  await press(within("Write about this day"));
  expect(box().value).toBe(`${dayTitle(LONG_AGO)}\n\n`);
  expect((mocks.kv.get(DAY_KEY) as { notes: Record<string, string> }).notes).toMatchObject({ [YESTERDAY]: "n_old", [LONG_AGO]: expect.any(String) });
  // The Journal is where it was left.
  await press(journalWay());
  expect(cell(LONG_AGO)?.closest("td")?.getAttribute("aria-selected")).toBe("true");
  await press(within("Go on writing"));
  expect(mocks.api.create).toHaveBeenCalledTimes(1);
});

it("keeps a mood in the day's note, and gives the note back as it was when it is taken away", async () => {
  await start(); await press(journalWay());
  if (!cell(YESTERDAY)) await press(within("Previous month"));
  await press(cell(YESTERDAY));
  await press(within("Good"));
  expect(textOf("n_old")).toBe(OLD.replace("\n\n", "\n\nMood: Good\n\n"));
  expect(within("Good")?.getAttribute("aria-pressed")).toBe("true");
  await press(within("Good"));
  expect(textOf("n_old")).toBe(OLD);
});

it("makes no second note for a day when which note it has could not be read", async () => {
  await start(); await press(journalWay()); await toLongAgo();
  mocks.kvGet.mockRejectedValue(new Error("Can't reach Mini right now."));
  await press(within("Write about this day"));
  expect(mocks.api.create).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Can't reach Mini right now.");
});

it("walks the days with the keyboard, into the month before, and not past today", async () => {
  await start(); await press(journalWay());
  const key = async (name: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await tick(); };
  cell(TODAY)?.focus();
  await key("ArrowRight");
  expect((document.activeElement as HTMLElement).dataset.day).toBe(TODAY);
  await key("ArrowLeft");
  expect((document.activeElement as HTMLElement).dataset.day).toBe(YESTERDAY);
  await key("PageUp");
  expect((document.activeElement as HTMLElement).dataset.day?.slice(0, 7)).not.toBe(YESTERDAY.slice(0, 7));
  expect(host.querySelectorAll('.cal [tabindex="0"]').length).toBe(1);
});
