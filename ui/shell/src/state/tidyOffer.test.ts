// @vitest-environment happy-dom
// The quiet "N tabs untouched for 3 days" offer above the loose tabs: the count is a pure function of the tabs' last-used
// times, and the snooze is a number kept on this device only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { SbEntry } from "./sidebarModel";
import {
  hydrateTidyOfferMin, parseTidyOfferMin, setTidyOfferMin, TIDY_OFFER_MIN_KEY, tidyOfferMin,
  snoozeTidyOffer, TIDY_OFFER_MIN, TIDY_OFFER_SNOOZE_MS, TIDY_UNTOUCHED_DAYS, TIDY_UNTOUCHED_MS,
  tidyOfferFor, tidyOfferHidden, tidyOfferUntil, TIDY_OFFER_KEY, untouchedTabs,
} from "./tidyOffer";

const B = "dev.mini.browser";
const DAY = 86_400_000;
const T = 1_800_000_000_000;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({
  appId: B, id, kind: "tab", title: `Page ${id}`, url: `https://news.example/${id}`, openedAt: T - 9 * DAY, lastActiveAt: T - 4 * DAY, ownerInstance: "b", ...extra,
});
const many = (n: number, extra: Partial<SbEntry> = {}) => Array.from({ length: n }, (_, i) => tab(`t${i}`, extra));

beforeEach(() => { localStorage.clear(); tidyOfferUntil.value = 0; tidyOfferMin.value = TIDY_OFFER_MIN; });
afterEach(() => { localStorage.clear(); tidyOfferUntil.value = 0; tidyOfferMin.value = TIDY_OFFER_MIN; vi.restoreAllMocks(); });

describe("the numbers", () => {
  it("says 10 tabs, 3 days and 7 days", () => {
    expect(TIDY_OFFER_MIN).toBe(10);
    expect(TIDY_UNTOUCHED_DAYS).toBe(3);
    expect(TIDY_UNTOUCHED_MS).toBe(3 * DAY);
    expect(TIDY_OFFER_SNOOZE_MS).toBe(7 * DAY);
  });
});

describe("untouchedTabs", () => {
  it("keeps the tabs last used at least 3 days ago", () => {
    const rows = [tab("a", { lastActiveAt: T - 3 * DAY }), tab("b", { lastActiveAt: T - 3 * DAY + 1 }), tab("c", { lastActiveAt: T - 30 * DAY })];
    expect(untouchedTabs(rows, T).map((e) => e.id)).toEqual(["a", "c"]);
  });
  it("uses the time it was opened when no last-used time is published", () => {
    expect(untouchedTabs([tab("a", { lastActiveAt: undefined, openedAt: T - 5 * DAY }), tab("b", { lastActiveAt: undefined, openedAt: T - DAY })], T).map((e) => e.id)).toEqual(["a"]);
  });
  it("leaves out a tab with no time, a zero time or a time in the future", () => {
    const rows = [tab("a", { lastActiveAt: undefined, openedAt: undefined }), tab("b", { lastActiveAt: 0, openedAt: undefined }), tab("c", { lastActiveAt: T + DAY }), tab("d", { lastActiveAt: Number.NaN, openedAt: undefined })];
    expect(untouchedTabs(rows, T)).toEqual([]);
  });
  it("leaves out tabs Tidy may not move: pinned, private, redacted, grouped, the agent's, and other apps' rows", () => {
    const rows = [
      tab("pin", { pinned: true }), tab("priv", { private: true }), tab("red", { redacted: true }), tab("grp", { group: { id: "g", title: "Mine" } }),
      tab("ag", { state: { agent: true } }), tab("note", { appId: "dev.mini.notes" }), tab("ok"),
    ];
    expect(untouchedTabs(rows, T).map((e) => e.id)).toEqual(["ok"]);
  });
  it("leaves out a tab that is open on screen, playing sound, sharing, asking for you, or snoozed", () => {
    const rows = [
      tab("on", { state: { active: true } }), tab("snd", { state: { audible: true } }), tab("shr", { state: { sharing: true } }),
      tab("ask", { state: { asks: true } }), tab("zz", { snoozedUntil: T + DAY }), tab("ok"),
    ];
    expect(untouchedTabs(rows, T).map((e) => e.id)).toEqual(["ok"]);
  });
});

