// Prompt 34: a recurring project check with a human owner, against Portal fixture records and the mock provider.
// One test (or a few) per case the prompt asks to verify: missed window, duplicate wake, time zone and daylight saving,
// provider outage, loss of the owner's access, and a reconnect that must neither publish twice nor widen the audience.
import { describe, expect, it } from "vitest";
import type { Context, Task } from "../src/core";
import {
  hostEntry, isoWeek, nextWindow, periodOf, previousWindow, zonedInstant, zoneOffsetMinutes, describeSchedule, gatherInputs, DEFAULT_FILTERS,
  type ProjectCheck,
} from "../src/projectcheck";
import { approveRun, listChecks, loadCheck, loadRuns, previewCheck, removeCheck, runCheck, saveCheckFromPreview, setPaused, type CheckEnv } from "../src/projectcheck-service";
import type { Client } from "../src/service";

const DAY = 86_400_000;
const iso = (s: string) => Date.parse(s);

// ------------------------------------------------------------------------------------------------- fixture portal

interface Fixture {
  me: { id: string; name: string };
  members: { userId: string; name: string }[];
  tasks: Task[];
  /** Status to answer for a path prefix (simulated refusals and outages). */
  fail: Map<string, { status?: number; code?: string; message: string; afterCommit?: boolean }>;
  published: { key: string; period: string; id: string; title: string; body: string }[];
  posts: number;
  views: Map<string, string[]>;
  kv: Map<string, unknown>;
  hostEntries: Map<string, ReturnType<typeof hostEntry>>;
}
const tick = () => new Promise<void>(done => { setTimeout(done, 0); });
function fixture(now: { t: number }): { env: CheckEnv; f: Fixture; ctx: Context } {
  const f: Fixture = {
    me: { id: "usr_owner", name: "Olive" },
    members: [{ userId: "usr_owner", name: "Olive" }, { userId: "usr_dev", name: "Dev" }],
    tasks: [
      { id: "t1", title: "Run the payments regression", column: "In progress", columnId: "doing", labels: ["Test"], due: "2026-11-10", updatedAt: iso("2026-11-01T00:00:00Z") },
      { id: "t2", title: "QA the onboarding flow", column: "Done", columnId: "done", labels: ["QA"], due: "2026-11-01", updatedAt: iso("2026-11-01T00:00:00Z") },
      { id: "t3", title: "Review the API change", column: "Review", columnId: "review", updatedAt: iso("2026-11-05T00:00:00Z") },
      { id: "t4", title: "Review the copy", column: "Review", columnId: "review", updatedAt: iso("2026-11-22T00:00:00Z") },
      { id: "t5", title: "Write the docs", column: "To do", columnId: "todo", due: "2026-11-02", labels: ["docs"] },
    ],
    fail: new Map(), published: [], posts: 0, views: new Map(), kv: new Map(), hostEntries: new Map(),
  };
  // A key is a path prefix, or `POST <path>` for one method and that exact path.
  const refuse = (path: string, commit: () => void, method = "GET") => {
    for (const [key, e] of f.fail) if (/^(GET|POST) /.test(key) ? key === `${method} ${path}` : path.startsWith(key)) { if (e.afterCommit) commit(); throw Object.assign(new Error(e.message), { status: e.status, code: e.code }); }
    return undefined;
  };
  const client: Client = {
    get: async <T,>(k: string) => { await tick(); return (f.kv.get(k) as T) ?? null; },
    set: async (k, v) => { await tick(); f.kv.set(k, structuredClone(v)); },
    history: async (op, args) => {
      await tick();
      if (op === "getMany") return { values: Object.fromEntries((args.keys as string[]).filter(k => f.kv.has(k)).map(k => [k, structuredClone(f.kv.get(k))])) };
      const { key, expected, replacement } = args as { key: string; expected: { present: boolean; value?: unknown }; replacement: { value: unknown } };
      const is = f.kv.has(key) ? { present: true, value: f.kv.get(key) } : { present: false };
      if (JSON.stringify(is) !== JSON.stringify(expected)) return { swapped: false };
      f.kv.set(key, JSON.parse(JSON.stringify(replacement.value)));
      return { swapped: true };
    },
    invoke: async () => { throw new Error("no actions in this fixture"); },
    request: async <T,>(method: "GET" | "POST", path: string, body?: any): Promise<T> => {
      if (method === "POST" && path === "projects/prj_1/check-digests") {
        f.posts++;
        const existing = f.published.find(p => p.key === body.checkKey && p.period === body.period);
        const commit = () => { if (!f.published.find(p => p.key === body.checkKey && p.period === body.period)) f.published.push({ key: body.checkKey, period: body.period, id: `pup_${f.published.length + 1}`, title: body.title, body: body.body }); };
        refuse(path, commit, "POST");
        if (existing) return { update: { id: existing.id }, publication: { updateId: existing.id, createdAt: now.t }, created: false } as T;
        commit();
        const p = f.published.at(-1)!;
        return { update: { id: p.id }, publication: { updateId: p.id, createdAt: now.t }, created: true } as T;
      }
      refuse(path, () => {});
      if (path === "me") return { user: f.me } as T;
      if (path === "projects/prj_1/check-digests/audience") return { readers: f.members } as T;
      if (path === "projects/prj_1/board") return { board: { columns: [{ id: "todo" }, { id: "doing" }, { id: "review" }, { id: "done" }] }, tasks: f.tasks } as T;
      const seen = /^project-updates\/([^/]+)\/seen$/.exec(path);
      if (seen) { const names = f.views.get(seen[1]) ?? []; return { count: names.length, seen: names.map(name => ({ name })) } as T; }
      throw Object.assign(new Error(`no fixture for ${method} ${path}`), { status: 404 });
    },
  };
  const env: CheckEnv = {
    client, now: () => now.t, newId: () => "chk1",
    schedule: { set: async e => { f.hostEntries.set(e.id, e); }, remove: async id => { f.hostEntries.delete(id); } },
  };
  return { env, f, ctx: { account: "acct", org: "org_1", workspace: "ws_1", project: "prj_1" } };
}

