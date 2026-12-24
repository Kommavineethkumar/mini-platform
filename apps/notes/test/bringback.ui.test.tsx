// @vitest-environment happy-dom
// Bring a note back later (labs) in the Notes view: off, on and flipped while open; the sheet; the day it comes back, at midnight
// too; Done, Later and Undo; the view of what waits; Trash; two windows; notes older than the list; a shared note.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Row = { id: string; text: string; title: string; kind: string; pinned: boolean; createdAt: number; updatedAt: number; trashedAt?: number };
const db = vi.hoisted(() => ({ list: [] as Row[] }));
const apiMocks = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), restore: vi.fn(), trash: vi.fn(async () => [] as unknown[]), revisions: vi.fn(async () => []), restoreRevision: vi.fn() }));
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, context: { workspace: "local:ws_1" }, on: new Map<string, Set<(v: unknown) => void>>(), store: new Map<string, unknown>(), fail: "", toastError: vi.fn(), prefix: vi.fn() }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", () => {
  const guard = (op: string, ws?: string) => { if (ws !== undefined && ws !== sdk.context.workspace) throw new Error("storage.kv workspace changed"); if (sdk.fail === op) throw new Error("The disk is full."); };
  const k = (key: string) => `${sdk.context.workspace}|${key}`;
  const changed = (key: string) => { for (const fn of [...(sdk.on.get("storage.changed") ?? [])]) fn({ workspace: sdk.context.workspace, key }); };
  const kv = {
    get: async (key: string, ws?: string) => { guard("get", ws); return structuredClone(sdk.store.get(k(key))); },
    getMany: async (keys: string[], ws?: string) => { guard("get", ws); return Object.fromEntries(keys.filter((x) => sdk.store.has(k(x))).map((x) => [x, structuredClone(sdk.store.get(k(x)))])); },
    getPrefix: async (prefix: string, _n: number, ws?: string) => { sdk.prefix(prefix); guard("get", ws); return [...sdk.store].filter(([x]) => x.startsWith(k(prefix))).map(([key, value]) => ({ key: key.slice(k("").length), value: structuredClone(value) })); },
    list: async () => [],
    set: async (key: string, value: unknown, ws?: string) => { guard("write", ws); sdk.store.set(k(key), structuredClone(value)); changed(key); },
    delete: async (key: string, ws?: string) => { guard("write", ws); sdk.store.delete(k(key)); changed(key); },
    compareExchange: async (key: string, was: unknown, next: unknown, ws?: string) => {
      guard("write", ws);
      if (JSON.stringify(sdk.store.get(k(key))) !== JSON.stringify(was)) return false;
      if (next === undefined) sdk.store.delete(k(key)); else sdk.store.set(k(key), structuredClone(next));
      changed(key); return true;
    },
  };
  return { mini: {
    get context() { return sdk.context; }, get settings() { return sdk.settings; }, view: { params: {}, slot: "pane" }, kv,
    on: (name: string, fn: (v: unknown) => void) => { const s = sdk.on.get(name) ?? new Set(); s.add(fn); sdk.on.set(name, s); return () => s.delete(fn); },
    handle: () => () => {}, sidebar: { on: () => () => {} }, ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: sdk.toastError, openView: vi.fn() }, updateSettings: vi.fn(),
  } };
});
import { mini } from "@mini/sdk";
import { App } from "../src/App";
import { addDays, dayOf, longDay } from "../src/bringback/model";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
const settle = async (n = 14) => { for (let i = 0; i < n; i++) await act(async () => { await Promise.resolve(); }); };
const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(4); };
const NOW = new Date(2026, 11, 24, 15, 0), TODAY = "2026-12-24";
const note = (id: string, text: string, updatedAt: number, more: Partial<Row> = {}): Row => ({ id, text, title: text.split("\n")[0]?.replace(/^# /, "") ?? "", kind: "note", pinned: false, createdAt: 1, updatedAt, ...more });
const day = (n: number) => addDays(TODAY, n);
const put = (id: string, on: string, why?: string, setAt = 1) => sdk.store.set(`local:ws_1|back:${id}`, { id, day: on, setAt, ...(why ? { why } : {}) });
const stored = (id: string) => sdk.store.get(`local:ws_1|back:${id}`) as { day: string; why?: string } | undefined;
const heard = async (key: string) => { await act(async () => { for (const fn of [...(sdk.on.get("storage.changed") ?? [])]) fn({ workspace: "local:ws_1", key }); }); await later(400); };
const start = async (on = true) => { sdk.settings = on ? { labsBringBack: true } : {}; await act(async () => { render(<App />, host); }); await settle(); await later(50); };
const flip = async (on: boolean) => { sdk.settings = { labsBringBack: on }; await act(async () => { for (const fn of [...(sdk.on.get("settings") ?? [])]) fn(sdk.settings); }); await settle(); await later(50); };
const must = <T,>(x: T | null | undefined, what = "it"): T => { if (x == null) throw new Error(`missing ${what}`); return x; };
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const named = (words: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === words);
const press = async (el: HTMLElement | null | undefined, what?: string) => { await act(async () => { const e = must(el, what); e.focus(); e.click(); }); await settle(6); await later(20); };
const group = () => host.querySelector<HTMLElement>(".back-today");
const titles = (root: ParentNode | null) => [...(root?.querySelectorAll(".item .title") ?? [])].map((t) => t.textContent);
const strip = () => host.querySelector<HTMLElement>(".back-strip");
const openNote = (title: string) => press([...host.querySelectorAll<HTMLElement>(".list .item")].find((i) => i.querySelector(".title")?.textContent === title), title);
const more = async (row: string) => { await press(host.querySelector<HTMLElement>('.editor .bar [aria-label="More"]')); return all('[role="menuitem"]').find((b) => b.textContent?.startsWith(row)); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const fill = async (label: string, value: string) => { const id = must([...document.querySelectorAll("label")].find((l) => l.textContent === label), label).getAttribute("for"); const el = document.getElementById(id ?? "") as HTMLInputElement; await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(3); };
const primary = () => must(dialog()?.querySelector<HTMLButtonElement>(".btn.primary"), "the button");

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.clearAllMocks();
  sdk.store.clear(); sdk.on.clear(); sdk.fail = ""; sdk.context = { workspace: "local:ws_1" };
  db.list = [note("n_rent", "# Studio rent\n\nPaid on the 1st.", 5), note("n_tax", "# Tax letter\n\nIn the blue folder.", 4), note("n_pin", "# House rules\n\nShoes off.", 3, { pinned: true }), note("n_trip", "# Lisbon in spring\n\n- [ ] Trains", 2)];
  apiMocks.list.mockImplementation(async () => db.list.filter((n) => !n.trashedAt).slice(0, 200));
  apiMocks.get.mockImplementation(async (id: string) => must(db.list.find((n) => n.id === id)));
  for (const n of db.list) sdk.store.set(`local:ws_1|note:${n.id}`, n);
});
afterEach(async () => { await act(async () => { render(null, host); }); vi.useRealTimers(); });

describe("the switch", () => {
  it("off: reads nothing, draws nothing and is not in More", async () => {
    put("n_rent", TODAY);
    await start(false);
    await openNote("Studio rent");
    expect(group()).toBeNull(); expect(strip()).toBeNull();
    expect(sdk.prefix.mock.calls.some(([p]) => String(p).startsWith("back"))).toBe(false);
    expect(await more("Bring back…")).toBeUndefined();
  });
  it("flipped while open: the group and the line come and go", async () => {
    put("n_rent", TODAY, "Ask about the price");
    await start(false);
    await openNote("Studio rent");
    await flip(true);
    expect(titles(group())).toEqual(["Studio rent"]);
    expect(strip()?.textContent).toContain("Back today: Ask about the price");
    await flip(false);
    expect(group()).toBeNull(); expect(strip()).toBeNull();
  });
});

describe("Bring back…", () => {
  it("shows four near days with their dates, keeps the day and the reason, and leaves the note itself alone", async () => {
    await start(); await openNote("Studio rent");
    await press(await more("Bring back…"));
    const tiles = [...must(dialog()).querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(tiles.map((t) => t.querySelector(".back-name")?.textContent)).toEqual(["Tomorrow", "Monday", "In a week", "In a month"]);
    expect(tiles[1]?.querySelector(".back-date")?.textContent).toMatch(/28/);
    expect(document.activeElement).toBe(tiles[0]);
    expect(primary().textContent).toBe("Bring back tomorrow");
    await press(tiles[1]);
    await fill("Why, if you like", "  Ask about  the price ");
    expect(primary().textContent).toBe(`Bring back on ${longDay(day(4), TODAY)}`);
    await press(primary());
    expect(dialog()).toBeNull();
    expect(stored("n_rent")).toMatchObject({ day: "2026-12-28", why: "Ask about the price" });
    expect(strip()?.textContent).toContain(`Back on ${longDay(day(4), TODAY)}: Ask about the price`);
    expect(apiMocks.update).not.toHaveBeenCalled();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
    expect(host.querySelector('.item[data-row="n_rent"] .back-mark')?.textContent).toContain("28");
  });
  it("takes a day in words, says which day it is, and waits while it is not one", async () => {
    await start(); await openNote("Tax letter"); await press(await more("Bring back…"));
    await fill("Or another day", "in 3 weeks");
    expect(dialog()?.querySelector(".back-read")?.textContent).toContain("in 3 weeks");
    expect(dialog()?.querySelector('[role="radio"][aria-checked="true"]')).toBeNull();
    await fill("Or another day", "bananas");
    expect(primary().disabled).toBe(true);
    expect(dialog()?.textContent).toContain("Try “Friday”");
    await fill("Or another day", "1 March 2020");
    expect(dialog()?.textContent).toContain("That day has passed.");
    await fill("Or another day", "12 march");
    await press(primary());
    expect(stored("n_tax")).toMatchObject({ day: "2027-03-12" });
    expect(stored("n_tax")).not.toHaveProperty("why");
  });
  it("Change starts from the day it has, Done takes it away and Undo puts it back", async () => {
    put("n_rent", "2027-03-12", "The lease");
    await start(); await openNote("Studio rent");
    await press(named("Change", must(strip())));
    expect((dialog()?.querySelector(".back-other input[type=text]") as HTMLInputElement).value).toContain("2027");
    expect(primary().textContent).toContain("12");
    await press([...must(dialog()).querySelectorAll<HTMLElement>('[role="radio"]')][2]); await press(primary());
    expect(stored("n_rent")).toMatchObject({ day: "2026-12-31", why: "The lease" });
    await press(named("Done", must(strip())));
    expect(stored("n_rent")).toBeUndefined();
    expect(strip()?.textContent).toContain("It will not come back.".replace("It", "This note"));
    expect(document.activeElement?.textContent).toBe("Undo");
    await later(60_000);
    await press(named("Undo", must(strip())));
    expect(stored("n_rent")).toMatchObject({ day: "2026-12-31", why: "The lease" });
    await press(named("Done", must(strip()))); await openNote("Tax letter"); await openNote("Studio rent");
    expect(strip()).toBeNull();
  });
  it("says so when it cannot be kept, and keeps the sheet", async () => {
    await start(); await openNote("Studio rent"); await press(await more("Bring back…"));
    sdk.fail = "write";
    await press(primary());
    expect(dialog()?.textContent).toContain("The disk is full.");
    sdk.fail = "";
    await press(primary());
    expect(dialog()).toBeNull(); expect(stored("n_rent")?.day).toBe(day(1));
  });
});

describe("Back today", () => {
  it("stands first with its reason, today's before older ones, and a note is in the list once", async () => {
    put("n_tax", day(-3)); put("n_rent", TODAY, "Ask about the price"); put("n_pin", TODAY, undefined, 9);
    await start();
    expect(titles(group())).toEqual(["House rules", "Studio rent", "Tax letter"]);
    expect(host.querySelector(".list .scroll")?.firstElementChild).toBe(group());
    expect(group()?.textContent).toContain("Ask about the price"); expect(group()?.textContent).toContain("Since");
    expect(titles(host.querySelector(".list"))).toEqual(["House rules", "Studio rent", "Tax letter", "Lisbon in spring"]);
    expect([...host.querySelectorAll(".sec")].map((h) => h.textContent)).toEqual(["Back today", "Notes"]);
  });
  it("Done and Later by row, each with Undo, and the line goes after a while but never from under the keyboard", async () => {
    put("n_rent", TODAY, "Ask"); put("n_tax", day(-1));
    await start();
    await press(named("Done: Studio rent"));
    expect(stored("n_rent")).toBeUndefined();
    expect(titles(group())).toEqual(["Tax letter"]);
    expect(group()?.querySelector(".back-did")?.textContent).toContain("Done");
    expect(titles(host)).toContain("Studio rent");
    expect(document.activeElement?.textContent).toContain("Undo");
    await later(20_000);
    expect(group()?.querySelector(".back-did")).not.toBeNull();
    await press(document.activeElement as HTMLElement);
    expect(stored("n_rent")).toMatchObject({ day: TODAY, why: "Ask" });
    expect((document.activeElement as HTMLElement).dataset.row).toBe("n_rent");
    await press(named("Later: Tax letter"));
    const items = all('[role="menuitem"]');
    expect(items.map((i) => i.textContent)).toEqual([expect.stringMatching(/^Tomorrow, .*25/), expect.stringMatching(/^Monday, .*28/), expect.stringMatching(/^In a week, .*31/), "Pick a day…"]);
    await press(items[1]);
    expect(stored("n_tax")?.day).toBe("2026-12-28");
    (document.activeElement as HTMLElement).blur();
    await later(12_000);
    expect(group()?.querySelector(".back-did")).toBeNull();
    expect(titles(group())).toEqual(["Studio rent"]);
  });
  it("Pick a day… keeps the reason and has Undo in the row's place", async () => {
    put("n_rent", TODAY, "Ask");
    await start();
    await press(named("Later: Studio rent")); await press(all('[role="menuitem"]')[3]);
    await fill("Or another day", "2 February"); await press(primary());
    expect(stored("n_rent")).toMatchObject({ day: "2027-02-02", why: "Ask" });
    await press(group()?.querySelector<HTMLElement>(".back-undo"));
    expect(stored("n_rent")).toMatchObject({ day: TODAY, why: "Ask" });
  });
  it("comes at midnight while Notes is open, and when the day has turned while the computer slept", async () => {
    put("n_rent", day(1)); put("n_tax", day(3));
    await start();
    expect(group()).toBeNull();
    await later(8 * 3_600_000 + 59 * 60_000);
    expect(group()).toBeNull();
    await later(61_000);
    expect(titles(group())).toEqual(["Studio rent"]);
    vi.setSystemTime(new Date(2026, 11, 27, 8, 0));
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle();
    expect(titles(group())).toEqual(["Tax letter", "Studio rent"]);
  });
  it("folds after five, and shows the rest in place", async () => {
    db.list = Array.from({ length: 9 }, (_, i) => note(`n_${i}`, `Note ${i}`, i)); for (let i = 0; i < 9; i++) put(`n_${i}`, day(-i));
    await start();
    expect(titles(host.querySelector(".list"))).toHaveLength(5);
    await press(named("Show 4 more"));
    expect(titles(group())).toHaveLength(9);
    expect((document.activeElement as HTMLElement).dataset.row).toBe("n_5");
  });
  it("follows the filters and stays out of a search and of Trash", async () => {
    db.list.push(note("n_tag", "Call Maya #studio", 1)); put("n_tag", TODAY); put("n_rent", TODAY);
    await start();
    await press([...host.querySelectorAll<HTMLElement>(".tags button")].find((b) => b.textContent?.startsWith("#studio")));
    expect(titles(group())).toEqual(["Call Maya #studio"]);
    await press(host.querySelector<HTMLElement>(".trash-open"));
    expect(group()).toBeNull();
  });
});

describe("Coming back", () => {
  it("is offered only when something waits, and lists it by day", async () => {
    await start();
    expect([...host.querySelectorAll(".quick button")].some((b) => b.textContent?.includes("Coming back"))).toBe(false);
    put("n_tax", day(1)); put("n_rent", day(4), "Ask"); put("n_trip", day(4), undefined, 9); put("n_pin", TODAY);
    await heard("back:n_tax");
    const chip = must([...host.querySelectorAll<HTMLElement>(".quick button")].find((b) => b.textContent?.includes("Coming back")));
    expect(chip.textContent).toContain("3");
    await press(chip);
    const view = must(host.querySelector<HTMLElement>(".back-waiting"));
    expect([...view.querySelectorAll("h2")].map((h) => h.textContent?.replace(/(Tomorrow).*/, "$1"))).toEqual(["Tomorrow", longDay(day(4), TODAY)]);
    expect(titles(host.querySelector(".list"))).toEqual(["Tax letter", "Studio rent", "Lisbon in spring"]);
    await openNote("Studio rent");
    expect(strip()?.textContent).toContain("Ask");
    expect(host.querySelector('.back-waiting [data-row="n_rent"]')?.getAttribute("aria-current")).toBe("true");
    for (let i = 0; i < 3; i++) { await openNote(must(titles(host.querySelector(".back-waiting"))[0])); await press(named("Done", must(strip()))); }
    expect(host.textContent).toContain("Nothing is waiting");
    await press(named("Show all notes"));
    expect(titles(host.querySelector(".list"))).toHaveLength(4);
  });
});

describe("the notes behind it", () => {
  it("a note older than the 200 listed is there, one in Trash is not but keeps its day, one gone for good loses it", async () => {
    db.list = Array.from({ length: 230 }, (_, i) => note(`n_${i}`, `Note ${i}`, 1000 - i));
    for (const n of db.list) sdk.store.set(`local:ws_1|note:${n.id}`, n);
    sdk.store.set("local:ws_1|note:n_225", { ...db.list[225], trashedAt: 5 });
    put("n_220", TODAY, "Old one"); put("n_225", TODAY); put("n_gone", TODAY); put("n_221", day(2));
    await start();
    expect(titles(group())).toEqual(["Note 220"]);
    expect(stored("n_225")).toBeDefined(); expect(stored("n_gone")).toBeUndefined();
    expect(host.querySelector(".quick")?.textContent).toContain("Coming back1");
    sdk.store.set("local:ws_1|note:n_225", db.list[225]);
    await heard("note:n_225");
    expect(titles(group())).toContain("Note 225");
  });
  it("another window's change shows here, and is never written over unseen", async () => {
    put("n_rent", TODAY);
    await start();
    put("n_rent", day(9), "From the other window", 77);
    await press(named("Done: Studio rent"));
    expect(stored("n_rent")).toMatchObject({ day: day(9), why: "From the other window" });
    expect(sdk.toastError).toHaveBeenCalledWith(expect.stringContaining("another window"));
    expect(group()).toBeNull();
    await openNote("Studio rent"); await press(named("Change", must(strip())));
    put("n_rent", day(2), undefined, 99);
    await press(primary());
    expect(dialog()?.textContent).toContain("Another window changed this"); expect(stored("n_rent")?.day).toBe(day(2));
    await press(primary());
    expect(stored("n_rent")?.day).toBe(day(9));
  });
  it("a done in another window ends the Undo here", async () => {
    sdk.store.set("local:ws_1|note:n_odd", { id: "n_odd", text: 5 }); put("n_odd", day(1));
    put("n_rent", TODAY); await start(); expect(stored("n_odd")).toBeDefined(); await press(named("Later: Studio rent")); await press(all('[role="menuitem"]')[0]);
    expect(group()?.querySelector(".back-undo")).not.toBeNull();
    await act(async () => { await mini.kv.delete("back:n_rent"); }); await later(100);
    expect(group()).toBeNull();
  });
  it("storage that cannot be read, or holds nonsense, leaves the list as it always is", async () => {
    sdk.store.set("local:ws_1|back:n_rent", { id: "n_rent", day: "someday" }); sdk.store.set("local:ws_1|back:n_tax", { id: "n_pin", day: TODAY });
    await start(); expect(group()).toBeNull();
    sdk.fail = "get"; await heard("back:n_rent"); expect(titles(host.querySelector(".list"))).toHaveLength(4);
  });
});