describe("tidyOfferFor", () => {
  it("is null with nothing", () => { expect(tidyOfferFor([], T)).toBeNull(); });
  it("is null with 9 untouched tabs and the tabs with 10", () => {
    expect(tidyOfferFor(many(9), T)).toBeNull();
    expect(tidyOfferFor(many(10), T)?.length).toBe(10);
  });
  it("counts only the untouched tabs, not the loose tabs in use", () => {
    const rows = [...many(9), ...Array.from({ length: 20 }, (_, i) => tab(`n${i}`, { lastActiveAt: T - 1000 }))];
    expect(tidyOfferFor(rows, T)).toBeNull();
    expect(tidyOfferFor([...rows, tab("old")], T)?.map((e) => e.id)).toEqual([...many(9).map((e) => e.id), "old"]);
  });
  it("is null when the proposal would be empty: ten tabs that share no site and no words", () => {
    const odd = ["Zebra", "Kiwi", "Plum", "Mango", "Olive", "Quince", "Fig", "Lime", "Pear", "Date"].map((w, i) => tab(`w${i}`, { title: w, url: `https://s${i}.example/` }));
    expect(tidyOfferFor(odd, T)).toBeNull();
  });
  it("takes a lower number when one is given", () => {
    expect(tidyOfferFor(many(5, { url: "https://same.example/" }), T, 5)?.length).toBe(5);
  });
});

describe("the snooze", () => {
  it("is not snoozed on a fresh device", () => { expect(tidyOfferHidden(T)).toBe(false); });
  it("hides the offer for 7 days, then lets it back", () => {
    snoozeTidyOffer(T);
    expect(tidyOfferHidden(T + 1)).toBe(true);
    expect(tidyOfferHidden(T + TIDY_OFFER_SNOOZE_MS - 1)).toBe(true);
    expect(tidyOfferHidden(T + TIDY_OFFER_SNOOZE_MS)).toBe(false);
  });
  it("keeps the time on this device", () => {
    snoozeTidyOffer(T);
    expect(JSON.parse(localStorage.getItem(TIDY_OFFER_KEY) ?? "null")).toBe(T + TIDY_OFFER_SNOOZE_MS);
  });
  it("ignores a time more than 7 days ahead, which a clock set back would leave", () => {
    tidyOfferUntil.value = T + 30 * DAY;
    expect(tidyOfferHidden(T)).toBe(false);
  });
  it("survives storage that cannot be written", () => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new Error("full"); };
    try {
      snoozeTidyOffer(T);
      expect(tidyOfferHidden(T + 1)).toBe(true);
    } finally { Storage.prototype.setItem = real; }
  });
});

describe("the line's keyboard focus ring", () => {
  it("stays visible in forced colours, where shadows are dropped", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(`${process.cwd()}/src/frame/sidebar/tidy.css`, "utf8");
    expect(css).toMatch(/@media \(forced-colors: active\)\s*\{\s*\.tidy-offer button:focus-visible\s*\{[^}]*outline:[^}]*Highlight/);
  });
});

describe("the count the person chose (Settings › Tabs › More options)", () => {
  it("starts at 10 tabs", () => { expect(tidyOfferMin.value).toBe(10); });

  it("accepts Off and the three counts, and nothing else", () => {
    expect([0, 10, 20, 30].map(parseTidyOfferMin)).toEqual([0, 10, 20, 30]);
    for (const bad of [5, 15, -1, 10.5, "20", null, undefined, NaN, Infinity, {}, [10]]) expect(parseTidyOfferMin(bad)).toBeNull();
  });

  it("saves a choice on this device and in the core settings, once", () => {
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue(undefined as never);
    setTidyOfferMin(20);
    expect(tidyOfferMin.value).toBe(20);
    expect(JSON.parse(localStorage.getItem(TIDY_OFFER_MIN_KEY) ?? "null")).toBe(20);
    expect(save).toHaveBeenCalledWith({ "sidebar.tidyOfferMin": 20 });
    setTidyOfferMin(20);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("refuses a value that is not one of the choices", () => {
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue(undefined as never);
    setTidyOfferMin(15);
    expect(tidyOfferMin.value).toBe(10);
    expect(save).not.toHaveBeenCalled();
  });

  it("is read back from the core settings, flat or nested, and a bad value leaves the choice alone", () => {
    hydrateTidyOfferMin({ "sidebar.tidyOfferMin": 30 });
    expect(tidyOfferMin.value).toBe(30);
    hydrateTidyOfferMin({ sidebar: { tidyOfferMin: 0 } });
    expect(tidyOfferMin.value).toBe(0);
    hydrateTidyOfferMin({ "sidebar.tidyOfferMin": "lots" });
    hydrateTidyOfferMin(null);
    hydrateTidyOfferMin({});
    expect(tidyOfferMin.value).toBe(0);
  });

  it("starts from the choice kept on this device", async () => {
    localStorage.setItem(TIDY_OFFER_MIN_KEY, "20");
    vi.resetModules();
    const fresh = await import("./tidyOffer");
    expect(fresh.tidyOfferMin.value).toBe(20);
    localStorage.setItem(TIDY_OFFER_MIN_KEY, "\"x\"");
    vi.resetModules();
    expect((await import("./tidyOffer")).tidyOfferMin.value).toBe(10);
  });

  it("Off means no offer, however many tabs are untouched", () => {
    const rows = many(40);
    expect(tidyOfferFor(rows, T, 0)).toBeNull();
  });
});