const MONDAY_9_BERLIN = { weekday: 1, time: "09:00", timeZone: "Europe/Berlin" };
async function scheduled(now: { t: number }, schedule = MONDAY_9_BERLIN) {
  const fx = fixture(now);
  const p = await previewCheck(fx.env, fx.ctx, { schedule });
  const { check } = await saveCheckFromPreview(fx.env, fx.ctx, { schedule, previewHash: p.scopeHash });
  return { ...fx, check };
}
/** Approves the first publication, so later runs publish on their own. */
async function approvedFirst(now: { t: number }, schedule = MONDAY_9_BERLIN) {
  const fx = await scheduled(now, schedule);
  const at = nextWindow(fx.check.schedule, now.t);
  now.t = at + 1000;
  const first = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: at });
  expect(first.run!.status).toBe("awaiting_approval");
  await approveRun(fx.env, { checkId: fx.check.id, period: first.run!.period }, { kind: "user" });
  return fx;
}

// ------------------------------------------------------------------------------------------------- time

describe("time zones and daylight saving", () => {
  it("numbers ISO weeks across a year boundary", () => {
    expect(isoWeek(2026, 11, 23)).toBe("2026-W48");
    expect(isoWeek(2027, 1, 1)).toBe("2026-W53");
    expect(isoWeek(2027, 1, 4)).toBe("2027-W01");
    expect(isoWeek(2024, 12, 30)).toBe("2025-W01");
  });

  it("keeps 09:00 local across the autumn change and re-sets the host's fixed offset", () => {
    const c = { schedule: MONDAY_9_BERLIN, status: "active", id: "x", title: "t" } as ProjectCheck;
    // Berlin leaves summer time on Sunday 25 October 2026.
    const before = nextWindow(c.schedule, iso("2026-10-14T00:00:00Z"));
    const after = nextWindow(c.schedule, iso("2026-10-21T00:00:00Z"));
    expect(new Date(before).toISOString()).toBe("2026-10-19T07:00:00.000Z");
    expect(new Date(after).toISOString()).toBe("2026-10-26T08:00:00.000Z");
    expect(hostEntry(c, iso("2026-10-14T00:00:00Z"))).toMatchObject({ daily: "09:00", days: [1], tzOffsetMinutes: 120, missed: "once", input: { checkId: "x" } });
    expect(hostEntry(c, iso("2026-10-21T00:00:00Z"))).toMatchObject({ daily: "09:00", days: [1], tzOffsetMinutes: 60 });
  });

  it("runs a time the spring-forward jump skips as the clock jumps, and a repeated time once", () => {
    // New York: 02:30 does not exist on 14 March 2027; 01:30 happens twice on 1 November 2026.
    expect(new Date(zonedInstant(2027, 3, 14, 2, 30, "America/New_York")).toISOString()).toBe("2027-03-14T07:30:00.000Z");
    expect(new Date(zonedInstant(2026, 11, 1, 1, 30, "America/New_York")).toISOString()).toBe("2026-11-01T05:30:00.000Z");
    const sunday = { weekday: 0, time: "02:30", timeZone: "America/New_York" };
    const w = nextWindow(sunday, iso("2027-03-10T00:00:00Z"));
    expect(new Date(w).toISOString()).toBe("2027-03-14T07:30:00.000Z");
    expect(nextWindow(sunday, w)).toBe(iso("2027-03-21T06:30:00Z"));
    const fallBack = { weekday: 0, time: "01:30", timeZone: "America/New_York" };
    const first = nextWindow(fallBack, iso("2026-10-28T00:00:00Z"));
    expect(new Date(first).toISOString()).toBe("2026-11-01T05:30:00.000Z");
    // The repeated 01:30 (06:30Z) is not a second window.
    expect(nextWindow(fallBack, first)).toBe(iso("2026-11-08T06:30:00Z"));
    expect(previousWindow(fallBack, iso("2026-11-01T07:00:00Z"))).toBe(first);
  });

  it("one run per week through the daylight-saving change, even when the host fires at the old offset", async () => {
    const now = { t: iso("2026-10-14T00:00:00Z") };
    const fx = await approvedFirst(now);
    // The host still had +02:00 and fires the 26 October window an hour early (07:00Z = 08:00 CET), then again on time.
    const early = iso("2026-10-26T07:00:00Z"), onTime = iso("2026-10-26T08:00:00Z");
    expect(periodOf(early, "Europe/Berlin")).toBe(periodOf(onTime, "Europe/Berlin"));
    now.t = early + 1000;
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: early })).run!.status).toBe("published");
    now.t = onTime + 1000;
    const again = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: onTime });
    expect(again.duplicate).toBe(true);
    // The run set the host entry again for the offset at the next window.
    expect(fx.f.hostEntries.get("pc.chk1")).toMatchObject({ daily: "09:00", tzOffsetMinutes: 60 });
    expect(fx.f.published.map(p => p.period)).toEqual(["2026-W43", "2026-W44"]);
  });

  it("the owner changing time zone mid-week does not run the week twice", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now); // W47 published on Monday 16 November
    const moved = { weekday: 3, time: "09:00", timeZone: "America/New_York" };
    const p = await previewCheck(fx.env, fx.ctx, { schedule: moved });
    await saveCheckFromPreview(fx.env, fx.ctx, { id: fx.check.id, schedule: moved, previewHash: p.scopeHash });
    const wed = nextWindow(moved, now.t);
    expect(new Date(wed).toISOString()).toBe("2026-11-18T14:00:00.000Z");
    now.t = wed + 1000;
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: wed })).duplicate).toBe(true);
    expect(fx.f.hostEntries.get("pc.chk1")).toMatchObject({ daily: "09:00", days: [3], tzOffsetMinutes: -300 });
    expect(fx.f.published).toHaveLength(1);
    expect(describeSchedule((await loadCheck(fx.env, fx.check.id))!, now.t).rule).toBe("Every Wednesday at 09:00 (America/New_York)");
  });
});

