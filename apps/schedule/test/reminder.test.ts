// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseActivityCall } from "@mini/sdk/activities";
import { collabScopeKey } from "@mini/types";
import { PRIVATE_ROOM, type Person, type ScheduleEvent, type Stored } from "../src/model";
import { LEAD_MIN, ME_KEY, REMINDER_ACTIVITY_ID, dueReminders, eventIdOfJoin, joinActionId, ownOccurrences, pruneSent, reminderCard, reminderText, readMeIds, remindersOn, withMe } from "../src/reminders";
import { App } from "../src/App";
import { standInRoom } from "./standInRoom";

// The app is drawn at the end of this file with a stand-in for the host: `mini` and the collab room hook are replaced.
const host = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  onSettings: undefined as ((s: Record<string, unknown>) => void) | undefined,
  onScope: undefined as ((s: { key: string; kind: string }) => void) | undefined,
  workspace: "team:first",
  scopeKey: "first",
  selfId: "me" as string | undefined,
  room: vi.fn(),
  call: vi.fn(),
  kv: new Map<string, unknown>(),
  cap: vi.fn(),
}));
vi.mock("@mini/sdk", async (load) => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    get context() { return { account: "fixture", org: undefined, workspace: host.workspace, project: host.scopeKey }; },
    get visible() { return true; },
    onActive: (fn: (active: boolean) => void) => { fn(true); return () => {}; },
    get settings() { return host.settings; },
    on: (name: string, cb: (s: Record<string, unknown>) => void) => {
      if (name !== "settings") return () => {};
      host.onSettings = cb;
      return () => { host.onSettings = undefined; };
    },
    collab: { room: (...asked: unknown[]) => standInRoom(host.room(...asked)), onScope: (fn: typeof host.onScope) => { host.onScope = fn; return () => { host.onScope = undefined; }; } },
    ui: { setTitle: () => {}, openView: () => {} },
    activeInterval: () => () => {},
    cap: host.cap,
    call: host.call,
    request: async () => [],
  },
}));
vi.mock("@mini/kit", async (load) => ({
  ...await load<typeof import("@mini/kit")>(),
  useCollabRoom: () => ({ entries: [], peers: [], readOnly: false, status: "connected" }),
  CollabStatusPill: () => null,
}));

