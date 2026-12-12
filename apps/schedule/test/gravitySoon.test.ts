// Gravity (labs): what Schedule tells the shell about the events on now or soon. Only the pages their join link and notes
// point to (origin and path), only for events on now or starting within 15 minutes, at most three, soonest first. Pure.
import { describe, expect, it } from "vitest";
import { GRAVITY_COMMAND, GRAVITY_SOON, gravityLab, linkedPages, soonOf, soonTeller, watchGravity } from "../src/gravitySoon";
import type { ScheduleEvent, Stored } from "../src/model";

const at = (hour: number, minute = 0, day = 9) => new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(14, 55);
const me = { id: "u1", name: "Vin" };
const event = (title: string, start: number, minutes: number, extra: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title, kind: "meeting", start, end: start + minutes * 60_000, host: me, attendees: [], ...extra });
const stored = (id: string, value: ScheduleEvent, priv = false): Stored => ({ id, value, private: priv, readOnly: false });

describe("the pages an event points to", () => {
  it("are origin and path, each once, in the order written", () => {
    expect(linkedPages("See https://www.Elastic.co/guide/bulk/?x=1#top and (https://docs.example/a/b). Then https://elastic.co/guide/bulk again, mailto:x@y.z")).toEqual([
      "https://elastic.co/guide/bulk", "https://docs.example/a/b",
    ]);
  });
});

describe("the events told", () => {
  it("are on now or start within 15 minutes, soonest first, with the join link's page first", () => {
    const events = [
      stored("a", event("Later", at(15, 20), 30, { notes: "https://a.example/later" })),
      stored("b", event("Review", at(15), 30, { link: "https://meet.example/room?pw=1", notes: "Read https://elastic.co/guide/bulk first" })),
      stored("c", event("Standup", at(14, 45), 15, { notes: "https://board.example/sprint" }), true),
      stored("d", event("Over", at(14), 30, { notes: "https://a.example/over" })),
      stored("e", event("No links", at(15), 30, { notes: "Just words" })),
    ];
    expect(soonOf(events, NOW)).toEqual([
      { id: "me:c", title: "Standup", start: at(14, 45), end: at(15), pages: ["https://board.example/sprint"] },
      { id: "b", title: "Review", start: at(15), end: at(15, 30), pages: ["https://meet.example/room", "https://elastic.co/guide/bulk"] },
    ]);
  });

  it("include today's occurrence of a series, by its own id", () => {
    const series = stored("s", event("Weekly sync", at(15, 5, 2), 30, { repeat: "weekly", notes: "https://a.example/sync" }));
    expect(soonOf([series], NOW).map((e) => [e.id, e.start])).toEqual([["s@2026-12-09", at(15, 5)]]);
  });

  it("are at most three", () => {
    const events = ["a", "b", "c", "d"].map((id, i) => stored(id, event(id, at(15, i), 30, { notes: `https://a.example/${id}` })));
    expect(soonOf(events, NOW).map((e) => e.id)).toEqual(["a", "b", "c"]);
  });
});

describe("telling the shell", () => {
  it("posts only when what it would say changed", () => {
    const got: unknown[] = [];
    const tell = soonTeller((m) => got.push(m));
    tell([]);
    const one = [{ id: "b", title: "Review", start: 1, end: 2, pages: ["https://a.example"] }];
    tell(one); tell([...one]);
    tell([]);
    expect(got).toEqual([{ type: GRAVITY_SOON, events: one }, { type: GRAVITY_SOON, events: [] }]);
  });

  it("follows the shell's word on the switch", () => {
    let fn: ((c: { name: string; args?: unknown }) => void) | undefined;
    const stop = watchGravity({ on: ((_: string, cb: typeof fn) => { fn = cb; return () => { fn = undefined; }; }) as never });
    fn?.({ name: GRAVITY_COMMAND, args: { on: true } });
    expect(gravityLab.on).toBe(true);
    fn?.({ name: "other", args: { on: false } });
    expect(gravityLab.on).toBe(true);
    fn?.({ name: GRAVITY_COMMAND, args: {} });
    expect(gravityLab.on).toBe(false);
    stop();
  });
});