// ------------------------------------------------------------------------------------------------- preview

describe("preview and the owner's approval", () => {
  it("shows what would be gathered and who would read it before anything is scheduled", async () => {
    const now = { t: iso("2026-11-22T10:00:00Z") };
    const fx = fixture(now);
    const p = await previewCheck(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN });
    expect(p.gathered.overdueTests.map(t => t.id)).toEqual(["t1"]); // t2 is done, t5 is not a test task
    expect(p.gathered.staleReviews.map(t => t.id)).toEqual(["t3"]); // t4 changed today
    expect(p.audience.map(m => m.name)).toEqual(["Dev", "Olive"]);
    expect(p.definitions.delivery).toMatch(/inside Mini/);
    expect(p.when.next).toContain("23 Nov");
    expect(fx.f.kv.size).toBe(0);
    expect(fx.f.hostEntries.size).toBe(0);
    expect(fx.f.posts).toBe(0);
  });

  it("cuts a long name of the check between characters, so that it can be kept", async () => {
    const fx = fixture({ t: iso("2026-11-22T10:00:00Z") }), title = `${"a".repeat(79)}🚀 week`;
    const p = await previewCheck(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN, title });
    expect((await saveCheckFromPreview(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN, title, previewHash: p.scopeHash })).check.title).toBe("a".repeat(79));
  });

  it("refuses to schedule for an audience the owner did not preview", async () => {
    const now = { t: iso("2026-11-22T10:00:00Z") };
    const fx = fixture(now);
    const p = await previewCheck(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN });
    fx.f.members.push({ userId: "usr_new", name: "Newcomer" });
    await expect(saveCheckFromPreview(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN, previewHash: p.scopeHash })).rejects.toMatchObject({ code: "preview_stale" });
  });

  it("the first publication waits for the owner, and only a person can approve it", async () => {
    const now = { t: iso("2026-11-22T10:00:00Z") };
    const fx = await scheduled(now);
    expect(fx.f.hostEntries.get("pc.chk1")).toMatchObject({ enabled: true, action: "checkin.check.run.v1" });
    const at = nextWindow(fx.check.schedule, now.t);
    now.t = at + 1000;
    const r = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: at });
    expect(r.run).toMatchObject({ status: "awaiting_approval", period: "2026-W48", digest: { title: "Weekly check 2026-W48: 2 need attention" } });
    expect(fx.f.posts).toBe(0);
    await expect(approveRun(fx.env, { checkId: fx.check.id, period: "2026-W48" }, { kind: "agent" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(approveRun(fx.env, { checkId: fx.check.id, period: "2026-W48" }, { kind: "app" })).rejects.toMatchObject({ code: "forbidden" });
    const ok = await approveRun(fx.env, { checkId: fx.check.id, period: "2026-W48" }, { kind: "user" });
    expect(ok.run).toMatchObject({ status: "published", publication: { updateId: "pup_1", created: true } });
    // The next week publishes on its own.
    const next = nextWindow(fx.check.schedule, now.t);
    now.t = next + 1000;
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: next })).run!.status).toBe("published");
    expect(fx.f.published.map(p => p.period)).toEqual(["2026-W48", "2026-W49"]);
  });

  it("tells the owner who saw each published digest", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    let list = await listChecks(fx.env);
    expect(list.checks[0].seen["2026-W47"]).toEqual({ count: 0, names: [] });
    fx.f.views.set("pup_1", ["Dev"]);
    list = await listChecks(fx.env);
    expect(list.checks[0].seen["2026-W47"]).toEqual({ count: 1, names: ["Dev"] });
    expect(list.checks[0].when.next).toContain("23 Nov");
    expect(list.checks[0].runs[0]).toMatchObject({ status: "published", gathered: { overdueTests: [{ id: "t1" }] } });
  });
});

// ------------------------------------------------------------------------------------------------- the verify cases

describe("missed windows", () => {
  it("weeks that passed while Mini was closed are recorded as missed, not run late, and the current week runs once", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now); // W47
    // Mini is closed for three weeks. On start the host delivers only the newest window it kept (W50, Monday 7 Dec).
    const w50 = iso("2026-12-07T08:00:00Z");
    now.t = w50 + 3 * 3600_000;
    const r = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w50 });
    expect(r.missed).toEqual(["2026-W48", "2026-W49"]);
    expect(r.run!.status).toBe("published");
    const runs = await loadRuns(fx.env, fx.check.id);
    expect(runs.map(x => [x.period, x.status])).toEqual([["2026-W50", "published"], ["2026-W49", "missed"], ["2026-W48", "missed"], ["2026-W47", "published"]]);
    expect(fx.f.published.map(p => p.period)).toEqual(["2026-W47", "2026-W50"]);
  });

  it("a window the host dropped (older than 18 hours) shows up as missed when the owner opens Check-ins", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    now.t = iso("2026-11-24T12:00:00Z"); // W48's window was 23 Nov 08:00Z, 28 hours ago, and never came
    const list = await listChecks(fx.env);
    expect(list.checks[0].runs.map(x => [x.period, x.status])).toEqual([["2026-W48", "missed"], ["2026-W47", "published"]]);
    // But a window from two hours ago may still come: not missed yet.
    const fy = await approvedFirst({ t: iso("2026-11-10T00:00:00Z") });
    fy.env.now = () => iso("2026-11-23T10:00:00Z");
    expect((await listChecks(fy.env)).checks[0].runs.map(x => x.status)).toEqual(["published"]);
  });

  it("weeks paused by the owner are skipped, not missed, and resuming does not catch them up", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    await setPaused(fx.env, fx.check.id, true);
    expect(fx.f.hostEntries.get("pc.chk1")!.enabled).toBe(false);
    now.t = iso("2026-11-23T08:00:01Z");
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: iso("2026-11-23T08:00:00Z") })).run!.status).toBe("skipped_paused");
    now.t = iso("2026-12-03T00:00:00Z");
    await setPaused(fx.env, fx.check.id, false);
    expect(fx.f.hostEntries.get("pc.chk1")!.enabled).toBe(true);
    const runs = (await listChecks(fx.env)).checks[0].runs;
    expect(runs.map(x => [x.period, x.status])).toEqual([["2026-W48", "skipped_paused"], ["2026-W47", "published"]]);
    expect(fx.f.published).toHaveLength(1);
  });
});