// February 2024 in local time: the 5th is a Monday.
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const MIN = 60_000;
const me: Person = { id: "me-1", name: "Mia" };
const rico: Person = { id: "u1", name: "Rico" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Standup", kind: "meeting", start: at(5, 9), end: at(5, 10), host: rico, attendees: [], ...o });
const stored = (id: string, o: Partial<ScheduleEvent> = {}, isPrivate = false): Stored => ({ id, value: event(o), private: isPrivate, readOnly: true });
const mine = (id: string, o: Partial<ScheduleEvent> = {}) => stored(id, { attendees: [me], ...o });
const NOW = at(5, 8, 55);
const IDS = [me.id];

describe("remindersOn", () => {
  it("is true only for a plain true", () => {
    expect(remindersOn({ meetingReminders: true })).toBe(true);
    for (const v of [false, "true", 1, undefined, null]) expect(remindersOn({ meetingReminders: v })).toBe(false);
    expect(remindersOn({})).toBe(false);
    expect(remindersOn(undefined)).toBe(false);
    expect(remindersOn(null)).toBe(false);
  });
});

describe("dueReminders", () => {
  it("lists an own event 4 minutes away and leaves out one 6 minutes away", () => {
    const events = [mine("near", { start: NOW + 4 * MIN, end: NOW + 30 * MIN }), mine("far", { start: NOW + 6 * MIN, end: NOW + 30 * MIN })];
    expect(dueReminders(events, NOW, IDS, {}).map((d) => d.o.eventId)).toEqual(["near"]);
    expect(LEAD_MIN).toBe(5);
  });

  it("includes an event exactly 5 minutes away", () => {
    expect(dueReminders([mine("edge", { start: NOW + 5 * MIN, end: NOW + 30 * MIN })], NOW, IDS, {})).toHaveLength(1);
  });

  it("leaves out an event that has started or is over", () => {
    const events = [mine("now", { start: NOW, end: NOW + 30 * MIN }), mine("going", { start: NOW - 10 * MIN, end: NOW + 30 * MIN }), mine("over", { start: NOW - 90 * MIN, end: NOW - 30 * MIN })];
    expect(dueReminders(events, NOW, IDS, {})).toEqual([]);
  });

  it("sorts soonest first and breaks ties by id", () => {
    const events = [mine("b", { start: NOW + 3 * MIN, end: NOW + 30 * MIN }), mine("c", { start: NOW + 2 * MIN, end: NOW + 30 * MIN }), mine("a", { start: NOW + 3 * MIN, end: NOW + 30 * MIN })];
    expect(dueReminders(events, NOW, IDS, {}).map((d) => d.o.eventId)).toEqual(["c", "a", "b"]);
  });

  it("skips an occurrence already told and reminds again when the event moves", () => {
    const first = dueReminders([mine("x", { start: NOW + 3 * MIN, end: NOW + 30 * MIN })], NOW, IDS, {});
    expect(first).toHaveLength(1);
    const [one] = first;
    if (!one) throw new Error("expected one reminder");
    const sent = { [one.key]: one.start };
    expect(dueReminders([mine("x", { start: NOW + 3 * MIN, end: NOW + 30 * MIN })], NOW, IDS, sent)).toEqual([]);
    expect(dueReminders([mine("x", { start: NOW + 4 * MIN, end: NOW + 30 * MIN })], NOW, IDS, sent)).toHaveLength(1);
  });

  it("finds today's occurrence of a daily or weekly series and respects skipped days and until", () => {
    const daily = mine("d", { repeat: "daily", start: at(1, 9), end: at(1, 10) });
    expect(dueReminders([daily], NOW, IDS, {}).map((d) => d.o.id)).toEqual(["d@2024-02-05"]);
    const weekly = mine("w", { repeat: "weekly", start: at(5, 9) - 7 * 86_400_000, end: at(5, 10) - 7 * 86_400_000 });
    expect(dueReminders([weekly], NOW, IDS, {})).toHaveLength(1);
    expect(dueReminders([{ ...daily, value: { ...daily.value, skipped: ["2024-02-05"] } }], NOW, IDS, {})).toEqual([]);
    expect(dueReminders([{ ...daily, value: { ...daily.value, until: "2024-02-04" } }], NOW, IDS, {})).toEqual([]);
  });

  it("always counts an Only me or personal-workspace event as the person's own", () => {
    const own = stored("p", { start: NOW + 3 * MIN, end: NOW + 30 * MIN }, true);
    expect(dueReminders([own], NOW, IDS, {})).toHaveLength(1);
    expect(dueReminders([own], NOW, [], {})).toHaveLength(1);
  });

  it("counts a team event only when the person hosts it or is invited, and skips it when their id is unknown", () => {
    const soon = { start: NOW + 3 * MIN, end: NOW + 30 * MIN };
    const events = [stored("hosted", { ...soon, host: me }), mine("invited", soon), stored("other", soon)];
    expect(dueReminders(events, NOW, IDS, {}).map((d) => d.o.eventId).sort()).toEqual(["hosted", "invited"]);
    expect(dueReminders(events, NOW, [], {})).toEqual([]);
    expect(ownOccurrences(events, NOW, IDS).length).toBe(2);
  });
});

describe("reminderText", () => {
  const soon = { start: NOW + 3 * MIN, end: NOW + 30 * MIN };
  const due = (events: Stored[]) => dueReminders(events, NOW, IDS, {});

  it("PRIVACY: a private occurrence is exactly the generic line, with no title, host or names", () => {
    const text = reminderText(due([stored("p", { ...soon, title: "Secret surgery", host: rico, attendees: [me, { id: "u2", name: "Dr Hale" }] }, true)]), NOW, IDS);
    expect(text).toBe("A private event starts in 3 min");
  });

  it("PRIVACY: a team event shows its title and the names, minus the person's own, with +N beyond 3", () => {
    const people = ["Ana", "Bo", "Cy", "Di", "Ed"].map((name, i) => ({ id: `t${i}`, name }));
    expect(reminderText(due([mine("t", { ...soon, title: "Design review", attendees: [me, ...people.slice(0, 1)] })]), NOW, IDS)).toBe("Design review starts in 3 min · with Rico, Ana");
    expect(reminderText(due([mine("t", { ...soon, title: "Offsite", attendees: [me, ...people] })]), NOW, IDS)).toBe("Offsite starts in 3 min · with Rico, Ana, Bo +3");
  });

  it("PRIVACY: when the soonest of several events is private, the line holds no title or name of any event", () => {
    const text = reminderText(due([
      stored("p", { start: NOW + 2 * MIN, end: NOW + 30 * MIN, title: "Private thing" }, true),
      mine("t", { ...soon, title: "Team thing", host: { id: "u9", name: "Zed" } }),
    ]), NOW, IDS);
    expect(text).toBe("A private event starts in 2 min · +1 more");
    for (const secret of ["Private thing", "Team thing", "Zed", "Rico"]) expect(text).not.toContain(secret);
  });

  it("joins several due events into one line ending in the count of the rest", () => {
    const text = reminderText(due([mine("a", { ...soon, title: "A" }), mine("b", { ...soon, title: "B" }), mine("c", { ...soon, title: "C" })]), NOW, IDS);
    expect(text.endsWith(" · +2 more")).toBe(true);
    expect(text.startsWith("A starts in 3 min")).toBe(true);
  });

  it("strips control characters and newlines, caps a long title, stays within 150 characters and keeps the tail", () => {
    const messy = mine("m", { ...soon, title: `Line one\nLine\ttwo\u0007${"x".repeat(300)}` });
    const text = reminderText(due([messy]), NOW, IDS);
    expect(text).not.toMatch(/\p{Cc}/u);
    expect(text.length).toBeLessThanOrEqual(150);
    const long = reminderText(due([messy, mine("n", { ...soon, title: "N" })]), NOW, IDS);
    expect(long.length).toBeLessThanOrEqual(150);
    expect(long.endsWith(" · +1 more")).toBe(true);
    expect(long).toContain("…");
  });

  it("never cuts an emoji in half when it caps a name or the line", () => {
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    // The 30-unit cap on a name falls between the two halves of the emoji.
    const named = reminderText(due([mine("e", { ...soon, title: "Sync", host: { id: "u7", name: `${"a".repeat(29)}\u{1F600}tail` } })]), NOW, IDS);
    expect(named).toBe(`Sync starts in 3 min · with ${"a".repeat(29)}`);
    expect(named).not.toMatch(lone);
    // The 150-unit cap on the whole line falls inside a run of emoji (the cut lands on an odd offset).
    const line = reminderText(due([mine("l", { ...soon, title: `xx${"\u{1F600}".repeat(50)}`, host: { id: "u8", name: "\u{1F600}".repeat(15) } })]), NOW, IDS);
    expect(line.length).toBeLessThanOrEqual(150);
    expect(line).not.toMatch(lone);
  });

  it("says 1 min and never 0 min when the start is under a minute away", () => {
    const text = reminderText(dueReminders([mine("s", { start: NOW + 20_000, end: NOW + 30 * MIN })], NOW, IDS, {}), NOW, IDS);
    expect(text).toContain("in 1 min");
    expect(text).not.toContain("in 0 min");
  });
});

describe("reminderCard", () => {
  const soon = { start: NOW + 3 * MIN, end: NOW + 30 * MIN };
  const link = "https://meet.example/x";
  const due = (events: Stored[]) => dueReminders(events, NOW, IDS, {});

  it("a team event with a link is its title, who is coming, the start time, and a Join button for that event", () => {
    const card = reminderCard(due([mine("evt-1", { ...soon, title: "Design review", link, attendees: [me, { id: "u2", name: "Ana" }] })]), NOW, IDS);
    expect(card).toEqual({ title: "Design review", subtitle: "With Rico, Ana", endsAt: soon.start, staleAt: soon.start + MIN, joinEventId: "evt-1" });
    expect(REMINDER_ACTIVITY_ID).toBe("meeting-reminder");
  });

  it("PRIVACY: a private occurrence has the generic title and no names, and never a Join button, even with a link", () => {
    const card = reminderCard(due([stored("p", { ...soon, title: "Secret surgery", host: rico, attendees: [me], link }, true)]), NOW, IDS);
    expect(card).toEqual({ title: "A private event", subtitle: "Starting soon", endsAt: soon.start, staleAt: soon.start + MIN });
  });

  it("has no Join button for an event with no call, an http link, or an id the action cannot carry", () => {
    expect(reminderCard(due([mine("a", { ...soon })]), NOW, IDS).joinEventId).toBeUndefined();
    expect(reminderCard(due([mine("a", { ...soon, link: "http://meet.example/x" })]), NOW, IDS).joinEventId).toBeUndefined();
    expect(reminderCard(due([mine("A_B", { ...soon, link })]), NOW, IDS).joinEventId).toBeUndefined();
    expect(reminderCard(due([mine("x".repeat(60), { ...soon, link })]), NOW, IDS).joinEventId).toBeUndefined();
  });

  it("with a live session in a team room offers Join", () => {
    const card = reminderCard(due([mine("l", { ...soon, live: true })]), NOW, IDS);
    expect(card.joinEventId).toBe("l");
  });

  it("counts the rest, and the first event decides what is told", () => {
    const card = reminderCard(due([
      mine("a", { start: NOW + 2 * MIN, end: NOW + 30 * MIN, title: "First", link }),
      mine("b", { ...soon, title: "Second" }),
    ]), NOW, IDS);
    expect(card).toMatchObject({ title: "First", subtitle: "With Rico · +1 more", joinEventId: "a" });
    const priv = reminderCard(due([stored("p", { start: NOW + 2 * MIN, end: NOW + 30 * MIN }, true), mine("b", { ...soon, title: "Second" })]), NOW, IDS);
    expect(priv).toMatchObject({ title: "A private event", subtitle: "Starting soon · +1 more" });
    expect(JSON.stringify(priv)).not.toContain("Second");
  });

  it("cuts a long title to 80 and a long subtitle to 120, without control characters, an emoji half or a broken line", () => {
    const names: Person[] = Array.from({ length: 3 }, (_, i) => ({ id: `n${i}`, name: "N".repeat(30) }));
    const [host = rico] = names;
    const card = reminderCard(due([mine("a", { ...soon, title: `${"😀".repeat(100)}\u202e\n`, host, attendees: [me, ...names] })]), NOW, IDS);
    expect([...card.title].length).toBeLessThanOrEqual(80);
    expect(card.title).not.toMatch(/[\u202e\n]/);
    expect([...(card.subtitle ?? "")].length).toBeLessThanOrEqual(120);
  });

  it("an empty title is told as an event", () => {
    expect(reminderCard(due([mine("a", { ...soon, title: "  " })]), NOW, IDS).title).toBe("An event");
  });
});

describe("the Join action id", () => {
  it("round-trips a safe event id and refuses a wrong prefix, an empty, long, uppercase or slashed one, and a non-string", () => {
    expect(joinActionId("abc-123")).toBe("join.abc-123");
    expect(eventIdOfJoin("join.abc-123")).toBe("abc-123");
    expect(joinActionId("x".repeat(59))).toBe(`join.${"x".repeat(59)}`);
    for (const bad of ["x".repeat(60), "", "ABC", "a/b", "a b"]) expect(joinActionId(bad)).toBeNull();
    for (const bad of ["open.abc", "join.", `join.${"x".repeat(60)}`, "join.ABC", "join.a/b", "abc", 5, null, undefined, {}]) expect(eventIdOfJoin(bad)).toBeNull();
  });
});

describe("pruneSent", () => {
  it("drops starts over 2 hours old and caps the map at 200", () => {
    const old = { "o|1": NOW - 3 * 3_600_000, "k|2": NOW - 3_600_000 };
    expect(Object.keys(pruneSent(old, NOW))).toEqual(["k|2"]);
    const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`e${i}|${i}`, NOW + i * MIN]));
    const pruned = pruneSent(many, NOW);
    expect(Object.keys(pruned)).toHaveLength(200);
    expect(pruned["e249|249"]).toBe(NOW + 249 * MIN);
    expect(pruned["e0|0"]).toBeUndefined();
  });
});

