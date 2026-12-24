// "Hear my day": what is said of today, from answers that are not trusted, and what is left out of it.
import { describe, expect, it } from "vitest";
import { dayDoc, dayLines, type DayAnswers } from "../src/core/myDay";

const NOW = new Date(2026, 11, 24, 9, 30).getTime();
const clock = (h: number, m = 0) => new Date(2026, 11, 24, h, m).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const ev = (h: number, to: number, o: Record<string, unknown> = {}) => ({ id: `e${h}`, title: "Standup", start: `2026-12-24T${String(h).padStart(2, "0")}:00`, end: `2026-12-24T${String(to).padStart(2, "0")}:00`, day: "2026-12-24", ...o });
const board = (tasks: unknown[]) => ({ board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks });
const all: DayAnswers = {
  schedule: { got: { events: [ev(14, 15, { title: "Plan the week.", people: ["Ana", "Sam"] }), ev(9, 10), ev(8, 9, { title: "Over" }), ev(16, 17, { id: undefined, title: "A private event", busy: true }), ev(11, 12, { title: "Not mine", yours: false })] } },
  teamboard: { got: board([{ id: "t2", title: "Pay the baker", due: "2026-12-22", columnId: "todo" }, { id: "t1", title: "Send the report", due: "2026-12-24", columnId: "todo" }, { id: "t3", title: "Done one", due: "2026-12-24", columnId: "done" }, { id: "t4", title: "Later", due: "2026-12-30", columnId: "todo" }, { id: "t5", title: "The bot's", due: "2026-12-24", columnId: "todo", assignee: "bot:u/b" }]) },
  focus: { got: { status: "active", remainingSeconds: 725, session: { title: "Write the plan" } } },
  checkin: { got: { glance: { text: "No check-in yet today" } } },
};

describe("a day with something in it", () => {
  const lines = dayLines(all, NOW);
  it("says what is still to come in order, then what is due, focus and the check-in, in plain sentences", () => {
    expect(lines.map((l) => l.text)).toEqual([
      expect.stringMatching(/^It is .*24.*\. Still to come: 3 events, 1 task due and 1 past its date\.$/),
      `On now, until ${clock(10)}: “Standup”.`,
      `At ${clock(14)}: “Plan the week”, with Ana and Sam, until ${clock(15)}.`,
      `At ${clock(16)}: an event only you can see, until ${clock(17)}.`,
      "Due today: “Send the report”.",
      expect.stringMatching(/^Was due .*22.*: “Pay the baker”\.$/),
      "You are in a focus block, “Write the plan”, with 13 minutes left.",
      "You have not written today’s check-in yet.",
    ]);
  });
  it("opens each thing itself, and names no private title", () => {
    expect(lines.map((l) => l.open?.params ?? null)).toEqual([null, { eventId: "e9", day: "2026-12-24" }, { eventId: "e14", day: "2026-12-24" }, null, { task: "t1" }, { task: "t2" }, null, null]);
    expect(lines[7]?.open).toEqual({ app: "dev.mini.checkin", view: "main", fromDay: true });
  });
  it("is one sentence for each line, without the marks a voice might spell out", () => {
    const doc = dayDoc(lines);
    expect(doc.sentences).toHaveLength(lines.length);
    expect(doc.sentences[4]).toEqual({ text: "Due today: “Send the report”.", say: "Due today: Send the report." });
  });
});

describe("what is missing", () => {
  it("is empty without any of the apps, and says nothing of one that is not here", () => {
    expect(dayLines({}, NOW)).toEqual([]);
    expect(dayLines({ schedule: { got: { events: [] } } }, NOW).map((l) => l.text)).toEqual([expect.stringContaining("Nothing more is planned for today.")]);
  });
  it("names an app that waits for a yes, was refused or did not answer, so silence is not an empty day", () => {
    const l = dayLines({ schedule: { waits: true }, teamboard: { no: true }, focus: { quiet: true } }, NOW);
    expect(l[0]?.text).not.toContain("Nothing");
    expect(l.slice(1).map((x) => x.text)).toEqual(["Schedule waits for your yes in Requests.", "Board was not allowed to answer.", "Focus did not answer."]);
    expect(l[1]?.open).toEqual({ app: "core", view: "requests" });
  });
  it("does not nag somebody who never wrote a check-in, or has today", () => {
    for (const got of [{ kind: "empty" }, { glance: { text: "Checked in today" } }]) expect(dayLines({ checkin: { got } }, NOW)).toHaveLength(1);
  });
});

describe("an answer that is not one", () => {
  it("says nothing it cannot read, and cuts what is too long", () => {
    for (const got of [null, "x", { events: "x" }, { events: [null, 3, { start: "x", end: "y" }] }, { board: {}, tasks: [] }, { tasks: [{}] }, { status: "active", remainingSeconds: "x" }]) expect(dayLines({ schedule: { got }, teamboard: { got }, focus: { got }, checkin: { got } }, NOW)).toHaveLength(1);
    const long = dayLines({ schedule: { got: { events: Array.from({ length: 30 }, (_, i) => ev(10, 11, { id: `<b>${i}`, title: "word ".repeat(200) })) } } }, NOW);
    expect(long).toHaveLength(10);
    expect(long.at(-1)?.text).toBe("And 22 more events after that.");
    expect(long[1]?.text.length).toBeLessThan(200);
    expect(long[1]?.open).toEqual({ app: "dev.mini.schedule", view: "main" });
  });
});
