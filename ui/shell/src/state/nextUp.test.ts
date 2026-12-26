import { afterEach, describe, expect, it } from "vitest";
import { signal } from "@preact/signals";
import { readEvents } from "./dayGlance";
import { isPast, pickNextUp } from "./nextUp";
import { dealtWith, dropHabits, noteWentOff, waitsAgain, wentOff, type Went } from "./reminderWent";

const at = (h: number, m = 0) => new Date(2026, 11, 24, h, m).getTime();
const E = (id: string, title: string, start: string, end: string, more: object = {}) => ({ id, title, start: `2026-12-24T${start}`, end: `2026-12-24T${end}`, day: "2026-12-24", ...more });
const things = (now: number, ...events: object[]) => readEvents({ events }, "dev.mini.schedule", at(0), now).things;
const pick = (now: number, events: object[], went: Went[] = []) => { const n = pickNextUp(things(now, ...events), went, now); return n && (n.is === "event" ? n.title : n.went.text); };
const LINK = { link: "https://meet.test/x" };

describe("what is worth saying before anything is typed", () => {
  it("is an event from fifteen minutes before it starts, and once it has begun only one with a call", () => {
    const design = E("e", "Design", "11:00", "12:00"), call = E("c", "Call", "11:00", "12:00", LINK);
    expect(pick(at(10, 44), [design])).toBeNull();
    expect(pick(at(10, 45), [design])).toBe("Design");
    expect(pick(at(11, 1), [design])).toBeNull();
    expect(pick(at(11, 40), [call])).toBe("Call");
    expect(pick(at(12, 0), [call])).toBeNull();
  });
  it("is the one whose start is closest, and never one of the whole day, a busy block or somebody else's", () => {
    expect(pick(at(11, 50), [E("a", "Long", "11:00", "13:00", LINK), E("b", "Demo", "12:00", "12:30")])).toBe("Demo");
    expect(pick(at(11, 50), [E("a", "Fair", "00:00", "23:59", LINK), E("b", "Hidden", "12:00", "12:30", { busy: true }), E("c", "Theirs", "12:00", "12:30", { yours: false }), E("d", "Cut", "12:00", "12:30", { redacted: true })].slice(1))).toBeNull();
    const day = { id: "d", title: "Fair", start: "2026-12-24T00:00", end: "2026-12-25T00:00", day: "2026-12-24", ...LINK };
    expect(pick(at(11, 50), [day])).toBeNull();
  });
  it("shows the person's own Only me event, marked so that it is never kept or handed on", () => {
    const n = pickNextUp(things(at(10, 50), E("p", "Doctor", "11:00", "12:00", { private: true })), [], at(10, 50));
    expect(n).toMatchObject({ is: "event", title: "Doctor", hit: { facts: { private: true } } });
  });
  it("puts a missed reminder behind an event about to start, and before one that has been on for a while", () => {
    const mum = { text: "Call mum", at: at(9) }, went = [mum], call = [E("c", "Call", "11:00", "12:00", LINK)];
    expect(pick(at(10, 55), call, went)).toBe("Call");
    expect(pick(at(11, 30), call, went)).toBe("Call mum");
    expect(pick(at(9, 30), [], went)).toBe("Call mum");
    expect(pick(at(9) + 13 * 3_600_000, [], went)).toBeNull();
    expect(isPast({ is: "went", went: mum }, at(9) + 13 * 3_600_000)).toBe(true);
  });
});

describe("a reminder that came", () => {
  afterEach(() => { wentOff.value = []; });
  const said = () => wentOff.value.map((w) => w.text);
  const T0 = at(9);
  it("is dealt with when its notice is put away, and waits when the notice ran out or was never shown", async () => {
    const realNow = Date.now;
    try {
      let now = T0; Date.now = () => now;
      const notices = signal<{ id: number }[]>([{ id: 1 }, { id: 2 }]);
      noteWentOff({ text: "Read" }, 1, notices, T0); noteWentOff({ text: "Missed" }, 2, notices, T0); noteWentOff({ text: "Quiet" }, 3, notices, T0);
      now = T0 + 5_000; notices.value = [{ id: 2 }];
      now = T0 + 60_000; notices.value = [];
      expect(said()).toEqual(["Missed", "Quiet"]);
    } finally { Date.now = realNow; }
  });
  it("still waits when newer notices pushed its own away", () => {
    const notices = signal([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]);
    noteWentOff({ text: "Pushed" }, 1, notices);
    notices.value = [{ id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
    expect(said()).toEqual(["Pushed"]);
  });
  it("is listed once, and not at all when it comes every few hours by itself", () => {
    waitsAgain({ text: "Water", at: 1 }); waitsAgain({ text: "Water", at: 2 }); waitsAgain({ text: "Vitamins", at: 3 });
    expect(wentOff.value).toHaveLength(2);
    dropHabits({ reminders: [{ text: "Water", every: "2h" }, { text: "Vitamins", daily: "09:00" }] });
    expect(said()).toEqual(["Vitamins"]);
    dealtWith({ text: "Vitamins", at: 3 });
    expect(said()).toEqual([]);
  });
});