// ------------------------------------------------------------------ the worker

const ONLY_ME = "collab/v1/p/schedule-private";
const PERSONAL = "collab/v1/p/schedule";
const teamContext = { account: "acc", org: "org", workspace: "ws1" };
const teamPrefix = (account = "acc") => `collab/v1/t/${collabScopeKey("workspace", { account, orgId: "org", workspaceId: "ws1" })}/schedule`;
const SENT_KEY = "schedule.reminders.sent.v1";
const PROBLEM = "Mini could not turn reminders on. Allow Schedule to use notifications and schedules, then try again.";

type Call = { cap: string; op: string; args: Record<string, unknown> };
function harness(opts: { settings?: Record<string, unknown>; context?: Record<string, unknown>; kv?: Record<string, unknown>; refuse?: string } = {}) {
  const kv = new Map<string, unknown>(Object.entries(opts.kv ?? {}));
  const calls: Call[] = [];
  const log = vi.fn();
  const cap = vi.fn(async (c: string, op: string, args: Record<string, unknown>) => {
    calls.push({ cap: c, op, args });
    if (opts.refuse === c) throw new Error("not allowed");
    if (c === "storage.kv") {
      if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(args.prefix))) };
      if (op === "get") return { value: kv.get(String(args.key)) };
      if (op === "set") { kv.set(String(args.key), args.value); return {}; }
    }
    return {};
  });
  const ctx = { context: opts.context ?? { workspace: "local:home" }, settings: opts.settings ?? { meetingReminders: true }, cap, invoke: async () => undefined, log } as never;
  const islands = () => calls.filter((c) => c.cap === "notify" && c.op === "island").map((c) => c.args);
  const cards = () => calls.filter((c) => c.cap === "notify" && c.op === "activity").map((c) => c.args);
  const writes = () => calls.filter((c) => c.cap === "storage.kv" && c.op === "set").map((c) => c.args.key as string);
  const schedules = () => calls.filter((c) => c.cap === "schedule");
  return { kv, calls, log, ctx, islands, cards, writes, schedules };
}
const saved = (o: Partial<ScheduleEvent>) => ({ value: event(o), seq: 1 });
const worker = async () => (await import("../src/worker")).default;
const tick = async (h: ReturnType<typeof harness>) => (await worker())["schedule.reminder.tick.v1"](undefined, h.ctx);
const sync = async (h: ReturnType<typeof harness>) => (await worker())["schedule.reminder.sync.v1"]({}, h.ctx);
const clock = (now: number) => vi.spyOn(Date, "now").mockReturnValue(now);
const SOON = { start: NOW + 3 * MIN, end: NOW + 30 * MIN };

