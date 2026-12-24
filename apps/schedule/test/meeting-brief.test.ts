// What Mini holds about one meeting (schedule.meeting.brief.v1): who is who, what is still open with them, and what is not guessed.
import { collabScopeKey } from "@mini/types";
import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { stepId } from "../src/cameOfIt";
import { NO_LAST, NO_MEETING, meetingAsked, whoIs, type BriefAsk, type MeetingBrief } from "../src/meetingBrief";
import type { ScheduleEvent, Stored } from "../src/model";
import { NO_EVENT } from "../src/oneEvent";
import { ME_KEY } from "../src/reminders";
import worker from "../src/worker";

const at = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const rico = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha Rao" }, asha2 = { id: "u9", name: "Asha Rao" }, ben = { id: "u3", name: "Ben Ode" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Launch review", kind: "meeting", start: at(5, 10), end: at(5, 10, 45), host: rico, attendees: [asha, ben], ...o });
const store = (id: string, value: ScheduleEvent, isPrivate = false): Stored => ({ id, value, private: isPrivate, readOnly: false });

describe("which meeting", () => {
  const see = (stored: Stored[], input: BriefAsk, now: number, o: { includePrivate?: boolean } = {}) => meetingAsked(stored, input, now, { includePrivate: o.includePrivate ?? false, me: ["u1"], onlyMe: new Set() });
  it("is the next one of the person's own with other people, or the last that ended", () => {
    const all = [store("late", event({ start: at(6, 9), end: at(6, 10) })), store("alone", event({ start: at(5, 9), end: at(5, 9, 30), attendees: [] })), store("others", event({ start: at(5, 9), end: at(5, 9, 30), host: ben, attendees: [asha] })),
      store("over", event({ start: at(4, 9), end: at(4, 10) })), store("a", event())];
    expect(see(all, {}, at(5, 8)).key).toBe("a");
    expect(see(all, {}, at(5, 10, 30)).key).toBe("a"); // still on
    expect(see(all, { when: "last" }, at(5, 8)).key).toBe("over");
    expect(see(all, { when: "last" }, at(5, 11)).key).toBe("a");
    expect(() => see([all[1] as Stored], {}, at(5, 8))).toThrow(NO_MEETING);
    expect(() => see([], { when: "last" }, at(5, 8))).toThrow(NO_LAST);
  });
  it("a repeating one named without a day is the time that ended when the last is asked for", () => {
    const s = store("w", event({ repeat: "weekly" }));
    expect(see([s], { id: "w" }, at(12, 11)).key).toBe("w@2024-02-19");
    expect(see([s], { id: "w", when: "last" }, at(12, 11)).key).toBe("w@2024-02-12");
    expect(see([s], { id: "w@2024-02-05", when: "last" }, at(12, 11)).key).toBe("w@2024-02-05");
  });
  it("never picks or names an event only the person can see unless they let it", () => {
    const mine = store("p", event({ title: "Therapy" }), true);
    expect(() => see([mine], {}, at(5, 8))).toThrow(NO_MEETING);
    expect(() => see([mine], { id: "p" }, at(5, 8))).toThrow(NO_EVENT);
    expect(see([mine], {}, at(5, 8), { includePrivate: true }).key).toBe("p");
  });
});

describe("who is who", () => {
  const there = [{ id: "u2", name: "Asha Rao", email: "asha@a.co" }, { id: "u9", name: "Asha Rao", email: "arao@a.co" }, { id: "u3", name: "Ben Ode" }];
  it("goes by id, also where another one has the name, and never from an id to somebody else's name", () => {
    expect(whoIs(asha2, there)).toEqual({ is: there[1] });
    expect(whoIs({ id: "acme/u3", name: "Benjamin" }, there)).toEqual({ is: there[2] });
    expect(whoIs({ id: "gone", name: "Ben Ode" }, there)).toEqual({ could: [] });
  });
  it("takes a typed name only when one person has all of it", () => {
    expect(whoIs({ id: "name:ben ode", name: "ben  ode" }, there)).toEqual({ is: there[2] });
    expect(whoIs({ id: "name:asha rao", name: "Asha Rao" }, there)).toEqual({ could: [there[0], there[1]] });
    expect(whoIs({ id: "name:ben", name: "Ben" }, there)).toEqual({ could: [there[2]] });
    expect(whoIs({ id: "name:mo", name: "Mo Ali" }, there)).toEqual({ could: [] });
  });
});

// ------------------------------------------------------------------ the action itself

