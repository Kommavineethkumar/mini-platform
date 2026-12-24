// What Schedule hands to Board for "Add to a task…" (Labs): which events may go, and exactly what travels.
import { describe, expect, it } from "vitest";
import { addEvent, canAddEvent } from "../src/addToTask";
import { labsOf } from "../src/labs";
import { readEventAt } from "../src/openAt";
import { readAddWork } from "../../teamboard/src/linkedWork";

const NOW = 1_800_000_000_000;

describe("which events may go", () => {
  const team = { account: "acc", workspace: "acc/ws1" };
  const shared = { kind: "workspace", workspaceId: "ws1" } as const, project = { kind: "project", workspaceId: "ws1", projectId: "p1" } as const, own = { kind: "personal", workspaceId: "local:me" } as const;
  it("is one of the schedule that this place's team shares, as its Board does", () => {
    expect(canAddEvent({ at: team, scope: shared, onlyMe: false })).toBe(true);
    expect(canAddEvent({ at: { ...team, project: "acc/p1" }, scope: project, onlyMe: false })).toBe(true);
  });
  it("is never an Only me event, nor one from another place's schedule", () => {
    expect(canAddEvent({ at: team, scope: shared, onlyMe: true })).toBe(false);
    for (const [at, scope] of [[team, project], [{ ...team, project: "p1" }, shared], [{ ...team, project: "p2" }, project], [{ ...team, workspace: "ws2" }, shared], [team, own], [{ workspace: "local:me" }, shared]] as const) {
      expect(canAddEvent({ at, scope, onlyMe: false }), JSON.stringify([at, scope])).toBe(false);
    }
  });
  it("is any event of a personal workspace", () => {
    expect(canAddEvent({ at: { workspace: "local:me" }, scope: own, onlyMe: false })).toBe(true);
    expect(canAddEvent({ at: undefined, scope: own, onlyMe: false })).toBe(true);
  });
});

describe("what travels", () => {
  const back = { eventId: "0f8fad5b-d9cb-469f-a165-70867728950e", day: "2027-01-15" };
  it("is the title on one line and the way back, just as Board reads it and Schedule opens it", () => {
    const sent = addEvent(back, " Design\nreview\u2028 ", NOW);
    expect(sent).toEqual({ addWork: { v: 1, id: expect.stringMatching(/^[a-z0-9]{16}$/), at: NOW, from: "schedule", title: "Design review", back } });
    expect(readAddWork(sent, NOW)).toMatchObject({ ok: true, work: { from: "schedule", title: "Design review", back } });
    expect(readEventAt(back)).toEqual(back);
    for (const title of ["x".repeat(120), `${"x".repeat(119)}😀`, "\u0007"]) expect(readAddWork(addEvent(back, title, NOW), NOW), title).toMatchObject({ ok: true });
  });
  it("is nothing for an id that Board could not keep", () => {
    for (const eventId of ["", "a b", "a/b", "x".repeat(257)]) expect(addEvent({ ...back, eventId }, "Design review", NOW)).toBeNull();
  });
});

it("is off until its own switch is on", () => {
  for (const s of [undefined, {}, { labsEventTasks: "true" }, { labsFitTasks: true }]) expect(labsOf(s).eventTasks).toBe(false);
  expect(labsOf({ labsEventTasks: true }).eventTasks).toBe(true);
});
