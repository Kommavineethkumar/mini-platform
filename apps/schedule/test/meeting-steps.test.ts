// What the Agent suggests after a meeting (schedule.meeting.steps.v1): checked, and only ever a list to look over.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { ASK, choices, eventFor, offerSteps, reachSaid, readMeetingSteps, rowProblem, rowsOf, taskFor, type MeetingSteps } from "../src/meetingSteps";

const asha = { id: "u2", name: "Asha Rao" }, asha2 = { id: "u9", name: "Asha Rao" }, ben = { id: "u3", name: "Ben Ode" };
const there = [{ id: "u1", name: "Rico" }, { id: "u2", name: "Asha Rao", email: "asha@a.co" }, { id: "u3", name: "Ben Ode" }, { id: "u9", name: "Asha Rao", email: "arao@a.co" }];
const NOTES = "Launch review\n\n## To-dos\n- [ ] **Ben**: ask legal by Friday\n- [ ] send the *deck*";
const offer = (steps: unknown[], o: { people?: typeof asha[]; notes?: string | null; onlyMe?: boolean } = {}) =>
  offerSteps({ steps }, { event: "a", title: "Launch review", when: "Mon 5 Feb", onlyMe: o.onlyMe ?? false, isPrivate: o.onlyMe ?? false, people: o.people ?? [asha, ben], notes: o.notes === undefined ? NOTES : o.notes, workspace: "ws1" });
const list = (steps: unknown[], o: Parameters<typeof offer>[1] = {}): MeetingSteps => readMeetingSteps(offer(steps, o).open.params) as MeetingSteps;

describe("the action", () => {
  it("only reads, and says that nothing is added before the person's press", () => {
    const a = manifest.actions.find((x) => x.id === "schedule.meeting.steps.v1");
    expect(a).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(a?.description).toContain("Nothing is added until the person presses Add");
    expect(offer([{ kind: "task", text: "Send the deck", who: "me" }]).text).toContain("Nothing is added yet");
  });
  it("gives a step to somebody by id or by a name only one of them has, and asks about any other", () => {
    const r = offer([{ kind: "task", text: "Ask legal", who: "u3", due: "2024-02-09" }, { kind: "task", text: "Print", who: "ben ode" }, { kind: "task", text: "Call", who: "Asha Rao" }, { kind: "task", text: "Pay", who: "Zoe" }], { people: [asha, asha2, ben] });
    expect(r.steps.map((s) => s.for)).toEqual(["Board, for Ben Ode", "Board, for Ben Ode", "Board, for Asha Rao", "Board, for Zoe"]);
    expect(r.open.params.meetingSteps.steps.map((s) => s.who)).toEqual(["u3", "u3", undefined, undefined]);
    expect(r.problems).toEqual([expect.stringContaining("2 people on this meeting are called “Asha Rao”"), expect.stringContaining("Nobody on this meeting is “Zoe”")]);
  });
  it("marks a step whose words are not in the notes, whatever marks stand around those that are", () => {
    const r = offer([{ kind: "task", text: "Ask legal", from: "Ben: ask legal by Friday" }, { kind: "task", text: "Wire the money", from: "pay Zed today" }]);
    expect(r.open.params.meetingSteps.steps.map((s) => s.unsure)).toEqual([undefined, true]);
    expect(r.problems).toHaveLength(1);
    // The Agent can't say that something was found, or was not.
    expect(offer([{ kind: "task", text: "x", unsure: true }], { notes: null }).open.params.meetingSteps.steps[0]?.unsure).toBeUndefined();
  });
  it("leaves out what can't be a step and says why; with none left it is refused", () => {
    const r = offer([{ kind: "event", text: "Follow up", date: "2024-02-30", time: "10:00" }, { kind: "event", text: "Follow up", date: "2024-02-12", time: "10:00" }, { kind: "mail", text: "Tell all" }]);
    expect(r).toMatchObject({ count: 1, problems: [expect.stringContaining("YYYY-MM-DD"), expect.stringContaining("needs a kind")] });
    expect(() => offer([])).toThrow(expect.objectContaining({ code: "invalid_input", message: expect.stringContaining("at least one") }));
    expect(() => offer([{ kind: "task", text: " " }])).toThrow("needs its words");
    expect(() => offer(Array.from({ length: 13 }, () => ({ kind: "task", text: "x" })))).toThrow("at most 12");
  });
});

