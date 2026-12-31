// @vitest-environment happy-dom
// A note for today (labs) in the Notes view: off, on and flipped while open; one note a day; bringing the last day's to-dos
// over and back, and what is left alone when a save fails or a note changed.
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
const start = async (on = true) => { mocks.settings = on ? { labsToday: true } : {}; await act(async () => { render(<App />, host); }); await tick(); };
const flip = async (on: boolean) => { mocks.settings = { labsToday: on }; await act(async () => { for (const cb of [...mocks.settingsCbs]) cb(mocks.settings); }); await tick(); };
const way = () => host.querySelector<HTMLButtonElement>(".day-way button");
const strip = () => host.querySelector<HTMLElement>(".day-strip");
const button = (name: string) => [...(strip()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); await tick(); };
const box = (): HTMLTextAreaElement => { const ta = host.querySelector<HTMLTextAreaElement>("textarea.body"); if (!ta) throw new Error("no note is open"); return ta; };
const type = async (text: string) => { const ta = box(); ta.value = text; await act(async () => { ta.dispatchEvent(new Event("input", { bubbles: true })); }); };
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

describe("the switch", () => {
  it("off: draws nothing new and reads no book of days", async () => {
    await start(false);
    await press(host.querySelector(".item"));
    expect(way()).toBeNull();
    expect(strip()).toBeNull();
    expect(mocks.kvGet.mock.calls.some(([k]) => k === DAY_KEY)).toBe(false);
  });

  it("flipped while a day's note is open: the row and the strip come and go, the words stay", async () => {
    await start(false);
    await press(host.querySelector(".item"));
    const ta = box();
    await type(`${OLD} and jam`);
    await flip(true);
    expect(way()).not.toBeNull();
    expect(strip()?.textContent).toContain("Yesterday");
    await flip(false);
    expect(way()).toBeNull();
    expect(strip()).toBeNull();
    expect(box()).toBe(ta);
    expect(ta.value).toBe(`${OLD} and jam`);
  });
});

describe("the arrows of a long library, which lists only its newest notes", () => {
  it("pass over a day whose note is in Trash, and still reach an older one that is not listed", async () => {
    const older = add("n_first", "The day before\nx", 4);
    mocks.db = [add("n_day", `${T}x`, 9000), ...Array.from({ length: 199 }, (_, i) => add(`n_${i}`, `Note ${i}`, 8000 - i))];
    mocks.kv.set(DAY_KEY, { notes: { [TODAY]: "n_day", [YESTERDAY]: "n_old", [BEFORE]: "n_first" } });
    mocks.api.get.mockImplementation(async (id: string) => { const n = [...mocks.db, older].find((x) => x.id === id); if (!n) throw new Error("That note is in Trash, so it can't be read. Restore it first."); return n; });
    await start();
    await press(host.querySelector(".item"));
    expect(button("Previous day")?.title).toContain(dayTitle(BEFORE));
    expect(button("Previous day")?.disabled).toBe(false);
  });
});

