// "Remind me to check in": the words, the times and when it stays quiet, against a stand-in for the host, the Board and the portal.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Task, Update } from "../src/core";
import { ACTIVITY_VERSION, parseActivityCall } from "../../../sdk/js/src/activities";
import { buttonId, cardWords, daysWords, hostEntry, nextDue, offsetFor, readBook, readButton, readWhen, whenInside, whenWords, type Reminder } from "../src/remind";
import { answerReminder, bookKey, loadBook, removeReminder, runReminder, setReminder, type RemindEnv } from "../src/remindRun";
import { key, type Client } from "../src/service";
import { oneReminder } from "../src/oneReminder";
import type { CheckinDays } from "../src/useCheckinDays";
import type { Remind } from "../src/useRemind";

const MIN = 60_000, HOUR = 60 * MIN;
/** Thursday 24 December 2026, 17:30 where the test runs. */
const at = (d: number, h = 17, m = 30) => new Date(2026, 11, d, h, m).getTime();
const OWN = { workspace: `local:ws_${"0f".repeat(16)}` };
const TEAM = { account: `acct_${"a1".repeat(16)}`, org: "org_1", workspace: `acct_${"a1".repeat(16)}/ws_${"b2".repeat(16)}`, project: "prj_web" };
const checkin = (when: number, id?: string): Update => ({ id: `u${when}`, health: "on_track", createdAt: when, body: "## Completed\n- Old news\n\n## Up next\nNone\n\n## Blockers\nNone", author: { ...(id ? { id } : {}), name: id ?? "You" } as Update["author"] });
const task = (id: string, columnId: string, updatedAt: number): Task => ({ id, title: `Secret ${id}`, column: columnId, columnId, updatedAt });

function world(ctx: { workspace: string; account?: string; org?: string; project?: string }, start = at(24)) {
  const w = {
    now: start, tasks: [] as Task[], feed: [] as Update[], me: "usr_me", focus: 0, down: false, refuse: "" as "" | "notify" | "schedule",
    kv: new Map<string, unknown>(), entries: new Map<string, Record<string, unknown>>(), cards: [] as Record<string, unknown>[], up: null as Record<string, unknown> | null,
  };
  const answer = () => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], project: { name: "Website" } }, tasks: w.tasks });
  const client: Client = {
    get: async <T,>(k: string) => (k === key(ctx, "updates") ? w.feed : structuredClone(w.kv.get(k)) ?? null) as T | null,
    set: async (k, v) => { w.kv.set(k, v); },
    history: async (op, a: any) => {
      if (op === "getMany") return { values: Object.fromEntries(a.keys.filter((k: string) => w.kv.has(k)).map((k: string) => [k, structuredClone(w.kv.get(k))])) };
      w.kv.set(a.key, structuredClone(a.replacement.value));
      return { swapped: true };
    },
    request: async <T,>(_m: string, path: string) => {
      if (w.down) throw new Error("offline");
      return (path === "me" ? { user: { id: w.me } } : path.includes("/updates") ? { updates: w.feed.slice(0, Number(/limit=(\d+)/.exec(path)?.[1] ?? 50)) } : answer()) as T;
    },
    invoke: async <T,>(action: string) => {
      if (action === "teamboard.tasks.list.v1") return answer() as T;
      if (action === "focus.session.status.v1") return { status: w.focus ? "active" : "idle", remainingSeconds: w.focus } as T;
      throw new Error("not here");
    },
  };
  const denied = Object.assign(new Error("no"), { code: "capability_not_granted" });
  const env: RemindEnv = {
    client, now: () => w.now,
    schedule: async (op, a) => { if (w.refuse === "schedule") throw denied; if (op === "set") w.entries.set(String(a.id), a); else w.entries.delete(String(a.id)); },
    notify: async (op, a) => {
      if (w.refuse === "notify") throw denied;
      if (op !== "activity") return;
      expect(parseActivityCall(a)).toMatchObject({ ok: true });
      w.up = a.op === "start" ? a : null;
      if (a.op === "start") w.cards.push(a);
    },
  };
  const fire = (id = ctx.project ?? "own", more: Record<string, unknown> = {}) => runReminder(env, ctx, { id, scheduledFor: w.now, ...more });
  return { w, env, fire, set: () => setReminder(env, ctx, { days: [1, 2, 3, 4, 5], time: "17:30" }) };
}

