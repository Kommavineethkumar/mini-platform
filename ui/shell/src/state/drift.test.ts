// @vitest-environment happy-dom
// Rooms that drift (state/drift.ts): what pulls on a room, the Pull order, the "why here" line, and holding an order still.
import { describe, expect, it } from "vitest";
import {
  AWAY_MS, DUE_AFTER_MS, DUE_AHEAD_MS, RETURNS_MIN, dueWhen, holdOrder, isDriftSort, isWaitingRun, needsYou, placeInView, pullFacts, pullOrder, pullReason,
  recencyPlan, type DriftWorld, type PullRequest, type RoomPull,
} from "./drift";
import type { ShellLayout, ViewItem } from "./layout";
import { orderedRooms, roomFromArrangement, type Room } from "./rooms";
import type { SbEntry } from "./sidebarModel";

const AGENT = "dev.mini.agent";
const T0 = new Date(2026, 11, 9, 14, 0).getTime();
const HOUR = 3_600_000;
const v = (id: string, appId = id, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const e = (appId: string, id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: `${appId} ${id}`, ...extra });

/** A room whose panes show `apps` and whose explicit members are `members`, last visited `visitedAt`. */
function room(id: string, name: string, visitedAt: number, o: { apps?: string[]; members?: SbEntry[]; visits?: number[]; pinned?: boolean; order?: number } = {}): Room {
  const apps = o.apps ?? ["browser", "editor"];
  const l: ShellLayout = { mode: Math.min(3, apps.length) as 1 | 2 | 3, items: apps.map((a, i) => v(`${id}${i}`, a)) };
  const r = roomFromArrangement(l, [], { maxCols: 3, now: T0 - 10 * HOUR }, { id, name, origin: "save" });
  return {
    ...r,
    members: (o.members ?? []).map((m) => ({ appId: m.appId, id: m.id })),
    visitedAt,
    visits: o.visits ?? [visitedAt],
    pinned: !!o.pinned,
    ...(o.order !== undefined ? { order: o.order } : {}),
  };
}
const req = (id: string, actor: PullRequest["actor"], o: Partial<PullRequest> = {}): PullRequest => ({ id, status: "pending", actor, expiresAt: T0 + HOUR, ...o });
const world = (o: Partial<DriftWorld>): DriftWorld => ({ now: T0, rooms: [], entries: [], requests: [], events: [], ...o });
const one = (m: ReadonlyMap<string, RoomPull>, id: string): RoomPull => { const p = m.get(id); if (!p) throw new Error(`no facts for ${id}`); return p; };
const pull = (o: Partial<RoomPull> = {}): RoomPull => ({ approvals: 0, waiting: 0, replies: 0, due: null, returns: 0, ...o });

describe("the choice", () => {
  it("knows its two values and nothing else", () => {
    expect(isDriftSort("recent")).toBe(true);
    expect(isDriftSort("pull")).toBe(true);
    expect(isDriftSort("weight")).toBe(false);
    expect(isDriftSort(null)).toBe(false);
    expect(AWAY_MS).toBeGreaterThan(0);
  });
});

