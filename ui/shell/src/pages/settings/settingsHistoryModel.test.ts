import { describe, expect, it } from "vitest";
import { EMPTY_HISTORY, KEEP_CHANGES, KEEP_DAYS, SAME_CHANGE_MS, byDay, narrowTo, readHistory, takeIn, type History, type Seen } from "./settingsHistoryModel";

const DAY = 86_400_000, T = Date.UTC(2026, 11, 20, 12);
const see = (value: Seen["value"], o: Partial<Seen> = {}): Seen => ({ value, shown: value === true ? "On" : value === false ? "Off" : String(value), title: "Theme", section: "appearance", row: "theme", ...o });
const then = (...steps: [Record<string, Seen>, number][]): History => steps.reduce((h, [now, at]) => takeIn(h, now, at), EMPTY_HISTORY);

describe("what is noted", () => {
  it("only looks the first time, then notes what differs", () => {
    const h = then([{ theme: see("system") }, T], [{ theme: see("dark") }, T + DAY]);
    expect(h.list).toEqual([expect.objectContaining({ id: "theme", at: T + DAY, from: "system", to: "dark", was: "system", now: "dark" })]);
  });
  it("keeps what it knew of a setting it cannot see now", () => {
    const h = then([{ theme: see("dark"), voice: see(true) }, T], [{ theme: see("dark") }, T + DAY], [{ theme: see("dark"), voice: see(true) }, T + 2 * DAY]);
    expect(h.list).toEqual([]);
  });
  it("counts a slider dragged as one change, and one taken straight back as none", () => {
    const base = then([{ rate: see(1) }, T]);
    const dragged = takeIn(takeIn(base, { rate: see(1.2) }, T + 9000), { rate: see(1.5) }, T + 10_000);
    expect(dragged.list).toEqual([expect.objectContaining({ from: 1, to: 1.5 })]);
    expect(takeIn(dragged, { rate: see(1) }, T + 11_000).list).toEqual([]);
    expect(takeIn(dragged, { rate: see(1) }, T + 10_001 + SAME_CHANGE_MS).list).toHaveLength(2);
  });
  it("says when a change was only noticed", () => {
    expect(takeIn(then([{ theme: see("system") }, T]), { theme: see("dark") }, T + DAY, true).list[0]).toMatchObject({ noticed: true });
  });
  it("forgets old ones, and never holds more than its share", () => {
    let h = then([{ theme: see("a") }, T], [{ theme: see("b") }, T + 1000]);
    expect(takeIn(h, { theme: see("b") }, T + (KEEP_DAYS + 1) * DAY).list).toEqual([]);
    for (let i = 0; i < KEEP_CHANGES + 20; i++) h = takeIn(h, { theme: see(`v${i}`) }, T + DAY + i * (SAME_CHANGE_MS + 1));
    expect(h.list).toHaveLength(KEEP_CHANGES);
  });
});

describe("what was kept", () => {
  it("comes back as it was, without anything malformed", () => {
    const h = then([{ theme: see("system") }, T], [{ theme: see("dark") }, T + DAY]);
    expect(readHistory(JSON.stringify(h))).toEqual(h);
    expect(readHistory("{")).toEqual(EMPTY_HISTORY);
    expect(readHistory(JSON.stringify({ seen: { a: { value: {} } }, list: [{ key: "x" }, ...h.list] })).list).toEqual(h.list);
  });
});

describe("reading the list", () => {
  const h = then([{ theme: see("system"), "app:x/y": see(false, { title: "Wrap lines", section: "", app: "x" }) }, T], [{ theme: see("dark") }, T + DAY], [{ "app:x/y": see(true, { title: "Wrap lines", section: "", app: "x" }) }, T + 2 * DAY]);
  const place = (c: { app?: string }) => (c.app ? "Editor" : "Appearance");
  it("narrows by part and by words", () => {
    expect(narrowTo(h.list, "app:x", "", place).map((c) => c.title)).toEqual(["Wrap lines"]);
    expect(narrowTo(h.list, "appearance", "", place).map((c) => c.title)).toEqual(["Theme"]);
    expect(narrowTo(h.list, "", "editor on", place).map((c) => c.title)).toEqual(["Wrap lines"]);
    expect(narrowTo(h.list, "", "nothing", place)).toEqual([]);
  });
  it("is in days, newest first", () => { expect(byDay(h.list).map((d) => d.changes.map((c) => c.title))).toEqual([["Wrap lines"], ["Theme"]]); });
});
