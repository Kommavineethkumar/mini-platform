// Several events at once: what moving, copying or deleting them writes (pickPlan.ts).
import { describe, expect, it } from "vitest";
import { expandEvents, type Occurrence, type ScheduleEvent } from "../src/model";
import { between, daysOn, planCopies, planDelete, planMove, reach, type Row } from "../src/pickPlan";

const me = { id: "u1", name: "Mia" }, ana = { id: "u2", name: "Ana" };
const at = (day: number, hour = 0) => new Date(2024, 1, day, hour).getTime();
const row = (id: string, o: Partial<ScheduleEvent> = {}, more: Partial<Row> = {}): Row => ({ id, seq: 7, private: false, readOnly: false, value: { title: id, kind: "meeting", start: at(6, 10), end: at(6, 11), host: me, attendees: [], ...o }, ...more });
const rows = [row("a"), row("b", { start: at(8, 15), end: at(8, 16) }, { private: true }), row("s", { repeat: "daily", start: at(5, 9), end: at(5, 10) }), row("w", { start: at(7), end: at(8) }), row("x", { host: ana }, { readOnly: true })];
const all = expandEvents(rows, { start: at(5), end: at(12) });
const pick = (...ids: string[]): Occurrence[] => ids.map((id) => all.find((o) => o.id === id)!);
let n = 0;
const newId = () => `n${++n}`;

describe("moving", () => {
  it("keeps the hours and the days between, each in its own room, over the version that was seen", () => {
    const p = planMove(pick("a", "me:b", "w"), rows, 7, newId);
    expect(p.changes.map((c) => [c.id, c.private, c.ifSeq, c.after?.start, c.after?.end])).toEqual([["a", false, 7, at(13, 10), at(13, 11)], ["b", true, 7, at(15, 15), at(15, 16)], ["w", false, 7, at(14), at(15)]]);
    expect([p.made, p.cannot]).toEqual([[], []]);
  });
  it("takes chosen dates out of a series in one change, and each is an event by itself", () => {
    n = 0;
    const p = planMove(pick("s@2024-02-06", "s@2024-02-08"), rows, 1, newId);
    expect(p.changes.map((c) => c.id)).toEqual(["s", "n1", "n2"]);
    expect(p.changes[0]).toMatchObject({ before: rows[2]!.value, after: { repeat: "daily", skipped: ["2024-02-06", "2024-02-08"] }, ifSeq: 7 });
    expect(p.changes[1]).toMatchObject({ before: null, ifSeq: 0, after: { title: "s", start: at(7, 9), end: at(7, 10) } });
    expect(p.changes[1]!.after).not.toHaveProperty("repeat");
    expect(p.made.map((m) => [m.from.day, m.id])).toEqual([["2024-02-06", "n1"], ["2024-02-08", "n2"]]);
  });
  it("leaves what is not this person's to change, and says so", () => {
    const p = planMove(pick("a", "x"), rows, 1, newId);
    expect(p.changes.map((c) => c.id)).toEqual(["a"]);
    expect(p.cannot).toEqual(["“x” is not yours to change."]);
  });
});
it("deleting takes away single events and only the chosen dates of a series", () => {
  const p = planDelete(pick("a", "s@2024-02-07"), rows);
  expect(p.changes.map((c) => [c.id, c.after === null, c.after?.skipped])).toEqual([["a", true, undefined], ["s", false, ["2024-02-07"]]]);
});
it("copies are single events that this person hosts, with the others only when asked", () => {
  const o = { me, goes: (own: boolean) => (own ? "me" as const : "everyone" as const), allMine: false, newId };
  const shared = expandEvents([row("t", { host: ana, attendees: [me], repeat: "weekly", about: { app: "dev.mini.x", task: "1", title: "t" } })], { start: at(5), end: at(12) });
  const [quiet, kept] = [planCopies(shared, 7, { ...o, keep: false }), planCopies(shared, 7, { ...o, keep: true })];
  expect(quiet.asks[0]).toMatchObject({ own: false, value: { host: me, attendees: [], start: at(13, 10) } });
  expect(quiet.asks[0]!.value).not.toHaveProperty("repeat");
  expect(quiet.asks[0]!.value).not.toHaveProperty("about");
  expect(kept.asks[0]!.value.attendees).toEqual([ana]);
  expect(planCopies(shared, 7, { ...o, goes: () => null, keep: false })).toMatchObject({ asks: [], cannot: ["“t” cannot be added here right now."] });
});
it("a press with Shift takes everything between, and the first one sets how far they go", () => {
  expect(between(all, "a", "w").sort()).toEqual(["a", "w", "x"]);
  expect(between(all, "gone", "w")).toEqual(["w"]);
  expect(daysOn(pick("me:b", "a"), at(20))).toBe(14);
  expect(reach(pick("me:b", "a"), 1)).toEqual({ first: at(7), last: at(9) });
});