describe("duplicate wakes", () => {
  it("a second wake for the same week does nothing but count", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    const w48 = iso("2026-11-23T08:00:00Z");
    now.t = w48 + 1000;
    await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 });
    const second = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 });
    const manual = await runCheck(fx.env, { checkId: fx.check.id, trigger: "manual" });
    expect(second.duplicate && manual.duplicate).toBe(true);
    expect(manual.run!.duplicateWakes).toBe(2);
    expect(fx.f.posts).toBe(2); // W47 and W48, once each
  });

  it("a wake that names another week than the host could mean runs this one, and publishes no other", async () => {
    const now = { t: iso("2026-12-21T07:00:00Z") }, fx = await approvedFirst(now); // the week of 21 December
    now.t = iso("2027-01-01T12:00:00Z"); // a Friday that belongs to the last week of 2026
    for (const scheduledFor of [0, iso("2026-06-01T07:00:00Z"), iso("2031-01-01T07:00:00Z"), 1e300, -1e300]) {
      expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor })).run?.period).toBe("2026-W53");
    }
    expect(fx.f.published.map(p => p.period)).toEqual(["2026-W52", "2026-W53"]);
  });

  it("two devices of the owner running the same week publish it once (the portal key is not per device)", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    const w48 = iso("2026-11-23T08:00:00Z");
    now.t = w48 + 1000;
    await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 });
    // The other device has the same check (same owner) but its own ledger, which has not seen W48.
    const runs = (await loadRuns(fx.env, fx.check.id)).filter(r => r.period !== "2026-W48");
    await fx.env.client.set(`checkin:check-runs:${fx.check.id}`, runs);
    const other = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 });
    expect(other.run!.publication).toMatchObject({ updateId: "pup_2", created: false });
    expect(fx.f.published.filter(p => p.period === "2026-W48")).toHaveLength(1);
  });

  it("an interrupted run (its worker died) may run again; one still going may not", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    const w48 = iso("2026-11-23T08:00:00Z");
    now.t = w48 + 1000;
    await fx.env.client.set(`checkin:check-runs:${fx.check.id}`, [{ period: "2026-W48", scheduledFor: w48, status: "running", trigger: "schedule", startedAt: now.t, attempts: 1, duplicateWakes: 0 }, ...(await loadRuns(fx.env, fx.check.id))]);
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 })).duplicate).toBe(true);
    now.t += 11 * 60_000;
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 })).run).toMatchObject({ status: "published", attempts: 2 });
  });
});

describe("provider outage", () => {
  it("fails the run where it failed, publishes nothing, and a retry publishes once", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    await fx.env.client.set(`checkin:check:${fx.check.id}`, { ...(await loadCheck(fx.env, fx.check.id))!, provider: "mock_down" });
    const w48 = iso("2026-11-23T08:00:00Z");
    now.t = w48 + 1000;
    const down = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 });
    expect(down.run).toMatchObject({ status: "failed", failure: { stage: "provider", retryable: true }, gathered: { overdueTests: [{ id: "t1" }] } });
    expect(fx.f.posts).toBe(1);
    expect((await loadCheck(fx.env, fx.check.id))!.status).toBe("active"); // an outage is not a reason to pause
    await fx.env.client.set(`checkin:check:${fx.check.id}`, { ...(await loadCheck(fx.env, fx.check.id))!, provider: "mock" });
    const retry = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48, trigger: "retry" });
    expect(retry.run).toMatchObject({ status: "published", attempts: 2 });
    expect(fx.f.published.filter(p => p.period === "2026-W48")).toHaveLength(1);
  });

  it("retries the selected failed week without starting the current week", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    const w48 = iso("2026-11-23T08:00:00Z");
    now.t = w48 + 1000;
    const failed = { period: "2026-W48", scheduledFor: w48, status: "failed", trigger: "schedule",
      startedAt: now.t, attempts: 1, duplicateWakes: 0, failure: { stage: "provider", message: "Fixture unavailable", retryable: true } };
    await fx.env.client.set(`checkin:check-runs:${fx.check.id}`, [failed, ...(await loadRuns(fx.env, fx.check.id))]);
    now.t = iso("2026-11-30T09:00:00Z");
    const retry = { checkId: fx.check.id, trigger: "retry" as const, retryPeriod: "2026-W48" };
    expect(await runCheck(fx.env, { checkId: fx.check.id, trigger: "retry" })).toEqual({ run: null, retryUnavailable: true });
    const recorded = await runCheck(fx.env, { ...retry, retryPeriod: "2026-W20" });
    expect(recorded).toEqual({ run: null, retryUnavailable: true });
    expect(fx.f.posts).toBe(1);
    const result = await runCheck(fx.env, retry);
    expect(result.run).toMatchObject({ period: "2026-W48", status: "published", attempts: 2 });
    expect((await loadRuns(fx.env, fx.check.id)).some(r => r.period === "2026-W49")).toBe(false);
    expect(fx.f.published.filter(p => p.period === "2026-W48")).toHaveLength(1);
    expect(await runCheck(fx.env, retry)).toEqual({ run: null, retryUnavailable: true });
    expect(fx.f.posts).toBe(2);
  });

  it("a portal that does not answer while gathering is a failed, retryable run, not lost access", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    fx.f.fail.set("projects/prj_1/board", { status: 503, message: "The portal answered 503." });
    now.t = iso("2026-11-23T08:00:01Z");
    const r = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: iso("2026-11-23T08:00:00Z") });
    expect(r.run).toMatchObject({ status: "failed", failure: { stage: "gather", retryable: true } });
    expect((await loadCheck(fx.env, fx.check.id))!.status).toBe("active");
  });
});