afterEach(() => { vi.restoreAllMocks(); });

describe("the reminder tick", () => {
  it("with the setting off removes the schedule, reads no events and sends no note", async () => {
    clock(NOW);
    const h = harness({ settings: {}, kv: { [`${ONLY_ME}/e/a`]: saved(SOON) } });
    expect(await tick(h)).toEqual({ told: 0 });
    expect(h.schedules()).toEqual([{ cap: "schedule", op: "remove", args: { id: "meeting-reminders" } }]);
    expect(h.calls.some((c) => c.op === "list")).toBe(false);
    expect(h.islands()).toEqual([]);
  });

  it("with the setting off clears a note it showed earlier, once", async () => {
    clock(NOW);
    const h = harness({ settings: {}, kv: { [SENT_KEY]: { sent: { "me:a|1": 1 }, shown: NOW + 60_000 } } });
    await tick(h);
    expect(h.islands()).toEqual([{ state: "rest", text: "" }]);
    await tick(h);
    expect(h.islands()).toHaveLength(1);
  });

  it("sends one working note, records it, and a second tick in the same minute sends nothing", async () => {
    clock(NOW);
    const h = harness({ kv: { [`${ONLY_ME}/e/a`]: saved(SOON) } });
    expect(await tick(h)).toEqual({ told: 1 });
    expect(h.cards()).toMatchObject([{ op: "start", id: "meeting-reminder", kind: "generic", title: "A private event", subtitle: "Starting soon", endsAt: SOON.start }]);
    expect(h.islands()).toEqual([]);
    expect(h.kv.get(SENT_KEY)).toMatchObject({ sent: { [`me:a|${SOON.start}`]: SOON.start }, shown: SOON.start, via: "activity" });
    expect(await tick(h)).toEqual({ told: 0 });
    expect(h.cards()).toHaveLength(1);
  });

  it("tells Recipes once for each event about to start, a private one with no more than its card says", async () => {
    clock(NOW);
    const sent: unknown[] = [];
    const h = harness({ context: teamContext, kv: { [ME_KEY]: ["me-1"], [`${teamPrefix()}/e/t`]: saved({ ...SOON, title: "Plan the week", attendees: [me] }), [`${ONLY_ME}/e/a`]: saved({ ...SOON, start: SOON.start + MIN, title: "Hidden diagnosis" }) } });
    const plain = h.ctx as unknown as { cap: (c: string, op: string, a: Record<string, unknown>) => Promise<unknown> };
    h.ctx = { ...plain, actor: { kind: "app", appId: "dev.mini.schedule" }, cap: async (c: string, op: string, a: Record<string, unknown>) => (c === "actions.invoke" ? { actions: [{ id: "recipes.trigger.event.v1" }] } : plain.cap(c, op, a)), invoke: async (_: string, i: unknown) => { sent.push(i); } } as never;
    await tick(h);
    await tick(h);
    expect(sent).toEqual([
      { event: "schedule.event.starting", payload: { eventId: "t", title: "Plan the week", startsAt: SOON.start } },
      { event: "schedule.event.starting", payload: { title: "A private event", startsAt: SOON.start + MIN } },
    ]);
  });

  it("names an Only me event to Recipes only once the person lets recipes read those, never on a yes to Chat alone, and never on its card", async () => {
    for (const [settings, title] of [[{ chatReadsPrivate: true }, "A private event"], [{ recipesReadPrivate: true }, "Budget review"]] as const) {
    clock(NOW);
    const sent: { payload: unknown }[] = [];
    const h = harness({ settings: { meetingReminders: true, ...settings }, kv: { [`${ONLY_ME}/e/a`]: saved({ ...SOON, title: "Budget review" }) } });
    const plain = h.ctx as unknown as { cap: (c: string, op: string, a: Record<string, unknown>) => Promise<unknown> };
    h.ctx = { ...plain, actor: { kind: "app", appId: "dev.mini.schedule" }, cap: async (c: string, op: string, a: Record<string, unknown>) => (c === "actions.invoke" ? { actions: [{ id: "recipes.trigger.event.v1" }] } : plain.cap(c, op, a)), invoke: async (_: string, i: { payload: unknown }) => { sent.push(i); } } as never;
    await tick(h);
    expect(sent.map((s) => s.payload)).toEqual([{ title, startsAt: SOON.start }]);
    expect(h.cards()).toMatchObject([{ title: "A private event" }]);
    }
  });

  it("PRIVACY: an Only me event puts no title or name in the island, the log or anything it writes", async () => {
    clock(NOW);
    const h = harness({ kv: { [`${ONLY_ME}/e/a`]: saved({ ...SOON, title: "Hidden diagnosis", host: { id: "u7", name: "Dr Quill" }, attendees: [{ id: "u8", name: "Pat Ient" }] }) } });
    await tick(h);
    const seen = JSON.stringify([h.cards(), h.islands(), h.log.mock.calls, [...h.kv.entries()].filter(([k]) => !k.startsWith("collab/"))]);
    for (const secret of ["Hidden diagnosis", "Dr Quill", "Pat Ient"]) expect(seen).not.toContain(secret);
    expect(h.cards()).toMatchObject([{ op: "start", id: "meeting-reminder", kind: "generic", title: "A private event", subtitle: "Starting soon", endsAt: SOON.start }]);
    expect(h.cards()[0]).not.toHaveProperty("actions");
  });

  it("treats a personal-workspace room like Only me", async () => {
    clock(NOW);
    const h = harness({ kv: { [`${PERSONAL}/e/a`]: saved({ ...SOON, title: "Home thing" }) } });
    await tick(h);
    expect(h.cards()).toMatchObject([{ op: "start", id: "meeting-reminder", kind: "generic", title: "A private event", subtitle: "Starting soon", endsAt: SOON.start }]);
    expect(h.cards()[0]).not.toHaveProperty("actions");
  });

  it("shows a team event's title and names only to people who host or are invited, once their id is saved", async () => {
    clock(NOW);
    const team = { [`${teamPrefix()}/e/t`]: saved({ ...SOON, title: "Design review", attendees: [me] }) };
    const h = harness({ context: teamContext, kv: team });
    expect(await tick(h)).toEqual({ told: 0 });
    expect(h.cards()).toEqual([]);
    h.kv.set(ME_KEY, [me.id]);
    expect(await tick(h)).toEqual({ told: 1 });
    expect(h.cards()).toMatchObject([{ op: "start", title: "Design review", subtitle: "With Rico", endsAt: SOON.start }]);
  });

  it("goes on with the time left once the event has started, says when it is nearly over, and leaves when the time is up", async () => {
    const h = harness({ context: teamContext, kv: { [ME_KEY]: [me.id], [`${teamPrefix()}/e/t`]: saved({ ...SOON, title: "Layoffs round two", attendees: [me], link: "https://meet.example/x" }) } });
    clock(NOW);
    await tick(h);
    clock(SOON.start + MIN);
    await tick(h);
    await tick(h);
    expect(h.cards().slice(1)).toEqual([{
      op: "update", id: "meeting-reminder", title: "Your meeting is on", subtitle: "Counting down to the end", priority: "normal", tint: null,
      startedAt: SOON.start, endsAt: SOON.end, staleAt: SOON.end + 2 * MIN, actions: [{ id: "join.t", label: "Join" }],
    }]);
    clock(SOON.end - 4 * MIN);
    await tick(h);
    await tick(h);
    expect(h.cards().slice(2)).toMatchObject([{ op: "update", subtitle: "Ends in a few minutes", tint: "warn" }]);
    clock(SOON.end);
    await tick(h);
    await tick(h);
    expect(h.cards().slice(3)).toEqual([{ op: "end", id: "meeting-reminder", final: { title: "The planned time is up", subtitle: "Your event was planned to end now", icon: "clock" }, dismissAfterMs: 20_000 }]);
    expect(h.kv.get(SENT_KEY)).toEqual({ sent: { [`t|${SOON.start}`]: SOON.start }, asked: expect.anything() });
    // PRIVACY: nothing that names the meeting stays up while it runs (a screen is often shared then).
    expect(JSON.stringify(h.cards().slice(1))).not.toMatch(/Layoffs|Rico/);
    for (const c of h.cards()) expect(parseActivityCall(c)).toMatchObject({ ok: true, ignored: [] });
    expect(h.islands()).toEqual([]);
  });

  it("follows an end that moves, and leaves without a word when the event is gone", async () => {
    const key = `${ONLY_ME}/e/a`;
    const h = harness({ kv: { [key]: saved(SOON) } });
    clock(NOW);
    await tick(h);
    clock(SOON.start + MIN);
    await tick(h);
    expect(h.cards().at(-1)).toMatchObject({ op: "update", title: "Your event is on", actions: null });
    h.kv.set(key, saved({ ...SOON, end: SOON.end + 30 * MIN }));
    await tick(h);
    expect(h.cards().at(-1)).toMatchObject({ op: "update", endsAt: SOON.end + 30 * MIN });
    h.kv.delete(key);
    await tick(h);
    await tick(h);
    expect(h.cards().slice(3)).toEqual([{ op: "end", id: "meeting-reminder", dismissAfterMs: 0 }]);
  });

  it("takes the card down at the start of an entry that lasts most of the day, and shows nothing for one never reminded of", async () => {
    const h = harness({ kv: { [`${ONLY_ME}/e/a`]: saved({ ...SOON, end: SOON.start + 8 * 60 * MIN }) } });
    clock(NOW);
    await tick(h);
    clock(SOON.start + MIN);
    await tick(h);
    expect(h.cards()).toMatchObject([{ op: "start" }, { op: "end", dismissAfterMs: 0 }]);
    const late = harness({ kv: { [`${ONLY_ME}/e/a`]: saved(SOON) } });
    await tick(late);
    expect(late.cards()).toEqual([]);
  });

  it("the next event's reminder takes the place of the one that is on", async () => {
    const next = { start: SOON.end, end: SOON.end + 30 * MIN };
    const h = harness({ kv: { [`${ONLY_ME}/e/a`]: saved(SOON), [`${ONLY_ME}/e/b`]: saved(next) } });
    clock(NOW);
    await tick(h);
    clock(SOON.start + MIN);
    await tick(h);
    clock(SOON.end - 4 * MIN);
    expect(await tick(h)).toEqual({ told: 1 });
    await tick(h);
    clock(next.start);
    await tick(h);
    expect(h.cards().map((c) => [c.op, c.endsAt])).toEqual([["start", SOON.start], ["update", SOON.end], ["start", next.start], ["update", next.end]]);
  });

  it("does not record the reminder when the island call is refused, so the next minute tries again", async () => {
    clock(NOW);
    const h = harness({ kv: { [`${ONLY_ME}/e/a`]: saved(SOON) }, refuse: "notify" });
    expect(await tick(h)).toEqual({ told: 0 });
    expect(h.writes()).toEqual([]);
    expect(h.kv.has(SENT_KEY)).toBe(false);
  });

  it("writes only its own keys, never a collab key", async () => {
    const h = harness({ kv: { [`${ONLY_ME}/e/a`]: saved(SOON) } });
    clock(NOW);
    await tick(h);
    clock(SOON.start + MIN);
    await tick(h);
    expect(h.writes().length).toBeGreaterThan(0);
    for (const key of h.writes()) expect([ME_KEY, SENT_KEY]).toContain(key);
    expect(h.calls.every((c) => ["storage.kv", "notify", "schedule"].includes(c.cap) || (c.cap === "actions.invoke" && c.op === "list"))).toBe(true);
  });

  it("ignores events of other accounts", async () => {
    clock(NOW);
    const h = harness({
      context: teamContext,
      kv: { [ME_KEY]: [me.id], [`${teamPrefix("other")}/e/t`]: saved({ ...SOON, attendees: [me] }), [`${teamPrefix()}/e/ok`]: saved({ ...SOON, title: "Mine", attendees: [me] }) },
    });
    await tick(h);
    expect(h.cards()).toMatchObject([{ title: "Mine", subtitle: "With Rico" }]);
  });

  it("starts a card with a countdown, a stale time and a Join button for a team event with a call", async () => {
    clock(NOW);
    const h = harness({ context: teamContext, kv: { [ME_KEY]: [me.id], [`${teamPrefix()}/e/t`]: saved({ ...SOON, title: "Design review", attendees: [me], link: "https://meet.example/x" }) } });
    await tick(h);
    expect(h.cards()).toEqual([{
      op: "start", id: "meeting-reminder", kind: "generic", title: "Design review", subtitle: "With Rico", icon: "cal", priority: "high",
      startedAt: NOW, endsAt: SOON.start, staleAt: SOON.start + MIN, actions: [{ id: "join.t", label: "Join" }],
    }]);
  });

  it("falls back to the one text line when the card is refused", async () => {
    clock(NOW);
    const h = harness({ kv: { [`${ONLY_ME}/e/a`]: saved(SOON) } });
    const cap = h.ctx as unknown as { cap: (c: string, op: string, a: Record<string, unknown>) => Promise<unknown> };
    const inner = cap.cap;
    cap.cap = async (c, op, a) => { if (op === "activity") throw new Error("no"); return inner(c, op, a); };
    expect(await tick(h)).toEqual({ told: 1 });
    expect(h.islands()).toEqual([{ state: "working", text: "A private event starts in 3 min" }]);
    expect(h.kv.get(SENT_KEY)).toMatchObject({ shown: SOON.start, via: "island" });
    clock(SOON.start + MIN);
    await tick(h);
    expect(h.islands()).toEqual([{ state: "working", text: "A private event starts in 3 min" }, { state: "rest", text: "" }]);
  });

  it("ends an earlier card when a later reminder can only be shown as the text line", async () => {
    clock(NOW);
    const h = harness({ kv: { [`${ONLY_ME}/e/a`]: saved(SOON), [SENT_KEY]: { sent: {}, shown: NOW + MIN, via: "activity" } } });
    const cap = h.ctx as unknown as { cap: (c: string, op: string, a: Record<string, unknown>) => Promise<unknown> };
    const inner = cap.cap;
    cap.cap = async (c, op, a) => { if (op === "activity" && a.op === "start") throw new Error("no"); return inner(c, op, a); };
    await tick(h);
    expect(h.islands()).toEqual([{ state: "working", text: "A private event starts in 3 min" }]);
    expect(h.cards().filter((c) => c.op === "end")).toEqual([{ op: "end", id: "meeting-reminder", dismissAfterMs: 0 }]);
    expect(h.kv.get(SENT_KEY)).toMatchObject({ via: "island" });
  });

  it("takes a card down with an end that leaves nothing behind, and clears a line an older version wrote", async () => {
    clock(NOW);
    const card = harness({ kv: { [SENT_KEY]: { sent: {}, shown: NOW - 1, via: "activity" } } });
    await tick(card);
    expect(card.cards()).toEqual([{ op: "end", id: "meeting-reminder", dismissAfterMs: 0 }]);
    expect(card.islands()).toEqual([]);
    expect(card.kv.get(SENT_KEY)).toEqual({ sent: {} });
    const old = harness({ kv: { [SENT_KEY]: { sent: {}, shown: NOW - 1 } } });
    await tick(old);
    expect(old.islands()).toEqual([{ state: "rest", text: "" }]);
    expect(old.cards()).toEqual([]);
  });

  it("with the setting off takes down a card it showed earlier", async () => {
    clock(NOW);
    const h = harness({ settings: {}, kv: { [SENT_KEY]: { sent: {}, shown: NOW + 60_000, via: "activity" } } });
    await tick(h);
    expect(h.cards()).toEqual([{ op: "end", id: "meeting-reminder", dismissAfterMs: 0 }]);
  });

  it("turning reminders off in the app takes down a card too", async () => {
    const h = harness({ settings: {}, kv: { [SENT_KEY]: { sent: {}, shown: NOW + 60_000, via: "activity" } } });
    await sync(h);
    expect(h.cards()).toEqual([{ op: "end", id: "meeting-reminder", dismissAfterMs: 0 }]);
  });

  it("clears an older text line when the next reminder is a card", async () => {
    clock(NOW);
    const h = harness({ kv: { [`${ONLY_ME}/e/a`]: saved(SOON), [SENT_KEY]: { sent: {}, shown: NOW + 1000 } } });
    await tick(h);
    expect(h.islands()).toEqual([{ state: "rest", text: "" }]);
    expect(h.cards()).toHaveLength(1);
  });
});