describe("in words", () => {
  const say = (days: number[], time = "17:30") => whenWords({ days, time }).replace(/ at .*/, "");
  it("says the days as a person would", () => {
    expect(say([5, 1, 2, 3, 4])).toBe("Weekdays");
    expect(say([0, 1, 2, 3, 4, 5, 6])).toBe("Every day");
    expect(say([6, 0])).toBe("Weekends");
    expect(say([1])).toBe("Mondays");
    expect(say([4, 1])).toBe("Mondays and Thursdays");
    expect(daysWords([0, 1, 3])).toBe("Mon, Wed and Sun");
    expect(whenWords({ days: [1, 2, 3, 4, 5], time: "17:30" })).toMatch(/^Weekdays at (5:30 PM|17:30)$/);
    expect(whenInside({ days: [1], time: "09:00" })).toMatch(/^on Mondays at /);
    expect(whenInside({ days: [0, 6], time: "09:00" })).toMatch(/^weekends at /);
  });
  it("takes only real days and times", () => {
    expect(readWhen([1, 1, 9, "2", 3], "07:05")).toEqual({ days: [1, 3], time: "07:05" });
    expect(readWhen([], "07:05")).toMatch(/at least one day/);
    expect(readWhen([1], "25:00")).toMatch(/Pick a time/);
    expect(readBook({ list: [{ id: "a", place: { workspace: "w" }, days: [1], time: "9" }, null], showing: { id: 1 }, offered: "yes" })).toEqual({ list: [] });
  });
  it("counts what is finished, then what changed, and cuts a long project name", () => {
    const now = at(24);
    expect(cardWords("Website", { finished: 3, changed: 5 }, at(22), now)).toEqual({ title: "Time to check in on Website", subtitle: "3 things finished since Tuesday" });
    expect(cardWords("Website", { finished: 0, changed: 1 }, at(23), now).subtitle).toBe("1 update since yesterday");
    expect(cardWords("", { finished: 1, changed: 1 }, null, now)).toEqual({ title: "Time to check in", subtitle: "1 thing finished in the last 7 days" });
    expect(cardWords("", null, at(22), now).subtitle).toBe("Your last one was Tuesday");
    expect(cardWords("x".repeat(200), null, null, now).title.length).toBeLessThanOrEqual(80);
  });
});

describe("when", () => {
  it("finds the next day and tells the host the offset of that day", () => {
    const r = { days: [1, 2, 3, 4, 5], time: "17:30" };
    expect(nextDue(r, at(24, 9))).toBe(at(24));
    expect(nextDue(r, at(25))).toBe(at(28)); // Friday evening to Monday
    expect(offsetFor(r, at(24))).toBe(-new Date(at(25)).getTimezoneOffset() || 0);
    expect(hostEntry({ id: "prj_1", place: { workspace: "w", name: "Website" }, ...r, offset: 60 })).toMatchObject({ id: "remind.prj_1", daily: "17:30", days: r.days, tzOffsetMinutes: 60, missed: "once", label: "Remind you to check in on Website" });
  });
  it("a button carries the workspace it is from, within what the host takes", () => {
    for (const c of [OWN, TEAM]) for (const answer of ["write", "later"] as const) {
      const id = buttonId(answer, c);
      expect(id).toMatch(/^[a-z0-9._-]{1,64}$/);
      expect(readButton(id)).toEqual({ answer, context: { workspace: c.workspace, ...("account" in c ? { account: c.account } : {}) } });
    }
    expect(buttonId("write", { workspace: "local:one" })).toBe("write");
    expect(readButton("write")).toEqual({ answer: "write", context: null });
    expect(readButton("join.x")).toBeNull();
    expect(readButton(undefined)).toBeNull();
    expect(ACTIVITY_VERSION).toBe(1);
  });
});