describe("what pulls on a room", () => {
  const chat = e(AGENT, "c1", { kind: "chat", state: { unread: true, agent: true } });
  const run = e(AGENT, "run:r1", { kind: "run", parentId: "c1", state: { agent: true, loading: false } });

  it("an Agent run's approval belongs to the room that holds its chat, and the run and its chat are not counted again", () => {
    const mail = room("rm_mail0000", "Mail triage", T0 - HOUR, { apps: [AGENT, "browser"], members: [chat] });
    const docs = room("rm_docs0000", "Docs", T0 - 2 * HOUR, { apps: [AGENT, "editor"] });
    const f = pullFacts(world({ rooms: [mail, docs], entries: [chat, run], requests: [req("q1", { kind: "agent", runId: "r1", appId: AGENT })] }));
    expect(f.get(mail.id)).toMatchObject({ approvals: 1, waiting: 0, replies: 0 });
    expect(f.get(docs.id)).toMatchObject({ approvals: 0, waiting: 0, replies: 0 });
    expect(pullReason(one(f, mail.id), T0)).toBe("Waiting on you: 1 approval");
  });

  it("a run waiting with no approval in hand counts as a run, and its chat's unread mark is not also a reply", () => {
    const mail = room("rm_mail0000", "Mail triage", T0 - HOUR, { members: [chat] });
    const f = pullFacts(world({ rooms: [mail], entries: [chat, run] }));
    expect(f.get(mail.id)).toMatchObject({ approvals: 0, waiting: 1, replies: 0 });
    expect(pullReason(one(f, mail.id), T0)).toBe("Waiting on you: 1 run");
    // A run that is still working is not waiting on anyone.
    expect(isWaitingRun({ ...run, state: { agent: true, loading: true } })).toBe(false);
    expect(isWaitingRun({ ...run, state: { unread: true } })).toBe(false);
  });

  it("an approval from an app goes to a room only when exactly one room shows that app", () => {
    const a = room("rm_aaaa0000", "Ops", T0, { apps: ["term", "browser"] });
    const b = room("rm_bbbb0000", "Read", T0, { apps: ["browser", "editor"] });
    const single = pullFacts(world({ rooms: [a, b], requests: [req("q1", { kind: "app", appId: "term" })] }));
    expect(one(single, a.id).approvals).toBe(1);
    const two = pullFacts(world({ rooms: [a, b], requests: [req("q2", { kind: "app", appId: "browser" })] }));
    expect(one(two, a.id).approvals + one(two, b.id).approvals).toBe(0);
  });

  it("answered, expired and system requests pull nothing", () => {
    const a = room("rm_aaaa0000", "Ops", T0, { apps: ["term"] });
    const f = pullFacts(world({
      rooms: [a],
      requests: [
        req("q1", { kind: "app", appId: "term" }, { status: "allowed" }),
        req("q2", { kind: "app", appId: "term" }, { expiresAt: T0 - 1 }),
        req("q3", { kind: "system" }),
      ],
    }));
    expect(one(f, a.id).approvals).toBe(0);
  });

  it("an unread row is a reply; a private or redacted row is never read", () => {
    const tab = e("browser", "t1", { state: { unread: true } });
    const hush = e("browser", "t2", { state: { unread: true }, private: true });
    const red = e("browser", "t3", { state: { unread: true }, redacted: true });
    const r = room("rm_aaaa0000", "Reading", T0, { members: [tab, hush, red] });
    const f = pullFacts(world({ rooms: [r], entries: [tab, hush, red] }));
    expect(one(f, r.id).replies).toBe(1);
    expect(pullReason(one(f, r.id), T0)).toBe("Waiting on you: 1 reply");
  });

  it("a Schedule event that names the room is due from an hour before until a quarter hour after; a private event never", () => {
    const r = room("rm_aaaa0000", "Design review", T0);
    const ev = (id: string, start: number, extra = {}) => ({ id, title: "Weekly design review", start, ...extra });
    const at = (events: DriftWorld["events"]) => one(pullFacts(world({ rooms: [r], events })), r.id).due;
    expect(at([ev("e1", T0 + 10 * 60_000)])).toEqual({ title: "Weekly design review", start: T0 + 10 * 60_000 });
    expect(at([ev("e1", T0 + DUE_AHEAD_MS + 60_000)])).toBeNull();
    expect(at([ev("e1", T0 - DUE_AFTER_MS - 60_000)])).toBeNull();
    expect(at([ev("e1", T0 + 10 * 60_000, { private: true })])).toBeNull();
    expect(at([{ id: "e2", title: "Lunch", start: T0 }])).toBeNull();
    // The soonest of two.
    expect(at([ev("e1", T0 + 40 * 60_000), ev("e2", T0 + 5 * 60_000)])?.start).toBe(T0 + 5 * 60_000);
  });

  it("counts visits today only", () => {
    const today = new Date(T0); today.setHours(0, 0, 0, 0);
    const r = room("rm_aaaa0000", "Planning", T0, { visits: [today.getTime() - 1, today.getTime() + 1, T0 - HOUR, T0] });
    expect(one(pullFacts(world({ rooms: [r] })), r.id).returns).toBe(3);
  });
});