describe("the reminder sync", () => {
  it("on arms one schedule that checks every minute and takes nothing to fill in", async () => {
    const h = harness();
    expect(await sync(h)).toEqual({ on: true });
    expect(await sync(h)).toEqual({ on: true });
    expect(h.schedules()[0]).toEqual({
      cap: "schedule", op: "set",
      args: { id: "meeting-reminders", every: 1, catchUp: false, action: "schedule.reminder.tick.v1", input: {}, label: "Meeting reminders", enabled: true },
    });
    expect(h.writes()).toEqual([]);
  });

  it("off removes the schedule", async () => {
    const h = harness({ settings: { meetingReminders: false } });
    expect(await sync(h)).toEqual({ on: false });
    expect(h.schedules()).toEqual([{ cap: "schedule", op: "remove", args: { id: "meeting-reminders" } }]);
    expect(h.kv.has(ME_KEY)).toBe(false);
  });

  it.each(["schedule"])("says so in plain words instead of throwing when %s is refused", async (refuse) => {
    const h = harness({ refuse });
    expect(await sync(h)).toEqual({ on: false, problem: PROBLEM });
  });
});

describe("who the person is, as the screen saves it", () => {
  it("keeps the newest id last, at most 8, and ignores a non-string, empty or over-long id", () => {
    let list: string[] = [];
    for (let i = 0; i < 10; i++) list = withMe(list, `id${i}`) ?? list;
    expect(list).toEqual(["id2", "id3", "id4", "id5", "id6", "id7", "id8", "id9"]);
    for (const bad of [42, "", "x".repeat(201), undefined, "id9"]) expect(withMe(list, bad)).toBeNull();
    expect(withMe(list, "id3")).toEqual(["id2", "id4", "id5", "id6", "id7", "id8", "id9", "id3"]);
  });
  it("reads only strings back", () => {
    expect(readMeIds(["a", 1, null, "b"])).toEqual(["a", "b"]);
    expect(readMeIds("a")).toEqual([]);
  });
});

