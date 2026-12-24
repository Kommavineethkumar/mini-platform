import { describe, expect, it } from "vitest";
import { AHEAD_MAX, LEAD_MS, leadTimes, pickAhead, soonBack } from "./loadAhead";
import type { Tab } from "./types";

const NOW = new Date(2026, 11, 28, 8, 59, 30).getTime(), NINE = NOW + 30_000;
const tab = (id: string, over: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id, pinned: false, private: false, agent: false, lastActive: 0, ...over });

describe("pages loaded before they are looked at", () => {
  it("are the snoozed ones that are due within a minute", () => {
    const list = [tab("due", { snoozedUntil: NINE }), tab("later", { snoozedUntil: NINE + LEAD_MS }), tab("open"), tab("past", { snoozedUntil: NOW - 1 })];
    expect(soonBack(list, NOW).map((t) => t.id)).toEqual(["due"]);
    expect(leadTimes(list, NOW)).toEqual([NINE]); // only what is still to come: "due" is being looked at now
  });
  it("are at most three, pinned and lately used first, however many are due at once", () => {
    const thirty = Array.from({ length: 30 }, (_, i) => tab(`t${i}`, { lastActive: i, pinned: i === 4 }));
    expect(pickAhead(thirty, 0)).toEqual(["t4", "t29", "t28"]);
    expect(pickAhead(thirty, 2)).toEqual(["t4"]);
    expect(pickAhead(thirty, AHEAD_MAX + 1)).toEqual([]);
  });
  it("are never private, an agent's, asleep or Mini's own", () => {
    expect(pickAhead([tab("p", { private: true }), tab("g", { agent: true }), tab("s", { sleeping: true }), tab("m", { url: "mini://newtab" })], 0)).toEqual([]);
  });
});
