// A shared record of an app made in Builder as one of the team's items: what Mini is told, when, and the way to a hand-over.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordKey, teamShown } from "../src/teamShown";
import type { TeamRecords, TeamState } from "../src/teamRecords";
import type { TeamRoles } from "../src/teamRoles";

const on = { table: "deals", id: "a" }, key = "record:deals:a", item = { key, title: "Acme", discussion: "handOver" };
function setup(first: Partial<TeamState> = {}) {
  const state = { using: "team", readOnly: false, offline: false, opening: false, ...first } as TeamState;
  const records = [{ table: "deals", id: "a", value: { name: "Acme" }, at: 1 }, { table: "deals", id: "b", value: { name: "" }, at: 1 }];
  const sent: [string, unknown][] = [], say = vi.fn();
  let roles: TeamRoles | null = null;
  const hears = new Map<string, (m: Record<string, unknown>) => void>(), info = (m: Record<string, unknown>) => hears.get("shared.info")?.(m);
  const team = { state: () => state, records: () => records, record: (t: string, id: string) => (state.using === "team" ? records.find((r) => r.table === t && r.id === id) : undefined), say, roles: () => roles } as unknown as TeamRecords;
  const shown = teamShown({ post: (t, p) => { sent.push([t, p]); }, on: (t, cb) => { hears.set(t, cb); } }, team, (_t, v) => String(v ? v.name || "Untitled deal" : "A deal"));
  return { state, records, sent, say, shown, handed: (key: string, to: unknown) => hears.get("shared.handed")?.({ key, to }), roles: (r: TeamRoles | null) => { roles = r; }, info: (k: string, available = true, asks?: string[]) => info({ key: k, available, comments: 0, unread: 0, resolved: false, ...(asks ? { asks } : {}) }) };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("what Mini is told is on show", () => {
  it("is a shared record by its name, once, and then nothing when it is put away", () => {
    const s = setup();
    s.shown.at("page", on); s.shown.at("page", on);
    expect(s.sent).toEqual([["shared.show", { item }]]);
    s.shown.at("page", null);
    expect(s.sent.at(-1)).toEqual(["shared.show", { item: null }]);
  });
  it("follows its name, and stops when it is removed", () => {
    const s = setup();
    s.shown.at("page", on);
    s.records[0] = { table: "deals", id: "a", value: { name: "Acme Ltd" }, at: 2 }; s.shown.look();
    expect(s.sent.at(-1)).toEqual(["shared.show", { item: { ...item, title: "Acme Ltd" } }]);
    s.records.shift(); s.shown.look();
    expect(s.sent.at(-1)).toEqual(["shared.show", { item: null }]);
  });
  it("is called what it is while somebody in the workspace may not see the records", () => {
    const s = setup(), owner = { id: "u_asha", name: "Asha" }, last = () => s.sent.at(-1)?.[1];
    s.shown.at("page", on);
    s.roles({ all: "edit", owner, people: { u_ben: { can: "none", name: "Ben" } } }); s.shown.look();
    expect(last()).toEqual({ item: { ...item, title: "A deal" } });
    s.roles({ all: "none", owner, people: { u_ben: { can: "edit", name: "Ben" } } }); s.shown.look();
    expect(last()).toEqual({ item: { ...item, title: "A deal" } });
    s.roles({ all: "view", owner, people: { u_ben: { can: "add", name: "Ben" } } }); s.shown.look();
    expect(last()).toEqual({ item });
  });
  it("is never a private record, nor one that is not there, whatever the app says", () => {
    const s = setup({ using: "mine" });
    s.shown.at("page", on); s.shown.hand(on);
    expect(s.sent).toEqual([]);
    s.state.using = "team"; s.shown.at("page", { table: "deals", id: "gone" });
    expect(s.sent).toEqual([]);
    // The app's page still shows it when the person comes to the shared records.
    s.shown.at("page", on);
    expect(s.sent).toHaveLength(1);
    s.state.using = "mine"; s.shown.look();
    expect(s.sent.at(-1)).toEqual(["shared.show", { item: null }]);
  });
  it("is what is in front: the comments, then Mini's window of a record, then the app's own page", () => {
    const s = setup(), b = { table: "deals", id: "b" }, key = () => (s.sent.at(-1)?.[1] as { item: { key: string } | null } | undefined)?.item?.key;
    s.shown.at("page", on); s.shown.at("sheet", b);
    expect(key()).toBe(recordKey(b));
    s.shown.at("line", on); expect(key()).toBe(recordKey(on));
    s.shown.at("line", null); expect(key()).toBe(recordKey(b));
    s.shown.at("sheet", null); expect(key()).toBe(recordKey(on));
  });
});

describe("handing one over", () => {
  it("waits until Mini knows the record, and then opens its form once", () => {
    const s = setup();
    s.shown.hand(on);
    expect(s.sent).toEqual([["shared.show", { item }]]);
    s.info("something-else"); s.info(key, false);
    expect(s.sent).toHaveLength(1);
    s.info(key); s.info(key);
    // The person is on no record in the app: when the form is up, nothing more is on show.
    expect(s.sent.filter(([t]) => t === "shared.ask")).toEqual([["shared.ask", { act: "handOver" }]]);
    vi.advanceTimersByTime(10_000);
    expect(s.say).not.toHaveBeenCalled();
  });
  it("says whom it is for, where that is known", () => {
    const s = setup(), to = { id: "usr_b", name: "Ben Ode" };
    s.shown.hand(on, to); s.info(key);
    expect(s.sent).toContainEqual(["shared.ask", { act: "handOver", to }]);
  });
  it("says what the note starts with, where the app has something to say", () => {
    const s = setup(), to = { id: "usr_b", name: "Ben Ode" };
    s.shown.hand(on, to, "Also yours now: Birch."); s.info(key);
    expect(s.sent).toContainEqual(["shared.ask", { act: "handOver", to, note: "Also yours now: Birch." }]);
  });
  it("works for a record that is on show already, which then stays so", () => {
    const s = setup();
    s.shown.at("page", on); s.info(key); s.sent.length = 0;
    s.shown.hand(on);
    expect(s.sent).toEqual([["shared.show", { item: null }], ["shared.show", { item }]]);
    s.info(key);
    expect(s.sent.slice(2)).toEqual([["shared.ask", { act: "handOver" }]]);
  });
  it("opens its task, or asks for approval, once Mini has said what it does for a record", () => {
    const s = setup(), asked = () => s.sent.filter(([t]) => t === "shared.ask");
    s.shown.at("line", on); s.info(key, true, ["approve", "board"]);
    s.shown.ask(on, "board");
    // Taken off show and shown anew: Mini says that it has nothing on it before it says what it has.
    s.info(key, false); expect(asked()).toEqual([]); expect(s.say).not.toHaveBeenCalled();
    s.info(key, true, ["approve", "board"]); expect(asked()).toEqual([["shared.ask", { act: "board" }]]);
    // Whoever may only look has nothing else on it, and may open its task.
    s.shown.ask(on, "board"); s.info(key, false, ["board"]); expect(asked()).toHaveLength(2);
    // An older Mini knows the record and not this.
    s.shown.ask(on, "approve"); s.info(key); expect(asked()).toHaveLength(2);
    expect(s.say).toHaveBeenCalledWith("This Mini cannot do that yet. Update Mini and try again.");
  });
  it("says so when Mini does not answer", () => {
    const s = setup();
    s.shown.hand(on); vi.advanceTimersByTime(5000);
    expect(s.say).toHaveBeenCalledWith("Mini did not answer. Try again.");
    s.info(key);
    expect(s.sent.some(([t]) => t === "shared.ask")).toBe(false);
  });
  it("is not for someone who may only look, and waits for the connection", () => {
    const s = setup();
    expect(s.shown.can(on)).toBe(true);
    s.state.offline = true; expect(s.shown.can(on)).toBe(false);
    s.shown.hand(on); expect(s.say).toHaveBeenCalledWith("You are offline. It can be handed over when you are connected again.");
    s.state.offline = false; s.state.readOnly = true; expect(s.shown.can(on)).toBe(false);
  });
  it("says to the app which record went to whom, or was taken back, and nothing of what it does not know", () => {
    const s = setup(), heard = vi.fn();
    s.shown.onHanded(heard);
    s.handed(key, "u_priya"); s.handed(key, null);
    expect(heard.mock.calls).toEqual([[on, "u_priya"], [on, null]]);
    s.handed("record:deals:gone", "u_priya"); s.handed("task:a", "u_priya"); s.handed(key, 7);
    s.state.using = "mine" as never; s.handed(key, "u_priya");
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe("asking for something else of Mini's", () => {
  it("opens it for a record that is on show already, whatever Mini said as it was put away", () => {
    const s = setup();
    s.shown.at("page", on); s.info(key, true, ["board", "remind"]); s.sent.length = 0;
    s.shown.ask(on, "remind");
    // The answer to the record being taken off show, before the one to it being shown anew.
    s.info(key, false);
    expect(s.say).not.toHaveBeenCalled();
    s.info(key, true, ["board", "remind"]);
    expect(s.sent.slice(2)).toEqual([["shared.ask", { act: "remind" }]]);
  });
  it("is there for someone who may only look, when Mini says so", () => {
    const s = setup({ readOnly: true });
    s.shown.ask(on, "remind"); s.info(key, false, ["board", "remind"]);
    expect(s.sent).toContainEqual(["shared.ask", { act: "remind" }]);
  });
  it("says that an older Mini cannot do it", () => {
    const s = setup();
    s.shown.ask(on, "remind"); s.info(key, true, ["approve", "board"]);
    expect(s.say).toHaveBeenCalledWith("This Mini cannot do that yet. Update Mini and try again.");
    expect(s.sent.some(([t]) => t === "shared.ask")).toBe(false);
  });
});
