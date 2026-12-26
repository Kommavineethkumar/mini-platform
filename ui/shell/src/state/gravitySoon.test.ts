// @vitest-environment happy-dom
// Gravity (lab `labs.gravity`): the calendar as a relevance signal. The `gravity.soon` message from Schedule is checked
// before it is kept, the shell checks the time again itself, and only sunk tabs whose page an event on now or soon links to
// are offered, never a private or redacted one. Pure.
import { afterEach, describe, expect, it } from "vitest";
import { parseGravitySoon } from "./gravitySoonMsg";
import { clearSoonEvents, eventsNow, resurfaceOfEvents, scheduleSoon, soonEvents, soonWhen, type SoonEvent } from "./gravitySoon";
import { resurfaceSentence } from "./gravityResurface";
import type { SbEntry } from "./sidebarModel";

const MIN = 60_000;
const T = Date.UTC(2026, 11, 9, 14, 55);
const tab = (id: string, url: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id, kind: "tab", title: id, url, ...extra });
const ev = (id: string, startIn: number, pages: string[], minutes = 30): SoonEvent => ({ id, title: `Event ${id}`, start: T + startIn * MIN, end: T + (startIn + minutes) * MIN, pages });

afterEach(() => clearSoonEvents());

describe("the gravity.soon message", () => {
  it("keeps ids, titles, times and web pages only", () => {
    const m = parseGravitySoon({ events: [
      { id: "ev_1@2026-12-09", title: "  Audit\nreview ", start: T, end: T + MIN, pages: ["https://elastic.co/bulk", "mailto:a@b.c", "javascript:alert(1)", "https://elastic.co/bulk"], notes: "secret" },
      { id: "bad id", title: "x", start: T, end: T + MIN, pages: ["https://a.example"] },
      { id: "ev_2", title: "", start: T, end: T + MIN, pages: ["https://a.example"] },
      { id: "ev_3", title: "Ends first", start: T, end: T, pages: ["https://a.example"] },
      { id: "ev_4", title: "No pages", start: T, end: T + MIN, pages: [] },
    ] });
    expect(m).toEqual({ type: "gravity.soon", events: [{ id: "ev_1@2026-12-09", title: "Audit review", start: T, end: T + MIN, pages: ["https://elastic.co/bulk"] }] });
  });

  it("is not one without a list, and reads at most three events", () => {
    expect(parseGravitySoon({ events: null })).toBeNull();
    const many = Array.from({ length: 6 }, (_, i) => ({ id: `e${i}`, title: "T", start: T, end: T + MIN, pages: ["https://a.example"] }));
    expect(parseGravitySoon({ events: many })?.events.map((e) => e.id)).toEqual(["e0", "e1", "e2"]);
  });
});

describe("what the shell keeps", () => {
  it("keeps pages as a tab's address compares, per frame, and forgets a frame told nothing", () => {
    scheduleSoon("s1", [ev("a", 5, ["https://www.Elastic.co/guide/bulk/?x=1#top"])]);
    expect(soonEvents.value.get("s1")?.[0]?.pages).toEqual(["https://elastic.co/guide/bulk"]);
    scheduleSoon("s1", []);
    expect(soonEvents.value.size).toBe(0);
  });

  it("checks the time again: on now or within 15 minutes, from frames still there, soonest first, each once", () => {
    scheduleSoon("s1", [ev("later", 20, ["https://a.example"]), ev("soon", 10, ["https://a.example"]), ev("now", -5, ["https://a.example"]), ev("over", -40, ["https://a.example"])]);
    scheduleSoon("s2", [ev("soon", 10, ["https://a.example"])]);
    scheduleSoon("gone", [ev("other", 1, ["https://a.example"])]);
    expect(eventsNow(T, (id) => id !== "gone").map((e) => e.id)).toEqual(["now", "soon"]);
  });

  it("says when", () => {
    expect(soonWhen(ev("a", 5, []), T)).toBe("which starts in 5 min");
    expect(soonWhen({ start: T + 30_000, end: T + MIN }, T)).toBe("which starts in 1 min");
    expect(soonWhen(ev("a", -1, []), T)).toBe("which is on now");
  });
});

describe("the offer", () => {
  const bulk = tab("Bulk", "https://www.elastic.co/guide/bulk");
  const weather = tab("Weather", "https://weather.example/today");

  it("names the sunk tabs the soonest linking event points to, with why and when", () => {
    const events = [ev("x", 2, ["https://nothing.example"]), ev("a", 5, ["https://weather.example/today", "https://elastic.co/guide/bulk"])];
    const r = resurfaceOfEvents(events, [bulk, weather], T);
    expect(r?.about).toBe("Event a");
    expect(r?.rows.map((x) => [x.entry.id, x.why])).toEqual([["Weather", "linked in Event a"], ["Bulk", "linked in Event a"]]);
    expect(r && resurfaceSentence(r)).toBe("2 tabs that moved to Later are related to Event a, which starts in 5 min.");
    expect(r?.focus).toBeNull();
    expect(r?.id.startsWith("dev.mini.schedule\u001fa\u001f")).toBe(true);
  });

  it("never offers a private, redacted or non-tab row, and nothing without a match", () => {
    const events = [ev("a", 5, ["https://elastic.co/guide/bulk"])];
    expect(resurfaceOfEvents(events, [{ ...bulk, private: true }], T)).toBeNull();
    expect(resurfaceOfEvents(events, [{ ...bulk, redacted: true }], T)).toBeNull();
    expect(resurfaceOfEvents(events, [{ ...bulk, kind: "item" }], T)).toBeNull();
    expect(resurfaceOfEvents(events, [bulk], T, () => true)).toBeNull();
    expect(resurfaceOfEvents(events, [weather], T)).toBeNull();
    expect(resurfaceOfEvents([], [bulk], T)).toBeNull();
  });

  it("offers at most three tabs", () => {
    const tabs = ["a", "b", "c", "d"].map((id) => tab(id, `https://a.example/${id}`));
    const r = resurfaceOfEvents([ev("e", 1, tabs.map((t) => t.url ?? ""))], tabs, T);
    expect(r?.rows.length).toBe(3);
  });
});