describe("loss of the owner's access", () => {
  it("pauses the check, gathers and publishes nothing, and later wakes are skipped", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    fx.f.fail.set("projects/prj_1", { status: 404, code: "not_found", message: "Project not found." });
    now.t = iso("2026-11-23T08:00:01Z");
    const r = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: iso("2026-11-23T08:00:00Z") });
    expect(r.run).toMatchObject({ status: "blocked_access", failure: { stage: "access", retryable: false } });
    expect(r.run!.gathered).toBeUndefined();
    const c = (await loadCheck(fx.env, fx.check.id))!;
    expect(c).toMatchObject({ status: "paused", pausedReason: "owner_access_lost" });
    expect(fx.f.hostEntries.get("pc.chk1")!.enabled).toBe(false);
    now.t = iso("2026-11-30T08:00:01Z");
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: iso("2026-11-30T08:00:00Z") })).run!.status).toBe("skipped_paused");
    // Resuming proves access first.
    await expect(setPaused(fx.env, fx.check.id, false)).rejects.toMatchObject({ status: 404 });
    fx.f.fail.clear();
    expect((await setPaused(fx.env, fx.check.id, false)).check.status).toBe("active");
    expect(fx.f.published).toHaveLength(1);
  });

  it("losing write access at publish time pauses instead of retrying", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    fx.f.fail.set("POST projects/prj_1/check-digests", { status: 403, code: "forbidden", message: "You don't have permission to do that here." });
    now.t = iso("2026-11-23T08:00:01Z");
    const r = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: iso("2026-11-23T08:00:00Z") });
    expect(r.run).toMatchObject({ status: "blocked_access", failure: { stage: "publish", retryable: false } });
    expect((await loadCheck(fx.env, fx.check.id))!.pausedReason).toBe("owner_access_lost");
  });

  it("someone else signed in on this device does not run the owner's check", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    fx.f.me = { id: "usr_dev", name: "Dev" };
    now.t = iso("2026-11-23T08:00:01Z");
    const r = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: iso("2026-11-23T08:00:00Z") });
    expect(r.run).toMatchObject({ status: "blocked_access" });
    expect(r.run!.failure!.message).toMatch(/not the check's owner/);
    await expect(approveRun(fx.env, { checkId: fx.check.id, period: "2026-W48" }, { kind: "user" })).rejects.toMatchObject({ code: "not_waiting" });
  });
});