describe("Today", () => {
  it("turns at midnight while Notes is open, on the row and on the note", async () => {
    vi.useFakeTimers();
    try {
      const at = new Date(2026, 2, 28, 23, 59, 40), day = (n: number) => dayOf(new Date(2026, 2, 28 + n));
      vi.setSystemTime(at);
      mocks.db = [add("n_day", `${dayTitle(day(0))}\n\n- [ ] Milk`, 5)];
      mocks.kv.set(DAY_KEY, { notes: { [day(0)]: "n_day" } });
      await start();
      await press(host.querySelector(".item"));
      expect(way()?.getAttribute("aria-current")).toBe("page");
      const before = way()?.textContent;
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(way()?.textContent).not.toBe(before);
      expect(way()?.getAttribute("aria-current")).toBeNull();
      expect(strip()?.textContent).toContain("Yesterday");
    } finally { vi.useRealTimers(); }
  });

  it("makes the note on the first press, keeps which one it is, and opens it again after that", async () => {
    await start();
    await press(way());
    expect(mocks.api.create).toHaveBeenCalledTimes(1);
    expect(box().value).toBe(T);
    const id = (mocks.kv.get(DAY_KEY) as { notes: Record<string, string> }).notes[TODAY];
    expect(textOf(id ?? "")).toBe(T);
    await type("Renamed\nwords");
    await press([...host.querySelectorAll(".item")].find((i) => i.textContent?.includes("Other")));
    await press(way());
    expect(box().value).toBe("Renamed\nwords");
    expect(mocks.api.create).toHaveBeenCalledTimes(1);
    expect(way()?.getAttribute("aria-current")).toBe("page");
  });

  it("finds a note already titled with the date when what was kept is lost", async () => {
    mocks.kv.clear();
    mocks.db.push(add("n_t", `${T}by hand`, 2));
    await start(); await press(way());
    expect(mocks.api.create).not.toHaveBeenCalled();
    expect(box().value).toBe(`${T}by hand`);
  });

  it("makes no second note when the first could not be read, and a new one when it is in Trash", async () => {
    mocks.kv.set(DAY_KEY, { notes: { [TODAY]: "n_t" } });
    await start();
    mocks.api.get.mockRejectedValueOnce(new Error("Can't reach Mini right now."));
    await press(way());
    expect(mocks.api.create).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Can't reach Mini right now.");
    mocks.api.get.mockRejectedValueOnce(new Error("That note is in Trash, so it can't be read."));
    await press(way());
    expect(mocks.api.create).toHaveBeenCalledTimes(1);
  });

  it("walks to the days either side", async () => {
    await start(); await press(way());
    await press(button("Previous day"));
    expect(box().value).toBe(OLD);
    await press(button("Previous day"));
    expect(box().value).toBe("The day before\nx");
    expect(button("Previous day")?.disabled).toBe(true);
    await press(button("Next day"));
    expect(box().value).toBe(OLD);
  });
});

describe("what the last day left open", () => {
  it("comes over in one press, is left as words there, and goes back with Undo", async () => {
    await start(); await press(way());
    expect(strip()?.textContent).toContain("2 to-dos left from yesterday");
    await press(button("Bring them here"));
    expect(box().value).toBe(`${T}- [ ] Milk\n- [ ] Bread\n`);
    expect(textOf("n_old")).toBe(`Yesterday\n\n- [x] Post\n- Milk (moved to [[${dayTitle(TODAY)}]])\n- Bread (moved to [[${dayTitle(TODAY)}]])`);
    expect(strip()?.textContent).toContain("Brought 2 to-dos here from yesterday.");
    await press(button("Undo"));
    expect(textOf("n_old")).toBe(OLD);
    expect(box().value).toBe(T);
  });

  it("keeps what was typed since when it is undone, and what was ticked stays", async () => {
    await start(); await press(way());
    await press(button("Bring them here"));
    await type(`${T}Hello\n- [x] Milk\n- [ ] Bread\n`);
    await press(button("Undo"));
    expect(box().value).toBe(`${T}Hello\n- [x] Milk\n`);
    expect(textOf("n_old")).toBe(`Yesterday\n\n- [x] Post\n- Milk (moved to [[${dayTitle(TODAY)}]])\n- [ ] Bread`);
    expect(strip()?.textContent).toContain("1 of them changed since, so it stays here.");
  });

  it("moves nothing when the earlier note cannot be saved", async () => {
    await start(); await press(way());
    mocks.api.update.mockImplementationOnce(mocks.api.update.getMockImplementation() ?? (async () => null)).mockRejectedValueOnce(new Error("Disk full"));
    await press(button("Bring them here"));
    expect(textOf("n_old")).toBe(OLD);
    expect(box().value).toBe(T);
    expect(strip()?.textContent).toContain("Nothing was moved. Disk full");
  });

  it("leaves the earlier note alone when today's cannot be saved", async () => {
    await start(); await press(way());
    mocks.api.update.mockRejectedValueOnce(new Error("Disk full"));
    await press(button("Bring them here"));
    expect(textOf("n_old")).toBe(OLD);
    expect(strip()?.textContent).toContain("were left there too");
  });

  it("Not now puts it away for the day", async () => {
    await start(); await press(way());
    await press(button("Not now"));
    expect(strip()?.textContent).not.toContain("left from");
    render(null, host);
    await start(); await press(way());
    expect(button("Bring them here")).toBeUndefined();
    expect((mocks.kv.get(DAY_KEY) as { notes: Record<string, string> }).notes[YESTERDAY]).toBe("n_old");
  });
});