describe("the Up next widget", () => {
  it("still only lists and gets", async () => {
    clock(NOW);
    const h = harness({ settings: {}, kv: { [`${ONLY_ME}/e/a`]: saved(SOON) } });
    const shown = await (await worker())["schedule.widget.next.v1"](undefined, h.ctx);
    expect(shown.items?.map((i) => [i.title, i.private])).toEqual([["Standup", true]]);
    expect(h.calls.every((c) => c.op === "list" || c.op === "get")).toBe(true);
  });
});

// ------------------------------------------------------------------ the manifest

describe("the reminder setting in the manifest", () => {
  const manifest = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../manifest.json"), "utf8")) as {
    capabilities: { id: string }[];
    settings: { key: string; type: string; default?: unknown }[];
  };
  const setting = manifest.settings.find((s) => s.key === "meetingReminders");

  it("is an on/off switch that is off by default", () => {
    expect(setting).toMatchObject({ key: "meetingReminders", type: "boolean", default: false });
  });
  it("is the key the code reads", () => {
    expect(remindersOn({ [setting?.key ?? ""]: true })).toBe(true);
    expect(remindersOn({ [setting?.key ?? ""]: false })).toBe(false);
  });
  it("asks for the notify and schedule permissions the check needs", () => {
    const ids = manifest.capabilities.map((c) => c.id);
    expect(ids).toContain("notify");
    expect(ids).toContain("schedule");
  });
});

