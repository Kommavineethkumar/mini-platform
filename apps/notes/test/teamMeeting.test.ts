import { describe, expect, it } from "vitest";
import { meetingFacts, meetingNote, meetingOf } from "../src/meeting/model";
import { teamMeetingAsk, teamMeetingId, teamMeetingText } from "../src/meeting/team";

const meeting = { key: "evt1@2026-12-24", series: "evt1", title: "Launch", start: 1_800_000_000_000, end: 1_800_000_360_000, people: ["Asha", "Ben"], agenda: "Dates\nPress", dayText: "24 December 2026", timeText: "10:00 – 11:00" };
const NOW = 5_000_000;
const ask = (over: Record<string, unknown> = {}) => teamMeetingAsk({ teamMeeting: { v: 1, at: NOW, workspace: "ws_1", ...meeting, ...over } }, NOW);

describe("what the view is opened with", () => {
  it("is the event and its place, and nothing else that came along", () => {
    expect(ask({ project: "p1", link: "https://meet.example" })).toEqual({ meeting, workspace: "ws_1", project: "p1", fresh: true });
  });
  it("is old after two minutes: such a one opens notes and makes none", () => {
    expect(ask({ at: NOW - 3 * 60_000 })?.fresh).toBe(false);
    expect(ask({ at: undefined })?.fresh).toBe(false);
  });
  it("is nothing without a place, an event or times, and never an event only one person sees", () => {
    for (const bad of [{ v: 2 }, { workspace: undefined }, { project: 4 }, { key: "" }, { title: undefined }, { start: "now" }, { end: 1 }, { key: "me:evt1" }]) expect(ask(bad)).toBeNull();
    for (const p of [null, {}, { teamMeeting: null }, { teamMeeting: "x" }, { noteId: "n_1" }]) expect(teamMeetingAsk(p, NOW)).toBeNull();
  });
});

it("one id for a meeting, a note's own shape, and another for every other meeting", () => {
  expect(teamMeetingId(meeting.key)).toBe(teamMeetingId(meeting.key));
  expect(teamMeetingId(meeting.key)).toMatch(/^n_meet[a-z0-9]{28}$/);
  const ids = new Set<string>();
  for (let e = 0; e < 200; e++) for (let d = 10; d < 30; d++) ids.add(teamMeetingId(`e${e}@2026-12-${d}`));
  expect(ids.size).toBe(4000);
});

it("starts with the words a note of one's own does", () => {
  expect(teamMeetingText(meeting)).toBe(meetingNote(meetingFacts(meeting, meetingOf(meeting, meeting.start))));
  expect(teamMeetingText(meeting)).toMatch(/^Launch, 24 December 2026\n\n10:00 – 11:00 with Asha and Ben\n\n## To bring up\n\n- Dates\n- Press\n/);
});