describe("reconnect", () => {
  it("a publication whose answer was lost finishes on reconnect without a second update", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    // The portal stores the digest, then the connection drops before the answer arrives.
    fx.f.fail.set("POST projects/prj_1/check-digests", { message: "network down", afterCommit: true });
    const w48 = iso("2026-11-23T08:00:00Z");
    now.t = w48 + 1000;
    const lost = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 });
    expect(lost.run).toMatchObject({ status: "publishing", failure: { stage: "publish", retryable: true } });
    fx.f.fail.clear();
    // The tasks changed meanwhile: the resumed run publishes what it was about to, not a new digest.
    fx.f.tasks = [];
    now.t += 3600_000;
    const back = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 });
    expect(back.run).toMatchObject({ status: "published", publication: { created: false } });
    expect(fx.f.published.filter(p => p.period === "2026-W48")).toHaveLength(1);
    expect(back.run!.digest!.title).toBe(lost.run!.digest!.title);
    // And once published, a third wake is a duplicate.
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 })).duplicate).toBe(true);
  });

  it("a reconnect after the audience grew holds the run for the owner instead of publishing to new people", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    fx.f.fail.set("POST projects/prj_1/check-digests", { message: "network down" });
    const w48 = iso("2026-11-23T08:00:00Z");
    now.t = w48 + 1000;
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 })).run!.status).toBe("publishing");
    // While offline, a contractor joins the project.
    fx.f.members.push({ userId: "usr_contractor", name: "Casey" });
    fx.f.fail.clear();
    const back = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 });
    expect(back.run).toMatchObject({ status: "held_scope", widenedBy: [{ userId: "usr_contractor", name: "Casey" }] });
    expect(fx.f.published.filter(p => p.period === "2026-W48")).toHaveLength(0);
    expect((await loadCheck(fx.env, fx.check.id))).toMatchObject({ status: "paused", pausedReason: "scope_widened" });
    await expect(setPaused(fx.env, fx.check.id, false)).rejects.toMatchObject({ code: "approval_needed" });
    // Another wake changes nothing.
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w48 })).duplicate).toBe(true);
    // The owner looks at the new audience and approves: published once, and the check runs again.
    const ok = await approveRun(fx.env, { checkId: fx.check.id, period: "2026-W48" }, { kind: "user" });
    expect(ok.run.status).toBe("published");
    expect(await loadCheck(fx.env, fx.check.id)).toMatchObject({ status: "active" });
    expect(fx.f.published.filter(p => p.period === "2026-W48")).toHaveLength(1);
  });

  it("an approval for an audience that changed again is refused until the owner looks at it", async () => {
    const now = { t: iso("2026-11-22T10:00:00Z") };
    const fx = await scheduled(now);
    const at = nextWindow(fx.check.schedule, now.t);
    now.t = at + 1000;
    const prepared = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: at });
    const originalReview = { checkId: fx.check.id, period: "2026-W48", reviewedScopeHash: prepared.run?.scopeHash as string };
    fx.f.members.push({ userId: "usr_new", name: "Newcomer" });
    await expect(approveRun(fx.env, originalReview, { kind: "user" })).rejects.toMatchObject({ code: "scope_changed" });
    expect(fx.f.posts).toBe(0);
    const latest = (await loadRuns(fx.env, fx.check.id)).find(r => r.period === originalReview.period) as Awaited<ReturnType<typeof loadRuns>>[number];
    expect(latest.scopeHash).not.toBe(originalReview.reviewedScopeHash);
    expect(latest.audience?.some(member => member.userId === "usr_new")).toBe(true);

    // A second pane still showing the original audience cannot approve the refreshed record.
    await expect(approveRun(fx.env, originalReview, { kind: "user" })).rejects.toMatchObject({ code: "approval_stale" });
    expect(fx.f.posts).toBe(0);
    expect((await approveRun(fx.env, { ...originalReview, reviewedScopeHash: latest.scopeHash }, { kind: "user" })).run.status).toBe("published");
    expect(fx.f.posts).toBe(1);
  });

  it.each([
    ["paused", (env: CheckEnv, id: string) => setPaused(env, id, true)],
    ["removed", (env: CheckEnv, id: string) => removeCheck(env, id)],
    ["changed", async (env: CheckEnv, id: string, ctx: Context) => {
      const input = { schedule: MONDAY_9_BERLIN, filters: { staleDays: 5 } };
      await saveCheckFromPreview(env, ctx, { ...input, id, previewHash: (await previewCheck(env, ctx, input)).scopeHash });
    }],
  ] as const)("publishes nothing once the owner %s the check while it gathered, and leaves it so", async (what, act) => {
    const now = { t: iso("2026-11-01T10:00:00Z") }, fx = await approvedFirst(now), posts = fx.f.posts;
    // Somebody left, so the run also has the narrower audience to write down.
    fx.f.members.pop();
    const due = nextWindow(fx.check.schedule, now.t);
    now.t = due + 1000;
    const request = fx.env.client.request;
    let once = false;
    fx.env.client.request = (async (method: "GET" | "POST", path: string, body?: unknown) => {
      const answer = await request(method, path, body);
      if (path.endsWith("/board") && !once) { once = true; await act(fx.env, fx.check.id, fx.ctx); }
      return answer;
    }) as typeof request;
    const { run } = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: due });
    expect(fx.f.posts).toBe(posts);
    const after = await loadCheck(fx.env, fx.check.id), host = fx.f.hostEntries.get(`pc.${fx.check.id}`);
    if (what === "paused") expect([run?.status, after?.status, host?.enabled]).toEqual(["skipped_paused", "paused", false]);
    else if (what === "removed") expect([run, after, host, await loadRuns(fx.env, fx.check.id)]).toEqual([null, null, undefined, []]);
    else expect([run?.status, run?.failure?.retryable, after?.approval, after?.scope.filters.staleDays]).toEqual(["failed", true, undefined, 5]);
  });

  it("does not publish or undo a pause made while approval checks the audience", async () => {
    const now = { t: iso("2026-11-22T10:00:00Z") };
    const fx = await scheduled(now);
    const at = nextWindow(fx.check.schedule, now.t);
    now.t = at + 1_000;
    const { run } = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: at });
    if (!run) throw new Error("Expected a scheduled run before approval");
    expect(run.status).toBe("awaiting_approval");
    const request = fx.env.client.request;
    let arrived!: () => void, resume!: () => void;
    const reading = new Promise<void>(r => { arrived = r; });
    const held = new Promise<void>(r => { resume = r; });
    fx.env.client.request = async (...args) => {
      if (args[1] === "projects/prj_1/check-digests/audience") { arrived(); await held; }
      return request(...args);
    };
    const approval = approveRun(fx.env, { checkId: fx.check.id, period: run.period, reviewedScopeHash: run.scopeHash }, { kind: "user" });
    await reading;
    try { await setPaused(fx.env, fx.check.id, true); } finally { resume(); }
    await expect(approval).rejects.toMatchObject({ code: "approval_stale" });
    expect(await loadCheck(fx.env, fx.check.id)).toMatchObject({ status: "paused", pausedReason: "owner" });
    expect(fx.f.posts).toBe(0);
    expect(fx.f.hostEntries.get(`pc.${fx.check.id}`)).toMatchObject({ enabled: false });
  });

  it("fewer readers is still within the approval", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    fx.f.members = fx.f.members.filter(m => m.userId !== "usr_dev");
    now.t = iso("2026-11-23T08:00:01Z");
    const r = await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: iso("2026-11-23T08:00:00Z") });
    expect(r.run!.status).toBe("published");
    expect(r.run!.note).toMatch(/fewer people/);
  });
});

describe("gathering", () => {
  it("counts days in the check's zone, ignores done work, and reads only the pinned project", () => {
    const tasks: Task[] = [{ id: "a", title: "Test login", column: "Doing", labels: ["test"], due: "2026-11-23", updatedAt: 0 }];
    // 23:30 UTC on the 22nd is already the 23rd in Tokyo, still the 22nd in Los Angeles.
    const at = iso("2026-11-22T23:30:00Z");
    expect(gatherInputs(tasks, "done", at, "Asia/Tokyo", DEFAULT_FILTERS).overdueTests).toHaveLength(0);
    expect(gatherInputs(tasks, "done", at + DAY, "Asia/Tokyo", DEFAULT_FILTERS).overdueTests).toHaveLength(1);
    expect(zoneOffsetMinutes("Asia/Tokyo", at)).toBe(540);
  });
});