// ------------------------------------------------------------------ the app arms the check

const SYNC = "schedule.reminder.sync.v1";

describe("the app turns the check on and off", () => {
  let root: HTMLDivElement;
  let reply: { on: boolean; problem?: string };
  const syncs = () => host.call.mock.calls.filter(([action]) => action === SYNC);
  const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const open = async () => {
    await act(async () => render(createElement(App, {}), root));
    await vi.waitFor(() => expect(host.room).toHaveBeenCalled());
    await settle();
  };
  const setSetting = async (on: boolean) => {
    host.settings = { meetingReminders: on };
    await act(async () => host.onSettings?.(host.settings));
    await settle();
  };

  beforeEach(() => {
    root = document.createElement("div");
    document.body.append(root);
    host.settings = {};
    host.workspace = "team:first";
    host.scopeKey = "first";
    host.selfId = "me";
    reply = { on: true };
    host.room.mockReset();
    host.call.mockReset();
    host.kv.clear();
    host.cap.mockReset();
    host.cap.mockImplementation(async (_c: string, op: string, args: { key: string; value?: unknown }) => {
      if (op === "set") { host.kv.set(args.key, args.value); return {}; }
      return { value: host.kv.get(args.key) };
    });
    host.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM
      ? { scope: { key: "private", label: { workspace: "Me" }, kind: "personal" }, status: "connected", close: vi.fn(), update: vi.fn(), remove: vi.fn(), get: vi.fn() }
      : {
        scope: { key: host.scopeKey, label: { workspace: "Team" }, kind: host.workspace.startsWith("local:") ? "personal" : "workspace", self: host.selfId ? { id: host.selfId, name: "Rico" } : undefined },
        status: "connected", close: vi.fn(), update: vi.fn(), remove: vi.fn(), get: vi.fn(),
      });
    host.call.mockImplementation(async (action: string) => action === SYNC ? reply : Promise.reject(new Error("not here")));
  });
  afterEach(async () => {
    await act(() => render(null, root));
    root.remove();
  });

  it("asks nothing while the setting is off, even when it is switched off again", async () => {
    await open();
    expect(syncs()).toHaveLength(0);
    await setSetting(false);
    expect(syncs()).toHaveLength(0);
  });

  it("saves who the person is, then turns the check on with nothing to fill in, once", async () => {
    await open();
    await setSetting(true);
    expect(syncs()).toEqual([[SYNC, {}]]);
    expect(host.kv.get(ME_KEY)).toEqual(["me"]);
    await setSetting(true);
    expect(syncs()).toHaveLength(1);
  });

  it("turns the check on when the app opens with the setting already on", async () => {
    host.settings = { meetingReminders: true };
    await open();
    expect(syncs()).toEqual([[SYNC, {}]]);
  });

  it("saves no name in a workspace that has no teammates", async () => {
    host.workspace = "local:home";
    host.selfId = undefined;
    await open();
    await setSetting(true);
    expect(syncs()).toEqual([[SYNC, {}]]);
    expect(host.kv.has(ME_KEY)).toBe(false);
  });

  it("still turns the check on when who the person is cannot be saved", async () => {
    host.cap.mockRejectedValue(new Error("no storage"));
    await open();
    await setSetting(true);
    expect(syncs()).toEqual([[SYNC, {}]]);
  });

  it("saves nothing when the check is taken away", async () => {
    await open();
    await setSetting(true);
    host.kv.clear();
    await setSetting(false);
    expect(syncs()).toHaveLength(2);
    expect(host.kv.has(ME_KEY)).toBe(false);
  });

  it("shows the plain-words problem when Mini refuses", async () => {
    reply = { on: false, problem: PROBLEM };
    await open();
    await setSetting(true);
    const banner = root.querySelector(".notice");
    expect(banner?.getAttribute("data-tone")).toBe("danger");
    expect(banner?.textContent).toContain(PROBLEM);
  });

  it("asks again to take the check away when the setting is turned off", async () => {
    await open();
    await setSetting(true);
    await setSetting(false);
    expect(syncs()).toHaveLength(2);
    await setSetting(true);
    expect(syncs()).toHaveLength(3);
  });

  it("asks again in another workspace of the same account, because each workspace keeps its own check", async () => {
    await open();
    await setSetting(true);
    expect(syncs()).toHaveLength(1);
    host.workspace = "team:second";
    host.scopeKey = "second";
    await act(async () => host.onScope?.({ key: "second", kind: "workspace" }));
    await settle();
    expect(syncs()).toEqual([[SYNC, {}], [SYNC, {}]]);
  });
});