describe("one reminder for a project", () => {
  const own = (set: boolean) => ({ reminder: set ? { days: [1], time: "17:30" } as Reminder : null, offer: true, set: vi.fn(async () => {}), off: vi.fn(async () => {}) }) as unknown as Remind;
  const days = (on: boolean | null) => ({ reminder: on, plan: { days: [1, 3], time: "11:00", zone: "UTC" }, zone: "UTC", now: at(24), remind: vi.fn(async () => null) }) as unknown as CheckinDays;
  it("the picked time takes the place of the one before check-in days, and the other way round", async () => {
    const r = own(false), d = days(true), one = oneReminder(r, d);
    expect([one.replaces, one.remind.offer, one.start]).toEqual([true, false, { days: [1, 3], time: "10:30" }]);
    await one.remind.set({ days: [1], time: "17:30" });
    expect(d.remind).toHaveBeenCalledWith(false);
    const r2 = own(true), other = oneReminder(r2, days(false));
    await other.days.remind(true);
    expect(r2.off).toHaveBeenCalledWith(expect.stringMatching(/^This takes the place of your reminder on Mondays at /));
    await other.days.remind(false);
    expect(r2.off).toHaveBeenCalledTimes(1);
  });
});

describe("the reminder", () => {
  it("shows one card without a task's title, and says how much is new", async () => {
    const { w, fire, set } = world(TEAM);
    w.feed = [checkin(at(22), "usr_me")];
    w.tasks = [task("a", "done", at(23)), task("b", "done", at(24, 9)), task("c", "done", at(21)), task("d", "doing", at(23))];
    expect(await set()).toMatchObject({ words: expect.stringMatching(/^Weekdays at /), reminder: { id: "prj_web", place: { name: "Website" } } });
    expect(w.entries.get("remind.prj_web")).toMatchObject({ action: "checkin.remind.run.v1", input: { id: "prj_web" } });
    expect(await fire()).toMatchObject({ shown: true });
    expect(w.cards).toHaveLength(1);
    expect(w.up).toMatchObject({ title: "Time to check in on Website", subtitle: "2 things finished since Tuesday" });
    expect(JSON.stringify(w.cards)).not.toContain("Secret");
  });
  it("is silent after today's check-in, but not after someone else's", async () => {
    const { w, fire, set } = world(TEAM);
    w.tasks = [task("a", "done", at(24, 8))];
    await set();
    w.feed = [checkin(at(24, 9), "usr_me")];
    expect(await fire()).toEqual({ shown: false, why: "checked_in" });
    w.feed = [checkin(at(24, 9), "usr_other")];
    expect(await fire()).toMatchObject({ shown: true });
  });
  it("finds one's own check-in in a large team, behind fifty newer ones", async () => {
    const { w, fire, set } = world(TEAM), others = Array.from({ length: 70 }, (_, i) => checkin(at(24, 17) - i * MIN, `usr_${i}`));
    w.tasks = [task("a", "done", at(24, 8))];
    await set();
    w.feed = [...others, checkin(at(24, 9), "usr_me")];
    expect(await fire()).toEqual({ shown: false, why: "checked_in" });
    w.feed = [...others, checkin(at(22), "usr_me")];
    expect(await fire()).toMatchObject({ shown: true, card: { subtitle: "1 thing finished since Tuesday" } });
  });
  it("is silent for someone who said Not today", async () => {
    const { w, env, fire, set } = world(TEAM);
    w.tasks = [task("a", "done", at(24, 8))];
    await set();
    env.away = async (c, me) => c.project === "prj_web" && me === "usr_me";
    expect(await fire()).toEqual({ shown: false, why: "away" });
  });
  it("is silent when nothing happened since the last one, and speaks up when the Board cannot say", async () => {
    const { w, env, fire, set } = world(OWN);
    w.feed = [checkin(at(23))];
    w.tasks = [task("a", "done", at(20)), task("b", "todo", at(20))];
    await set();
    expect(await fire()).toEqual({ shown: false, why: "nothing_new" });
    const invoke = env.client.invoke;
    env.client.invoke = async <T,>(action: string, input: unknown) => { if (action.startsWith("teamboard")) throw new Error("not here"); return invoke<T>(action, input); };
    expect(await fire()).toMatchObject({ shown: true, card: { subtitle: "Your last one was yesterday" } });
  });
  it("waits for a focus block to end, the same day only", async () => {
    const { w, fire, set } = world(OWN);
    w.tasks = [task("a", "done", at(24, 9))];
    await set();
    w.focus = 20 * 60;
    expect(await fire()).toEqual({ shown: false, why: "waits" });
    expect(w.entries.get("again.own")).toMatchObject({ every: 21, input: { id: "own", again: true } });
    w.focus = 0; w.now += 21 * MIN;
    expect(await fire("own", { again: true })).toMatchObject({ shown: true });
    expect(w.entries.has("again.own")).toBe(false);
    w.now = at(24, 23, 50); w.focus = 20 * 60;
    await fire();
    expect(w.entries.has("again.own")).toBe(false);
  });
  it("drops one that was missed on another day", async () => {
    const { w, fire, set } = world(OWN);
    w.tasks = [task("a", "done", at(24, 9))];
    await set();
    w.now = at(25, 8);
    expect(await fire("own", { scheduledFor: at(24) })).toEqual({ shown: false, why: "missed" });
    expect(await fire("own", { scheduledFor: at(25, 7) })).toMatchObject({ shown: true });
  });
  it("holds a second project's card until the first is answered, or an hour has gone", async () => {
    const a = world(TEAM);
    a.w.tasks = [task("a", "done", at(24, 9))];
    await a.set();
    await setReminder(a.env, { ...TEAM, project: "prj_app" }, { days: [4], time: "17:30" });
    expect(await a.fire()).toMatchObject({ shown: true });
    expect(await a.fire("prj_app")).toEqual({ shown: false, why: "waits" });
    expect(a.w.entries.get("again.prj_app")).toMatchObject({ every: 10 });
    await answerReminder(a.env, TEAM, "write");
    expect(a.w.up).toBeNull();
    expect(await a.fire("prj_app", { again: true })).toMatchObject({ shown: true });
    a.w.now += 61 * MIN;
    expect(await a.fire()).toMatchObject({ shown: true });
  });
  it("Later asks again in an hour, and not tomorrow", async () => {
    const { w, env, fire, set } = world(OWN);
    w.tasks = [task("a", "done", at(24, 9))];
    await set(); await fire();
    expect(await answerReminder(env, OWN, "later")).toMatchObject({ again: w.now + HOUR, place: OWN });
    expect(w.up).toBeNull();
    expect(w.entries.get("again.own")).toMatchObject({ every: 60 });
    expect(await answerReminder(env, OWN, "later")).toEqual({ place: null }); // a second press on a card that is gone
    w.now = at(24, 23, 30); await fire();
    expect(await answerReminder(env, OWN, "later")).toMatchObject({ again: null });
  });
  it("Write it leaves word for the page of that project, and a post takes the card and the Later away", async () => {
    const { w, env, fire, set } = world(TEAM);
    w.tasks = [task("a", "done", at(24, 9))];
    await set(); await fire();
    const { project: _, ...workspace } = TEAM; // the press comes with the workspace alone
    expect(await answerReminder(env, workspace, "write")).toMatchObject({ place: { project: "prj_web", org: "org_1" } });
    expect((await loadBook(env.client, TEAM)).write).toEqual({ id: "prj_web", at: w.now });
    w.now += MIN; await fire(); await answerReminder(env, TEAM, "later"); await fire();
    await answerReminder(env, { ...TEAM, project: "prj_app" }, "posted");
    expect(w.up).not.toBeNull();
    await answerReminder(env, TEAM, "posted");
    expect(w.up).toBeNull();
    expect(w.entries.has("again.prj_web")).toBe(false);
  });
  it("tries a portal it cannot reach a few times, and a refused card says nothing", async () => {
    const { w, fire, set } = world(TEAM);
    w.tasks = [task("a", "done", at(24, 9))];
    await set();
    w.down = true;
    expect(await fire()).toEqual({ shown: false, why: "unread" });
    expect(w.entries.get("again.prj_web")).toMatchObject({ every: 15, input: { tries: 1 } });
    await fire("prj_web", { again: true, tries: 3 });
    expect(w.entries.has("again.prj_web")).toBe(false);
    w.down = false; w.refuse = "notify";
    expect(await fire()).toEqual({ shown: false, why: "refused" });
  });
  it("says when Mini may not show it or wake it, and keeps nothing it cannot run", async () => {
    const a = world(OWN);
    a.w.refuse = "notify";
    expect((await a.set()).problem).toMatch(/allow Check-ins to use notifications/);
    const b = world(OWN);
    b.w.refuse = "schedule";
    await expect(b.set()).rejects.toThrow(/could not set the reminder/);
    expect(b.w.kv.has(bookKey(OWN))).toBe(false);
  });
  it("turning it off takes the times and the card away, and a wake for it afterwards cleans up", async () => {
    const { w, env, fire, set } = world(OWN);
    w.tasks = [task("a", "done", at(24, 9))];
    await set(); await fire();
    expect(await removeReminder(env, OWN)).toMatchObject({ removed: { id: "own" } });
    expect([w.entries.size, w.up]).toEqual([0, null]);
    w.entries.set("remind.own", {});
    expect(await fire()).toEqual({ shown: false, why: "gone" });
    expect(w.entries.size).toBe(0);
  });
  it("moves the host's clock when the offset changed", async () => {
    const { w, env, fire, set } = world(OWN);
    await set();
    const k = bookKey(OWN), book = w.kv.get(k) as { list: Reminder[] };
    w.kv.set(k, { ...book, list: book.list.map(r => ({ ...r, offset: 999 })) });
    await fire();
    expect((await loadBook(env.client, OWN)).list[0]?.offset).toBe(offsetFor({ days: [1, 2, 3, 4, 5], time: "17:30" }, w.now));
  });
});

