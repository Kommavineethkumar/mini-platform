// Everything a place decided, in one reading: what counts, who said it and where it opens.
import { describe, expect, it } from "vitest";
import { pollKey, pollPickId, pollPickValue, pollValue } from "@mini/types/teamPolls";
import { DECISION_LABEL } from "../../teamboard/src/decisions";
import { doneId, outcomeId, stepId, taskId } from "../src/cameOfIt";
import { decidedHere, decidedInMeetings, decidedLine, decidedOnBoard, openSteps } from "../src/decidedHere";
import type { ScheduleEvent } from "../src/model";
import { linkId } from "../src/talk";

const at = (d: number, h = 10) => new Date(2026, 11, d, h).getTime(), NOW = at(24, 12), HOUR = 36e5;
const row = (id: string, value: unknown, by = "u_asha", seq = 1) => ({ id, value, by, seq, at: NOW });
const event = (title: string, start: number, more: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title, kind: "meeting", start, end: start + HOUR, host: { id: "u_asha", name: "Asha" }, attendees: [], ...more });
const said = (key: string, text: string, place: { event: string; start: number; of: number }, by = "u_asha", more: object = {}) => row(outcomeId(`p~${key}~u_asha`, place.start), { ...place, text, at: place.start + HOUR, name: "Asha", ...more }, by);
const step = (key: string, text: string, place: { event: string; start: number; of: number }, by = "u_asha") => row(stepId(key, by), { ...place, text, at: place.start + HOUR, name: "Asha", who: { id: "u_ben", name: "Ben" }, due: "2026-12-30" }, by);

describe("meetings", () => {
  const once = { event: "e1", start: at(22), of: at(22) }, weekly = { event: "w", start: at(15), of: at(1) };
  const events = [row("e1", event("Design review", at(22))), row("w", event("Weekly", at(1), { repeat: "weekly", skipped: ["2026-12-08"] })), row("bad", { title: "No times" })];
  it("say what was decided, by whom, and open the meeting on its day", () => {
    const got = decidedInMeetings({ events, talk: [said("aaaaaaaa", "We open on a Tuesday", once, "u_ben"), said("bbbbbbbb", "Every other week", weekly)] }, NOW, new Map([["u_ben", "Ben Ito"]]));
    expect(got).toEqual([
      { id: `meeting:${outcomeId("p~aaaaaaaa~u_asha", at(22))}`, from: "meeting", at: at(22) + HOUR, text: "We open on a Tuesday", about: "Design review", who: { id: "u_ben", name: "Ben Ito" }, opens: { by: "view", app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: "2026-12-22" } } },
      expect.objectContaining({ about: "Weekly", who: { id: "u_asha", name: "Asha" }, opens: expect.objectContaining({ params: { eventId: "w", day: "2026-12-15" } }) }),
    ]);
  });
  it("follow their event: moved, changed alone, deleted, or gone", () => {
    const moved = [row("w", event("Weekly", at(3), { repeat: "weekly" }))];
    expect(decidedInMeetings({ events: moved, talk: [said("aaaaaaaa", "A", weekly)] }, NOW)[0]?.opens).toMatchObject({ params: { eventId: "w", day: "2026-12-17" } });
    const alone = [row("w", event("Weekly", at(1), { repeat: "weekly", skipped: ["2026-12-15"] })), row("x", event("Weekly, longer", at(16)))];
    expect(decidedInMeetings({ events: alone, talk: [said("aaaaaaaa", "A", weekly), row(linkId("x"), weekly)] }, NOW)[0]).toMatchObject({ about: "Weekly, longer", opens: { params: { eventId: "x", day: "2026-12-16" } } });
    expect(decidedInMeetings({ events, talk: [said("aaaaaaaa", "Deleted day", { event: "w", start: at(8), of: at(1) }), said("bbbbbbbb", "Gone", { ...once, event: "e9" }), said("cccccccc", "Private", { ...once, event: "me:e1" }), row("o~x~nonsense", 4), row("o~1~aaaaaaaa~u", null)] }, NOW)).toEqual([]);
  });
  it("say which next steps nobody ticked off and no board has", () => {
    const place = once, talk = [step("aaaaaaaa", "Send the slides", place), step("bbbbbbbb", "Done", place), step("cccccccc", "On the Board", place), row(doneId(stepId("bbbbbbbb", "u_asha")), { done: true, at: NOW, name: "Ben" }), row(taskId(stepId("cccccccc", "u_asha")), { state: "made", task: "t1", name: "Asha" }),
      // Written under somebody else's id: nobody's step.
      { ...step("dddddddd", "Forged", place), by: "u_mal" }];
    expect(openSteps({ events, talk }, NOW).map((s) => [s.text, s.about, s.who.name, s.due])).toEqual([["Send the slides", "Design review", "Ben", "2026-12-30"]]);
  });
});

it("reads the Board, polls and items too, the latest first, each with its way back", () => {
  const q = { id: "a", by: "u_ben", asked: at(20), question: { text: "Where do we eat?", answers: ["Soup", "Pizza"], several: false } };
  const asked = [row(pollPickId(q, "u_1"), pollPickValue(q, [1]), "u_1"), { ...row(pollKey("a", "u_ben"), pollValue({ ...q, byName: "Ben", closed: { people: 1 } }), "u_ben"), at: at(23) }].map((e) => (e.id.startsWith("pick") ? { ...e, at: at(20, 11) } : e));
  const board = { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "t1", title: "Yearly plans only", column: "done", updatedAt: at(21), labels: [DECISION_LABEL] }, { id: "t2", title: "Which name?", column: "todo", labels: [DECISION_LABEL] }, null] };
  const items = [{ app: "dev.mini.notes", key: "note:1", title: "Pricing", decided: [{ id: "m1", seq: 1, text: "In euros", by: { id: "u_asha", name: "Asha" }, at: at(22) }] }];
  const got = decidedHere({ asked, board, items }, NOW);
  expect(got.map(decidedLine)).toEqual(["Poll: Where do we eat? Pizza", "Pricing: In euros", "Yearly plans only"]);
  expect(got.map((d) => d.opens)).toEqual([{ by: "poll", key: "poll:a:u_ben" }, { by: "item", app: "dev.mini.notes", key: "note:1" }, { by: "view", app: "dev.mini.teamboard", view: "main", params: { task: "t1" } }]);
  expect(got.map((d) => d.who?.name)).toEqual(["Ben", "Asha", undefined]);
  expect(decidedHere({}, NOW)).toEqual([]);
  expect([null, 4, { tasks: "x" }, []].map((x) => decidedOnBoard(x).size)).toEqual([0, 0, 0, 0]);
});