describe("changing a check", () => {
  it("re-saving after the audience grew does not carry the approval over", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    fx.f.members.push({ userId: "usr_new", name: "Newcomer" });
    const p = await previewCheck(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN });
    expect(p.audience.map(m => m.name)).toContain("Newcomer");
    await saveCheckFromPreview(fx.env, fx.ctx, { id: fx.check.id, schedule: MONDAY_9_BERLIN, previewHash: p.scopeHash });
    expect((await loadCheck(fx.env, fx.check.id))!.approval).toBeUndefined();
    now.t = iso("2026-11-23T08:00:01Z");
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: iso("2026-11-23T08:00:00Z") })).run!.status).toBe("awaiting_approval");
    expect(fx.f.posts).toBe(1);
  });

  it("re-saving with other filters asks again; with the same scope keeps the approval", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    const same = await previewCheck(fx.env, fx.ctx, { schedule: { ...MONDAY_9_BERLIN, time: "10:00" } });
    await saveCheckFromPreview(fx.env, fx.ctx, { id: fx.check.id, schedule: { ...MONDAY_9_BERLIN, time: "10:00" }, previewHash: same.scopeHash });
    expect((await loadCheck(fx.env, fx.check.id))!.approval).toBeDefined();
    const wider = { schedule: MONDAY_9_BERLIN, filters: { testLabels: ["test", "qa", "e2e"] } };
    const p = await previewCheck(fx.env, fx.ctx, wider);
    await saveCheckFromPreview(fx.env, fx.ctx, { id: fx.check.id, ...wider, previewHash: p.scopeHash });
    expect((await loadCheck(fx.env, fx.check.id))!.approval).toBeUndefined();
  });

  it("re-saving never un-pauses a check held for its audience or for lost access", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    fx.f.members.push({ userId: "usr_new", name: "Newcomer" });
    now.t = iso("2026-11-23T08:00:01Z");
    await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: iso("2026-11-23T08:00:00Z") });
    const p = await previewCheck(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN });
    await saveCheckFromPreview(fx.env, fx.ctx, { id: fx.check.id, schedule: MONDAY_9_BERLIN, previewHash: p.scopeHash });
    expect(await loadCheck(fx.env, fx.check.id)).toMatchObject({ status: "paused", pausedReason: "scope_widened" });
    expect(fx.f.hostEntries.get("pc.chk1")!.enabled).toBe(false);
  });

  it("only the person or Check-ins' own view may save, resume, remove or approve; an agent or another app may not", async () => {
    const now = { t: iso("2026-11-22T10:00:00Z") };
    const fx = fixture(now);
    const p = await previewCheck(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN });
    await expect(saveCheckFromPreview(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN, previewHash: p.scopeHash }, { kind: "agent", appId: "dev.mini.agent" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(saveCheckFromPreview(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN, previewHash: p.scopeHash }, { kind: "app", appId: "dev.mini.recipes" })).rejects.toMatchObject({ code: "forbidden" });
    const { check } = await saveCheckFromPreview(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN, previewHash: p.scopeHash }, { kind: "app", appId: "dev.mini.checkin" });
    const at = nextWindow(check.schedule, now.t);
    now.t = at + 1000;
    await runCheck(fx.env, { checkId: check.id, scheduledFor: at });
    await expect(approveRun(fx.env, { checkId: check.id, period: "2026-W48" }, { kind: "app", appId: "dev.mini.recipes" })).rejects.toMatchObject({ code: "forbidden" });
    expect((await approveRun(fx.env, { checkId: check.id, period: "2026-W48" }, { kind: "app", appId: "dev.mini.checkin" })).run.status).toBe("published");
    // Pausing is always allowed (it can only stop things); resuming is not.
    await setPaused(fx.env, check.id, true, { kind: "agent" });
    await expect(setPaused(fx.env, check.id, false, { kind: "agent" })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("a run that waits for approval still moves the host entry across a daylight-saving change", async () => {
    const now = { t: iso("2026-10-14T00:00:00Z") };
    const fx = await scheduled(now);
    expect(fx.f.hostEntries.get("pc.chk1")).toMatchObject({ tzOffsetMinutes: 120 });
    const w = iso("2026-10-19T07:00:00Z");
    now.t = w + 1000;
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: w })).run!.status).toBe("awaiting_approval");
    // The next window (26 October) is after the change.
    expect(fx.f.hostEntries.get("pc.chk1")).toMatchObject({ daily: "09:00", tzOffsetMinutes: 60 });
  });

  it("opening Check-ins re-sets the host entry for the zone's current offset", async () => {
    const now = { t: iso("2026-10-14T00:00:00Z") };
    const fx = await scheduled(now);
    now.t = iso("2026-10-21T00:00:00Z");
    await listChecks(fx.env);
    expect(fx.f.hostEntries.get("pc.chk1")).toMatchObject({ tzOffsetMinutes: 60 });
  });

  it("after access is back, Run this week now re-runs the week that was stopped", async () => {
    const now = { t: iso("2026-11-10T00:00:00Z") };
    const fx = await approvedFirst(now);
    fx.f.fail.set("projects/prj_1", { status: 403, code: "forbidden", message: "No." });
    now.t = iso("2026-11-23T08:00:01Z");
    expect((await runCheck(fx.env, { checkId: fx.check.id, scheduledFor: iso("2026-11-23T08:00:00Z") })).run!.status).toBe("blocked_access");
    fx.f.fail.clear();
    await setPaused(fx.env, fx.check.id, false);
    const again = await runCheck(fx.env, { checkId: fx.check.id, trigger: "manual" });
    expect(again.duplicate).toBeUndefined();
    expect(again.run).toMatchObject({ status: "published", period: "2026-W48" });
    // A published week is still never re-run by hand.
    expect((await runCheck(fx.env, { checkId: fx.check.id, trigger: "manual" })).duplicate).toBe(true);
  });
});

