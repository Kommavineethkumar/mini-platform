// A task or a blocker put on a team meeting's shared agenda from Board or Check-ins: who may ask, which meetings have an
// agenda, and every way it can be refused. The room itself is in agenda-add.ui.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AgendaScreen, bindAgenda, offerAsked, runAgendaAdd, runAgendaUndo, unofferAsked } from "../src/agendaAdd";
import type { ScheduleEvent, Stored } from "../src/model";
import { POINT_MAX } from "../src/talk";

/** February 2024: the 5th is a Monday. */
const at = (d: number, h: number) => new Date(2024, 1, d, h).getTime();
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Planning", kind: "meeting", start: at(5, 15), end: at(5, 16), host: { id: "u1", name: "Rico" }, attendees: [{ id: "u2", name: "Asha" }], ...o });
const row = (id: string, o: Partial<ScheduleEvent> = {}, own = false): Stored => ({ id, value: event(o), private: own, readOnly: false });
const BOARD = "dev.mini.teamboard", CHECKIN = "dev.mini.checkin", TASK = "t1";
const screen = (o: Partial<AgendaScreen> = {}, talk: Partial<AgendaScreen["talk"]> = {}) => {
  const offer = vi.fn(async (): Promise<{ id: string } | "there" | "full"> => ({ id: "pt_1" })), takeBack = vi.fn(async (): Promise<"removed" | "changed" | "gone"> => "removed");
  const s: AgendaScreen = {
    talk: { state: "ready", readOnly: false, offer, takeBack, ...talk }, reading: false, workspace: "ws1", now: at(5, 9),
    stored: [row("plan"), row("daily", { start: at(1, 9), end: at(1, 10), repeat: "daily", skipped: ["2024-02-07"] }), row("done", { start: at(5, 7), end: at(5, 8) }), row("secret", {}, true)], ...o,
  };
  return { s, offer, takeBack };
};
const ask = { key: "plan", text: "  Which\nvenue? " };
afterEach(() => bindAgenda(null));

describe("putting it on the agenda", () => {
  it("adds one line to the meeting's own time, and Board alone says which task it is about", async () => {
    const { s, offer } = screen();
    expect(await offerAsked({ ...ask, task: TASK, expectedWorkspace: "ws1" }, BOARD, s)).toEqual({ added: true, id: "pt_1" });
    expect(offer).toHaveBeenLastCalledWith({ event: "plan", day: "2024-02-05", start: at(5, 15), end: at(5, 16) }, "Which venue?", TASK);
    await offerAsked({ ...ask, task: TASK }, CHECKIN, s);
    expect(offer.mock.lastCall).toEqual([expect.anything(), "Which venue?", undefined]);
    await offerAsked({ key: "daily@2024-02-06", text: "Venue" }, null, s);
    expect(offer).toHaveBeenLastCalledWith({ event: "daily", day: "2024-02-06", start: at(6, 9), end: at(6, 10) }, "Venue", undefined);
    await offerAsked({ key: "plan", text: "x".repeat(500) }, BOARD, s);
    expect(String((offer.mock.lastCall as unknown[])[1])).toHaveLength(POINT_MAX);
  });
  it("says why not in plain words, and writes nothing", async () => {
    const { s, offer } = screen();
    const why = async (input: unknown, on = s) => (await offerAsked(input, BOARD, on))?.message;
    for (const bad of [null, {}, { key: "plan" }, { key: "plan", text: " \n " }]) expect(await why(bad)).toBe("Say which meeting and what to talk about.");
    // An Only me event is named by its own key, and one that hides behind a plain key is not there at all.
    expect(await why({ ...ask, key: "me:secret" })).toBe("There is no shared agenda here. A team's schedule has one.");
    for (const key of ["secret", "nowhere", "daily", "daily@2024-02-07", "daily@2024-02-31", "plan@2024-02-09"]) expect(await why({ ...ask, key }), key).toBe("That meeting is no longer on the schedule.");
    expect(await why({ ...ask, key: "done" })).toBe("That meeting is over.");
    expect(await why({ ...ask, expectedWorkspace: "ws2" })).toBe("You are in another workspace now, so nothing was changed.");
    expect(await why(ask, screen({}, { state: "off" }).s)).toBe("There is no shared agenda here. A team's schedule has one.");
    expect(await why(ask, screen({}, { state: "failed" }).s)).toBe("That was not added. Try again.");
    expect(await why(ask, screen({}, { readOnly: true }).s)).toBe("Your role can see the agenda here, but not add to it.");
    expect(offer).not.toHaveBeenCalled();
    expect(await why(ask, screen({}, { offer: async () => "full" }).s)).toBe("That agenda is full. One meeting holds 40 points.");
  });
  it("words that are there already are not added twice, and whose point it is is not said", async () => {
    expect(await offerAsked(ask, BOARD, screen({}, { offer: async () => "there" }).s)).toEqual({ added: false, there: true });
  });
  it("waits while the schedule or its agenda is still read", async () => {
    for (const s of [screen({ reading: true }).s, screen({}, { state: "opening" }).s]) {
      expect(await offerAsked(ask, BOARD, s)).toBeNull();
      expect(await unofferAsked({ id: "pt_1", text: "x" }, s)).toBeNull();
    }
  });
});