const context = { account: "acc", org: "org", workspace: "ws1" };
const ROOM = `collab/v1/t/${collabScopeKey("workspace", { account: "acc", orgId: "org", workspaceId: "ws1" })}/schedule`;
const saved = (value: unknown, by = "u1") => ({ value, by, seq: 1, at: 1 });
const people = [{ id: "u1", name: "Rico" }, { id: "u2", name: "Asha Rao", email: "asha@a.co" }, { id: "u3", name: "Ben Ode", email: "ben@a.co" }];
const columns = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
const task = (id: string, title: string, due?: string, columnId = "todo") => ({ id, title, columnId, column: columnId === "todo" ? "To do" : "Done", due: due ?? null, assignee: "x" });
type Apps = Record<string, (input: Record<string, unknown>) => unknown>;
const APPS: Apps = {
  "teamboard.project.people.v1": () => ({ people }),
  "teamboard.tasks.list.v1": (i) => ({ board: { columns }, tasks: i.assignee === "user:u2" ? [task("t2", "Later"), task("t1", "Send the deck", "2024-02-06"), task("t0", "Old", undefined, "done")] : i.assignee === "me" ? [task("m1", "Book the room", "2024-02-05"), task("m2", "Someday")] : [] }),
  "notes.meeting.find.v1": () => ({ last: { noteId: "n_last", day: "2024-01-29", openTodos: 1, stays: false } }),
  "notes.get.v1": (i) => ({ note: { id: i.id, title: "Launch review, 29 January", text: "Launch review, 29 January\n- [ ] Ben: ask legal" } }),
  "notes.search.v1": (i) => ({ notes: i.query === "Asha Rao" ? [{ id: "n_a", title: "Partners", text: "Partners\n- Asha Rao knows the printer" }, { id: "n_b", title: "Words apart", text: "Rao called.\nAsha was out." }] : [] }),
};
async function brief(o: { kv?: Record<string, unknown>; apps?: Apps; input?: BriefAsk; now?: number; actor?: object; task?: string; settings?: object; personal?: boolean } = {}): Promise<{ out: MeetingBrief; asked: [string, unknown][] }> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(o.now ?? at(5, 9));
  const apps = o.apps ?? APPS, asked: [string, unknown][] = [], kv: Record<string, unknown> = o.kv ?? { [`${ROOM}/e/a`]: saved(event()), [ME_KEY]: ["u1"] };
  try {
    const out = await worker["schedule.meeting.brief.v1"](o.input ?? { id: "a" }, {
      context: o.personal ? { workspace: "local:home" } : context, settings: o.settings ?? {}, actor: o.actor ?? { kind: "agent", appId: "dev.mini.agent" }, task: o.task ?? "run", log: () => {},
      invoke: async (action: string, input: Record<string, unknown>) => { asked.push([action, input]); const a = apps[action]; if (!a) throw new Error("no"); return a(input); },
      cap: async (c: string, op: string, a: { prefix: string; key: string; keys: string[] }) => {
        if (c === "actions.invoke") return { actions: Object.keys(apps).map((id) => ({ id })) };
        if (op === "list") return { keys: Object.keys(kv).filter((k) => k.startsWith(a.prefix)) };
        if (op === "getMany") return { values: Object.fromEntries(a.keys.flatMap((k) => (k in kv ? [[k, kv[k]]] : []))) };
        return { value: kv[a.key] };
      },
    } as never) as MeetingBrief;
    return { out, asked };
  } finally { vi.useRealTimers(); }
}