describe("a digest the project can take", () => {
  it("counts the column a board calls done as done, wherever it stands", async () => {
    const now = { t: iso("2026-11-23T10:00:00Z") }, fx = fixture(now), { request } = fx.env.client;
    fx.env.client.request = async (method, path, body) => path === "projects/prj_1/board"
      ? { board: { columns: [{ id: "doing" }, { id: "review" }, { id: "done" }, { id: "archive" }], reviewWorkflow: { reviewColumn: "review", doneColumn: "done" } }, tasks: fx.f.tasks } as never
      : request(method, path, body);
    const p = await previewCheck(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN });
    // "QA the onboarding flow" is done, and past its date.
    expect(p.gathered.overdueTests.map(t => t.id)).toEqual(["t1"]);
  });

  it("stays within what an update holds, and says how many it left out", async () => {
    const now = { t: iso("2026-11-23T10:00:00Z") }, fx = fixture(now);
    const many = (n: number, more: Partial<Task>) => Array.from({ length: n }, (_, i): Task => ({ id: `x${i}${more.columnId}`, title: `${"Regression of a long name ".repeat(3)}${i}`, column: "x", ...more }));
    fx.f.tasks = [...many(300, { columnId: "doing", labels: ["test"], due: "2026-11-01" }), ...many(2, { columnId: "review", updatedAt: iso("2026-11-01T00:00:00Z") })];
    const { digest } = await previewCheck(fx.env, fx.ctx, { schedule: MONDAY_9_BERLIN });
    expect([...digest.body].length).toBeLessThanOrEqual(10_000);
    const [tests = "", reviews = ""] = digest.body.split("## Stale reviews");
    const shown = tests.split("\n").filter(l => l.startsWith("- Regression")).length;
    expect(shown).toBeGreaterThan(80);
    expect(tests).toContain(`- And ${300 - shown} more on the board`);
    expect(reviews.split("\n").filter(l => l.startsWith("- Regression"))).toHaveLength(2);
    expect(digest.title).toContain("302 need attention");
  });

  it("gathers a new digest after the project turned one down for its words, instead of sending the same one for ever", async () => {
    const now = { t: iso("2026-11-16T07:00:00Z") }, fx = await approvedFirst(now);
    now.t += 7 * DAY;
    fx.f.fail.set("POST projects/prj_1/check-digests", { status: 400, code: "invalid_input", message: "This digest contains what looks like a secret. Remove it before publishing." });
    const { run } = await runCheck(fx.env, { checkId: fx.check.id });
    expect(run).toMatchObject({ status: "failed", failure: { stage: "publish", retryable: true, message: expect.stringContaining("looks like a secret") } });
    fx.f.fail.clear();
    fx.f.tasks = fx.f.tasks.map(t => t.id === "t1" ? { ...t, title: "Run the payments tests" } : t);
    expect((await runCheck(fx.env, { checkId: fx.check.id, trigger: "retry", retryPeriod: run?.period })).run?.status).toBe("published");
    expect(fx.f.published.at(-1)?.body).toContain("Run the payments tests");
  });
});

describe("two windows, or a window and a wake of the host, at the same moment", () => {
  it("a week that is woken and run by hand at once is run by one of them, and stays recorded", async () => {
    const now = { t: iso("2026-11-16T07:00:00Z") }, fx = await approvedFirst(now), posts = fx.f.posts;
    now.t += 7 * DAY;
    const both = await Promise.all([runCheck(fx.env, { checkId: fx.check.id }), runCheck(fx.env, { checkId: fx.check.id, trigger: "manual" })]);
    expect(both.filter(r => r.duplicate)).toHaveLength(1);
    expect(fx.f.posts - posts).toBe(1);
    expect((await loadRuns(fx.env, fx.check.id)).map(r => [r.period, r.status, r.duplicateWakes])).toEqual([["2026-W48", "published", 1], ["2026-W47", "published", 0]]);
  });

  it("opening Check-ins writes down the missed weeks without taking the record of a week that ran meanwhile", async () => {
    const now = { t: iso("2026-11-16T07:00:00Z") }, fx = await approvedFirst(now);
    now.t += 21 * DAY;
    await Promise.all([listChecks(fx.env), runCheck(fx.env, { checkId: fx.check.id }), listChecks(fx.env)]);
    expect((await loadRuns(fx.env, fx.check.id)).map(r => [r.period, r.status])).toEqual([["2026-W50", "published"], ["2026-W49", "missed"], ["2026-W48", "missed"], ["2026-W47", "published"]]);
  });

  it("a run that hung and failed at last does not take back the week that was run again", async () => {
    const now = { t: iso("2026-11-16T07:00:00Z") }, fx = await approvedFirst(now), id = fx.check.id;
    now.t += 7 * DAY;
    let fail = (_: Error) => {}, begun = () => {};
    const asked = new Promise<void>(done => { begun = done; });
    const hung = runCheck({ ...fx.env, provider: () => ({ name: "mock", write: () => new Promise((_, no) => { fail = no; begun(); }) }) as never }, { checkId: id });
    await asked;
    now.t += 60 * 60_000;
    expect((await runCheck(fx.env, { checkId: id })).run?.status).toBe("published");
    fail(new Error("too late"));
    await hung;
    expect((await loadRuns(fx.env, id))[0]).toMatchObject({ period: "2026-W48", status: "published", attempts: 2 });
  });

  it.each(["paused", "removed"] as const)("a check that is %s while another window tells the host its time stays so", async (how) => {
    const now = { t: iso("2026-10-14T00:00:00Z") }, fx = await scheduled(now), id = fx.check.id, { set } = fx.env.schedule!;
    // Berlin's clocks have changed since, so opening Check-ins sets the entry again.
    now.t = iso("2026-10-27T00:00:00Z");
    let once = true;
    const slow: CheckEnv = { ...fx.env, schedule: { ...fx.env.schedule!, set: async (e) => {
      if (once) { once = false; await (how === "paused" ? setPaused(fx.env, id, true) : removeCheck(fx.env, id)); }
      await set(e);
    } } };
    await listChecks(slow);
    expect((await loadCheck(fx.env, id))?.status).toBe(how === "paused" ? "paused" : undefined);
    expect([...fx.f.hostEntries.values()].filter(e => e.enabled)).toEqual([]);
  });
});
