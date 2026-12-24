import { describe, expect, it } from "vitest";
import { timeOfDay } from "../src/core/format";
import { inShort, nextUp, saidByTile } from "../src/core/nextUp";
import type { Instance, WidgetData } from "../src/core/types";

const at = (h: number, m = 0, day = 5) => new Date(2026, 0, day, h, m).getTime(), NOW = at(9);
const open = { app: "dev.mini.schedule", view: "main", params: { eventId: "e1" } };
const data = (items: { title: string; time?: unknown }[], o: Partial<WidgetData> = {}) => ({ kind: "timeline", updatedAt: NOW, items: items.map((i) => ({ ...i, open })), ...o }) as WidgetData;

describe("what comes next today", () => {
  it("says the next event with its time and how long until then, and opens that event", () => {
    expect(nextUp(data([{ title: "Planning", time: at(14) }, { title: "Review", time: at(9, 35) }]), NOW)).toEqual({ when: "Next", title: "Review", at: `${timeOfDay(at(9, 35))}, in 35 min`, open, soon: true });
  });
  it("says what is still to come before what is on, and what is on when nothing follows it", () => {
    expect(nextUp(data([{ title: "Offsite", time: at(8, 0, 4) }, { title: "Review", time: at(11) }]), NOW)).toMatchObject({ title: "Review", soon: false });
    expect(nextUp(data([{ title: "Offsite", time: at(8) }, { title: "Dentist", time: at(9, 30, 6) }]), NOW)).toEqual({ when: "Now", title: "Offsite", open, soon: true });
  });
  it("says nothing with nothing more today, with old data, or with rows it cannot read", () => {
    expect(nextUp(data([{ title: "Dentist", time: at(9, 30, 6) }]), NOW)).toBeNull();
    expect(nextUp(data([{ title: "Review", time: at(10) }], { updatedAt: at(8, 40) }), NOW)).toBeNull();
    expect(nextUp(data([{ title: "Review" }, { title: "", time: at(10) }]), NOW)).toBeNull();
    expect(nextUp(undefined, NOW)).toBeNull();
  });
  it("offers Join only while Schedule offers it", () => {
    const join = { id: "schedule.event.join.v1", label: "Join", input: { id: "e1" } };
    expect(nextUp(data([{ title: "Review", time: at(9, 2) }], { actions: [{ id: "schedule.event.type.v1", label: "Add" }, join] }), NOW)?.join).toEqual(join);
  });
  it("counts in minutes and hours", () => {
    expect([inShort(1), inShort(60 * 60_000), inShort(125 * 60_000)]).toEqual(["in 1 min", "in 1 h", "in 2 h 5 min"]);
  });
  it("keeps quiet beside a tile that says the same", () => {
    const item = (ref: Instance["ref"]): Instance => ({ id: "x", size: "m", ref });
    expect(saidByTile({ items: [item({ t: "builtin", id: "greeting" }), item({ t: "app", app: "dev.mini.schedule", widget: "days" })] })).toBe(false);
    expect(saidByTile({ items: [item({ t: "app", app: "dev.mini.schedule", widget: "next" })] })).toBe(true);
    expect(saidByTile({ items: [item({ t: "builtin", id: "today" })] })).toBe(true);
  });
});