describe("the why-here line", () => {
  it("names what waits, then what is due, then coming back, and says nothing otherwise", () => {
    expect(pullReason(pull({ approvals: 2, replies: 1 }), T0)).toBe("Waiting on you: 2 approvals, 1 reply");
    expect(pullReason(pull({ waiting: 2, replies: 3 }), T0)).toBe("Waiting on you: 2 runs, 3 replies");
    expect(pullReason(pull({ due: { title: "Standup", start: T0 + 10 * 60_000 } }), T0)).toBe("Standup starts in 10 minutes");
    expect(pullReason(pull({ due: { title: "Standup", start: T0 } }), T0)).toBe("Standup starts now");
    expect(pullReason(pull({ due: { title: "Standup", start: T0 - 60_000 } }), T0)).toBe("Standup started 1 minute ago");
    expect(pullReason(pull({ returns: 4 }), T0)).toBe("You came back 4 times today");
    expect(pullReason(pull({ returns: RETURNS_MIN - 1 }), T0)).toBe("");
    expect(dueWhen(T0 + 60_000, T0)).toBe("in 1 minute");
    expect(needsYou(pull({ due: { title: "x", start: T0 } }))).toBe(true);
    expect(needsYou(pull({ returns: 9 }))).toBe(false);
  });
});

describe("the Pull order", () => {
  const a = room("rm_aaaa0000", "Docs and review", T0 - 10 * 60_000);
  const b = room("rm_bbbb0000", "Run and watch", T0 - HOUR);
  const c = room("rm_cccc0000", "Mail triage", T0 - 2 * HOUR);
  const d = room("rm_dddd0000", "Planning", T0 - 3 * HOUR);

  it("rooms that need you first, then rooms you keep coming back to, then Recency; only rows that moved up say why", () => {
    const recency = orderedRooms([a, b, c, d]);
    expect(recency.map((r) => r.id)).toEqual([a.id, b.id, c.id, d.id]);
    const facts = new Map([[c.id, pull({ approvals: 1 })], [d.id, pull({ returns: 4 })], [b.id, pull({ returns: 1 })]]);
    const plan = pullOrder(recency, facts, T0);
    expect(plan.ids).toEqual([c.id, d.id, a.id, b.id]);
    expect(plan.why).toEqual({ [c.id]: "Waiting on you: 1 approval", [d.id]: "You came back 4 times today" });
  });

  it("weighs approvals and runs over something due over replies, and keeps Recency between equals", () => {
    const recency = [a, b, c, d];
    const facts = new Map([
      [a.id, pull({ replies: 3 })],
      [b.id, pull({ due: { title: "Run and watch sync", start: T0 + 5 * 60_000 } })],
      [c.id, pull({ waiting: 1 })],
    ]);
    expect(pullOrder(recency, facts, T0).ids).toEqual([c.id, b.id, a.id, d.id]);
    expect(pullOrder(recency, new Map(), T0).ids).toEqual(recency.map((r) => r.id));
    expect(pullOrder(recency, new Map(), T0).why).toEqual({});
  });

  it("placed rooms stay in their slots", () => {
    const pa = { ...a, pinned: true, order: 0 };
    const recency = orderedRooms([pa, b, c, d]);
    const plan = pullOrder(recency, new Map([[d.id, pull({ approvals: 1 })], [pa.id, pull({ approvals: 5 })]]), T0);
    expect(plan.ids).toEqual([pa.id, d.id, b.id, c.id]);
    expect(plan.why[pa.id]).toBeUndefined();
  });

  it("Recency is the list as given, with no lines", () => {
    expect(recencyPlan([b, a])).toEqual({ ids: [b.id, a.id], why: {} });
  });
});

describe("holding the order still", () => {
  it("keeps the drawn order and lines, drops what is gone, and puts a new row in at its fresh place", () => {
    const prev = { ids: ["a", "b", "c"], why: { b: "Waiting on you: 1 reply" } };
    const fresh = { ids: ["c", "d", "a"], why: { c: "You came back 3 times today", d: "Waiting on you: 1 approval" } };
    expect(holdOrder(prev, fresh)).toEqual({ ids: ["a", "d", "c"], why: { d: "Waiting on you: 1 approval" } });
    expect(holdOrder(prev, { ids: ["a", "b", "c"], why: {} })).toEqual(prev);
  });
});

describe("placing in the order drawn", () => {
  it("places the rooms above and the moved room, as they will show", () => {
    expect(placeInView(["c", "d", "a", "b"], "a", -1)).toEqual(["c", "a"]);
    expect(placeInView(["c", "d", "a", "b"], "c", 1)).toEqual(["d", "c"]);
    expect(placeInView(["c", "d"], "c", -1)).toBeNull();
    expect(placeInView(["c", "d"], "d", 1)).toBeNull();
    expect(placeInView(["c", "d"], "x", 1)).toBeNull();
    expect(placeInView(["c", "d"], "d", -1, ["here"])).toEqual(["here", "d"]);
  });
});