describe("around the days the clocks change", () => {
  const zone = process.env.TZ;
  afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  /** The host's next ring after `from`: the fixed distance from UTC it was given last. */
  const next = (e: { daily: string; days: number[]; tzOffsetMinutes: number }, from: number): number => {
    const DAY = 24 * HOUR, off = e.tzOffsetMinutes * MIN, [h = 0, m = 0] = e.daily.split(":").map(Number);
    let t = Math.floor((from + off) / DAY) * DAY + h * HOUR + m * MIN - off;
    while (t <= from || !e.days.includes(new Date(t + off).getUTCDay())) t += DAY;
    return t;
  };
  it.each([["in autumn", "2027-10-29T12:00Z"], ["in spring", "2027-03-26T12:00Z"]])("asks once a day at the picked time %s", async (_, from) => {
    process.env.TZ = "Europe/Berlin"; // the clocks change on 28 March and 31 October 2027, both a Sunday
    const { w, env } = world(OWN, Date.parse(from));
    w.tasks = [task("a", "done", w.now - HOUR)];
    await setReminder(env, OWN, { days: [0, 1, 2, 3, 4, 5, 6], time: "17:30" });
    const start = new Date(w.now).getDate();
    for (let i = 0; i < 5; i++) {
      w.now = next(w.entries.get("remind.own") as Parameters<typeof next>[0], w.now);
      await runReminder(env, OWN, { id: "own", scheduledFor: w.now });
    }
    const rang = w.cards.map(c => { const d = new Date(c.startedAt as number); return `${d.getDate()} ${d.getHours()}:${d.getMinutes()}`; });
    const days = _ === "in autumn" ? [29, 30, 31, 1] : [26, 27, 28, 29];
    expect(start).toBe(days[0]);
    expect(rang.slice(0, 4)).toEqual(days.map(d => `${d} 17:30`));
  });
});