describe("Undo", () => {
  it("takes the point back, or says why it stays", async () => {
    const { s, takeBack } = screen();
    expect(await unofferAsked({ id: "pt_1", text: "Which\nvenue?" }, s)).toEqual({ removed: true });
    expect(takeBack).toHaveBeenCalledWith("pt_1", "Which venue?");
    const why = async (r: "changed" | "gone") => (await unofferAsked({ id: "pt_1", text: "a" }, screen({}, { takeBack: async () => r }).s))?.message;
    expect(await why("changed")).toBe("That point changed after it was added, so it was left on the agenda.");
    expect(await why("gone")).toBe("That point is no longer on the agenda.");
    expect((await unofferAsked({ id: "pt_1", text: "a", expectedWorkspace: "ws2" }, s))?.message).toMatch(/another workspace/);
  });
});

describe("who may ask", () => {
  it("Board, Check-ins and the person, once the screen is ready; no other app and no assistant", async () => {
    const add = vi.fn(async (_input: unknown, app: string | null) => (add.mock.calls.length < 3 ? null : { added: true, id: app ?? "me" })), undo = vi.fn(async () => ({ removed: true }));
    bindAgenda({ add, undo });
    expect(await runAgendaAdd(ask, { kind: "app", appId: BOARD }, undefined, 500, 1)).toEqual({ added: true, id: BOARD });
    expect(await runAgendaAdd(ask, { kind: "user" }, undefined, 500, 1)).toEqual({ added: true, id: "me" });
    const before = add.mock.calls.length;
    for (const [actor, task] of [[{ kind: "app", appId: "x.y" }, undefined], [{ kind: "agent" }, undefined], [undefined, undefined], [{ kind: "app", appId: BOARD }, "task_1"]] as const) {
      expect((await runAgendaAdd(ask, actor as never, task, 500, 1)).message).toBe("Only you, or the app you are in, can change an agenda.");
      expect((await runAgendaUndo(ask, actor as never, task, 500, 1)).removed).toBe(false);
    }
    expect(add.mock.calls).toHaveLength(before);
    expect(undo).not.toHaveBeenCalled();
  });
  it("a screen that never opens, or a write that fails, is one plain sentence", async () => {
    expect((await runAgendaAdd(ask, { kind: "user" }, undefined, 5, 1)).message).toBe("Schedule is still opening. Try again in a moment.");
    bindAgenda({ add: async () => { throw new Error("offline"); }, undo: async () => { throw new Error("offline"); } });
    expect((await runAgendaAdd(ask, { kind: "user" }, undefined, 5, 1)).message).toBe("That was not added. Try again.");
    expect((await runAgendaUndo({}, { kind: "user" }, undefined, 5, 1)).message).toBe("Could not take that off the agenda. Try again.");
  });
});