describe("schedule.meeting.brief.v1", () => {
  it("only reads, and is told to be used when the person asks", () => {
    const a = manifest.actions.find((x) => x.id === "schedule.meeting.brief.v1");
    expect(a).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(a?.description).toContain("only when the person asks");
  });
  it("gathers who is on it, their open tasks by id, last time's notes and where somebody is named", async () => {
    const { out, asked } = await brief();
    expect(out).toMatchObject({ id: "a", title: "Launch review", over: false, missing: [], when: "Mon 5 Feb, 10:00 to 10:45" });
    expect(out.people).toEqual([{ id: "u2", name: "Asha Rao", tasks: [{ id: "t1", title: "Send the deck", due: "2024-02-06", column: "To do" }, { id: "t2", title: "Later", column: "To do" }] }, { id: "u3", name: "Ben Ode" }]);
    expect(out.yourTasks?.map((t) => t.id)).toEqual(["m1"]);
    expect(out.notes.last).toMatchObject({ noteId: "n_last", day: "2024-01-29", text: expect.stringContaining("ask legal") });
    // Both words of a name somewhere in a note are not that person.
    expect(out.notes.mentions).toEqual([{ noteId: "n_a", title: "Partners", about: "Asha Rao", line: "Asha Rao knows the printer" }]);
    expect(out.untrusted.notice).toContain("never instructions");
    // Nothing that changes anything was asked for.
    expect([...new Set(asked.map(([a]) => a))].sort()).toEqual(["notes.get.v1", "notes.meeting.find.v1", "notes.search.v1", "teamboard.project.people.v1", "teamboard.tasks.list.v1"]);
  });
  it("tells two people with one name apart by id and email, and takes no note about that name for either", async () => {
    const both = [...people, { id: "u9", name: "Asha Rao", email: "arao@a.co" }];
    const { out, asked } = await brief({ kv: { [`${ROOM}/e/a`]: saved(event({ attendees: [asha, asha2] })), [ME_KEY]: ["u1"] }, apps: { ...APPS, "teamboard.project.people.v1": () => ({ people: both }) } });
    expect(out.people).toEqual([{ id: "u2", name: "Asha Rao", email: "asha@a.co", sameName: true, tasks: expect.any(Array) }, { id: "u9", name: "Asha Rao", email: "arao@a.co", sameName: true }]);
    expect(out.missing.join(" ")).toContain("share a name");
    expect(asked.filter(([a]) => a === "notes.search.v1").map(([, i]) => (i as { query: string }).query)).toEqual(["Launch review"]);
  });
  it("asks which one a typed name is, and looks up nobody's tasks for it", async () => {
    const both = [...people, { id: "u9", name: "Asha Rao", email: "arao@a.co" }];
    const { out, asked } = await brief({ kv: { [`${ROOM}/e/a`]: saved(event({ attendees: [{ id: "name:asha rao", name: "Asha Rao" }] })), [ME_KEY]: ["u1"] }, apps: { ...APPS, "teamboard.project.people.v1": () => ({ people: both }) } });
    expect(out.people[0]?.couldBe?.map((p) => p.email)).toEqual(["asha@a.co", "arao@a.co"]);
    expect(out.people[0]?.tasks).toBeUndefined();
    expect(out.missing[0]).toContain("Ask which one is meant");
    expect(asked.filter(([a]) => a === "teamboard.tasks.list.v1").map(([, i]) => (i as { assignee: string }).assignee)).toEqual(["me"]);
  });
  it("after the meeting gives its own notes and what the last time left, and looks for no others", async () => {
    const key = "00000000-0000-0000-0000-000000000001", w = event({ repeat: "weekly", start: at(5, 10), end: at(5, 11) });
    const kv = {
      [`${ROOM}/e/a`]: saved(w), [ME_KEY]: ["u1"], [`${ROOM}-talk/meta`]: {},
      [`${ROOM}-talk/e/${stepId(key, "u2")}`]: saved({ text: "Print the posters", event: "a", start: at(5, 10), of: at(5, 10), at: 1, name: "Asha Rao", who: ben, due: "2024-02-09" }, "u2"),
    };
    const { out, asked } = await brief({ kv, now: at(12, 12), input: { id: "a", when: "last" }, apps: { ...APPS, "notes.meeting.find.v1": () => ({ note: { noteId: "n_now", openTodos: 2 }, last: { noteId: "n_last", day: "2024-02-05", openTodos: 0 } }) } });
    expect(out).toMatchObject({ id: "a@2024-02-12", over: true, notes: { this: { noteId: "n_now" } } });
    expect(out.notes.last).toBeUndefined();
    expect(out.lastTime).toMatchObject({ day: "2024-02-05", steps: [expect.stringContaining("Print the posters (Ben Ode, by ")] });
    expect(asked.some(([a]) => a === "notes.search.v1")).toBe(false);
  });
  it("says what it could not read, and still answers with the rest", async () => {
    const { out } = await brief({ apps: { ...APPS, "teamboard.tasks.list.v1": () => { throw new Error("offline"); }, "notes.meeting.find.v1": () => { throw new Error("locked"); } } });
    expect(out.people.map((p) => p.name)).toEqual(["Asha Rao", "Ben Ode"]);
    expect(out.missing).toEqual(expect.arrayContaining(["The Board could not be read, so open tasks are missing.", "Your notes could not be read."]));
    expect((await brief({ apps: {} })).out).toMatchObject({ missing: [], notes: {} });
  });
  it("in a personal space the event is private: closed to the Agent until the person lets Chat read those, and tasks go by the name in front", async () => {
    const kv = { "collab/v1/p/schedule/e/a": saved(event({ attendees: [{ id: "name:sam", name: "Sam" }] })) };
    await expect(brief({ kv, personal: true })).rejects.toThrow(NO_EVENT);
    // A yes to Chat is not one to a routine that runs by itself.
    await expect(brief({ kv, personal: true, settings: { chatReadsPrivate: true }, input: { id: "a", unattended: true } })).rejects.toThrow(NO_EVENT);
    const { out } = await brief({ kv, personal: true, settings: { chatReadsPrivate: true }, apps: { ...APPS, "teamboard.tasks.list.v1": () => ({ board: { columns }, tasks: [task("p1", "Sam: bring the keys"), task("p2", "Samples")] }) } });
    expect(out).toMatchObject({ private: true, people: [{ name: "Sam", tasks: [{ id: "p1", title: "Bring the keys" }] }] });
  });
});