describe("the list", () => {
  it("ticks only what is the person's own, was in the notes and is not on the Board yet", () => {
    const m = list([{ kind: "task", text: "Send the deck", who: "me", from: "send the deck" }, { kind: "task", text: "Ask legal", who: "u3" }, { kind: "task", text: "Book a room", who: "me" }, { kind: "task", text: "Wire", who: "me", from: "nowhere" },
      { kind: "event", text: "Next review", date: "2024-02-12", time: "10:00" }, { kind: "person", text: "Zoe Lin, zoe@z.co" }, { kind: "task", text: "Call", who: "Zoe" }]);
    const rows = rowsOf(m, { team: true, there, tasks: ["book a  room"] });
    expect(rows.map((r) => [r.on, r.who, r.there])).toEqual([[true, "me", false], [false, "u3", false], [false, "me", true], [false, "me", false], [true, "me", false], [false, "me", false], [false, ASK, false]]);
    expect(rowProblem({ ...(rows[6] as (typeof rows)[0]), on: true }, 0)).toBe("Choose who does it.");
  });
  it("names people by the Board and not by what the link says, two of one name by email, and says who will see it", () => {
    const m = list([{ kind: "task", text: "Call", who: "u9" }], { people: [asha2] });
    (m.steps[0] as { name?: string }).name = "Ben Ode";
    const [row] = rowsOf(m, { team: true, there, tasks: [] }), names = choices(m, there, ["u1"]), label = (w: string) => names.find((n) => n.value === w)?.label ?? "";
    expect(row?.who).toBe("u9");
    expect(names[1]).toEqual({ value: "u9", label: "Asha Rao (arao@a.co)" });
    expect(names.map((n) => n.value)).toEqual(["me", "u9", "u2", "u3"]);
    expect(reachSaid([{ ...(row as NonNullable<typeof row>), on: true }], label, true)).toBe("Asha Rao (arao@a.co) will see their task on the Board, as everyone here does.");
    expect(reachSaid([], label, true)).toBe("Only you see what you add.");
  });
  it("gives the Board a person by id, says where it came from, and never names an event only the person sees", () => {
    const steps = [{ kind: "task", text: "Ask legal", who: "u3", due: "2024-02-09" }], m = list(steps), [row] = rowsOf(m, { team: true, there, tasks: [] });
    expect(taskFor(row as NonNullable<typeof row>, m, true)).toEqual({ title: "Ask legal", notes: "From “Launch review”, Mon 5 Feb.", assignee: "user:u3", due: "2024-02-09" });
    expect(taskFor(row as NonNullable<typeof row>, list(steps, { onlyMe: true }), true).notes).toBeUndefined();
  });
  it("on a personal board says whose it is in the words, and gives it to nobody", () => {
    const m = list([{ kind: "task", text: "Ask legal", who: "u3" }]), [row] = rowsOf(m, { team: false, there: [], tasks: [] });
    expect(row).toMatchObject({ on: true, who: "other" });
    expect(taskFor(row as NonNullable<typeof row>, m, false)).toEqual({ title: "Ben Ode: Ask legal", notes: "From “Launch review”, Mon 5 Feb." });
  });
  it("makes time in Schedule as an Only me event and nothing more", () => {
    const m = list([{ kind: "event", text: "Next review", date: "2024-02-12", time: "10:00", minutes: 45 }]), [row] = rowsOf(m, { team: true, there, tasks: [] });
    expect(eventFor(row as NonNullable<typeof row>, m)).toEqual({ title: "Next review", date: "2024-02-12", time: "10:00", minutes: 45, notes: "From “Launch review”, Mon 5 Feb." });
    expect(rowProblem(row as NonNullable<typeof row>, new Date(2024, 1, 13).getTime())).toContain("has passed");
  });
  it("reads nothing out of params that are not a list", () => {
    for (const p of [null, {}, { meetingSteps: 1 }, { meetingSteps: { v: 1, steps: [], workspace: "w" } }, { meetingSteps: { v: 2, steps: [{ kind: "task", text: "x" }], workspace: "w" } }, { meetingSteps: { v: 1, workspace: "w", steps: [{ kind: "rm", text: "x" }] } }]) expect(readMeetingSteps(p)).toBeNull();
  });
});
