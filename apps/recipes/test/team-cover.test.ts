// Covering for a teammate who runs a shared recipe (../src/teamCover.ts): what counts as an ask, a yes and an offer, two and three
// people in one room, and the routine that ends by itself at the moment the other one goes on.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CollabEntry } from "@mini/types";
import { KEY, type Recipe, type Routine, type RunRecord, type ScheduleForm, nextRoutinesWidget, nextRuns } from "../src/core";
import { ended, nextRunOf } from "../src/skip";
import { type Cover, coverId, coverList, coverWord, coverable, coveringWith, coversId, coversValue, offerId, offerList, readCover, readCovers, quiet, readOffer, spentCover, timesWords } from "../src/teamCover";
import { spent, suggestionList } from "../src/suggestions";
import { askList } from "../src/teamAsks";
import { type TeamRecipes, openTeamRecipes, teamKey, teamList } from "../src/teamRecipes";
import { resultList } from "../src/teamResults";
import { myWhen, runnerList } from "../src/teamRuns";
import { planWeek } from "../src/week";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { collabOf, relay, teamScope } from "./teamNet";

const ITEM = teamKey("weekly", "usr_sam"), DAY = 86_400_000;
const recipe = (over: Partial<Recipe> = {}): Recipe => ({ id: "weekly", title: "Weekly summary", description: "", icon: "note", category: "notes", inputs: [], prompt: "", steps: [{ action: "notes.search.v1", input: { query: "week" } }], apps: ["dev.mini.notes"], actions: ["notes.search.v1"], mode: "ask", createdAt: 5, updatedAt: 5, ...over });
const daily: ScheduleForm = { kind: "daily", at: "09:00", timeZone: "Asia/Kolkata" };
const times = { schedule: daily, tz: 330 };
const routine = (over: Partial<Routine> = {}): Routine => ({ id: "rt_private", recipeId: "weekly", label: "My secret label", inputs: { q: "private" }, schedule: daily, catchUp: false, tzOffsetMinutes: 330, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, ...over });
/** Midnight in Kolkata, `n` days on, and the day it begins. */
const inDays = (n: number, now = Date.now()) => { const day = new Date(now + 330 * 60_000 + n * DAY).toISOString().slice(0, 10); return { day, until: Date.parse(`${day}T00:00:00+05:30`) }; };
const ask = (over = {}) => ({ v: 1, kind: "cover", id: "c_1", by: "Sam", ...inDays(3), ...times, ...over });
const entry = (id: string, by: string, value: unknown, seq = 1) => ({ id, by, at: Date.now(), seq, value }) as unknown as CollabEntry<unknown>;

const open: TeamRecipes[] = [];
afterEach(() => { for (const r of open.splice(0)) r.close(); vi.useRealTimers(); });
const tick = () => new Promise((r) => setTimeout(r, 5));

const as = async (net: ReturnType<typeof relay>, id: string, name: string, role?: "viewer") => { const r = (await openTeamRecipes(collabOf(teamScope(id, name, role), net).collab)) as TeamRecipes; open.push(r); return r; };
async function three() {
  const net = relay();
  const [sam, kim, lee] = [await as(net, "usr_sam", "Sam"), await as(net, "usr_kim", "Kim"), await as(net, "usr_lee", "Lee")];
  await sam.share(recipe(), { defaults: false });
  await tick();
  const live = () => [...net.entries].filter(([, e]) => !e.tomb).map(([id]) => id);
  return { net, sam, kim, lee, live };
}

describe("what counts", () => {
  it("an ask holds an end that fits its day, and times anyone can run at", () => {
    expect(readCover(ask())).toEqual(ask());
    expect(readCover(ask({ skips: true, note: "x", schedule: { ...daily, inputs: { q: "private" } } }))).toEqual(ask({ skips: true }));
    for (const bad of [{ until: inDays(5).until }, { until: "soon" }, { day: "2026-02-31" }, { day: "soon" }, { id: "a b" }, { schedule: { kind: "cron", cron: "* * * * *" } }, { schedule: { kind: "event" } }, { schedule: { kind: "daily", at: "99:00" } }, { schedule: null }, { tz: 99999 }, { v: 2 }]) expect(readCover(ask(bad))).toBeNull();
    expect(readCover(ask({ schedule: { ...daily, timeZone: "No/Where" } }))?.schedule).not.toHaveProperty("timeZone");
    expect(readCover(ask({ by: "Sa\u202em" }))?.by).toBe("Sam");
    expect(readCovers({ v: 1, kind: "covers", by: "Kim", to: "../x" })).toBeNull();
    expect(readOffer({ v: 1, kind: "offer" })).toEqual({ v: 1, kind: "offer", by: "A teammate" });
    expect(timesWords(times)).toBe("Every day at 9:00 AM (India Standard Time)");
  });
  it("a routine every 3 months is covered every 3 months, and an older Recipes, which would run it every month, is not asked", () => {
    const quarterly = { schedule: { kind: "monthly", on: "first monday", at: "09:00", every: 3, date: "2027-01-01", timeZone: "Asia/Kolkata" }, tz: 330 };
    const c = readCover({ ...ask(), ...quarterly });
    expect(c).toMatchObject({ v: 2, schedule: quarterly.schedule });
    expect(readCover(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(readCover(ask())?.v).toBe(1);
  });
  it("goes by who the portal says wrote it, and a yes only for the ask it was said to", () => {
    const asked = entry(coverId(ITEM, "usr_sam"), "usr_sam", ask()), yes = (to = "c_1", by = "usr_kim") => entry(coversId(ITEM, "usr_sam"), by, { v: 1, kind: "covers", by: "Kim", to }, 2);
    expect(coverList([asked], "usr_sam")).toMatchObject([{ item: ITEM, person: "usr_sam", mine: true, skips: false }]);
    expect(coverList([entry(asked.id, "usr_lee", ask())], "usr_kim")).toEqual([]);
    expect(coverList([asked, yes()], "usr_kim")[0]?.who).toEqual({ person: "usr_kim", by: "Kim", mine: true });
    expect(coverList([asked, yes("c_0")], "usr_kim")[0]).not.toHaveProperty("who");
    expect(coverList([asked, yes("c_1", "usr_sam")], "usr_kim")[0]).not.toHaveProperty("who");
    // Over at the same moment for everybody.
    const { until } = ask();
    expect(coverList([asked, yes()], "usr_kim", until - 1)).toHaveLength(1);
    expect(coverList([asked, yes()], "usr_kim", until)).toEqual([]);
  });
  it("offers are each person’s own, and over after two weeks; what is spent is only one’s own", () => {
    const o = entry(offerId(ITEM, "usr_sam", "usr_kim"), "usr_kim", { v: 1, kind: "offer", by: "Kim" }), forged = entry(offerId(ITEM, "usr_sam", "usr_lee"), "usr_kim", o.value), self = entry(offerId(ITEM, "usr_sam", "usr_sam"), "usr_sam", o.value);
    expect(offerList([o, forged, self], "usr_kim")).toEqual([{ item: ITEM, to: "usr_sam", person: "usr_kim", by: "Kim", mine: true }]);
    expect(offerList([o], "usr_kim", Date.now() + 15 * DAY)).toEqual([]);
    const asked = entry(coverId(ITEM, "usr_sam"), "usr_sam", ask()), yes = entry(coversId(ITEM, "usr_sam"), "usr_kim", { v: 1, kind: "covers", by: "Kim", to: "c_1" });
    const shared = new Set([ITEM]);
    expect(spentCover([asked, yes, o], "usr_kim", shared)).toEqual([]);
    expect(spentCover([asked, yes, o], "usr_kim", new Set())).toEqual([o.id]); // until the ask itself is taken back
    expect(spentCover([asked, yes, o], "usr_sam", new Set())).toEqual([asked.id]);
    expect(spentCover([yes], "usr_kim", shared)).toEqual([yes.id]);
    expect(spentCover([asked, yes], "usr_kim", shared, ask().until)).toEqual([yes.id]);
  });
  it("the lists an older Recipes has leave all three out, and these leave out theirs", () => {
    const three = [entry(coverId(ITEM, "usr_sam"), "usr_sam", ask()), entry(coversId(ITEM, "usr_sam"), "usr_kim", { v: 1, kind: "covers", by: "Kim", to: "c_1" }), entry(offerId(ITEM, "usr_sam", "usr_kim"), "usr_kim", { v: 1, kind: "offer", by: "Kim" })];
    for (const list of [teamList, runnerList, suggestionList, askList, resultList]) expect(list(three, "usr_kim")).toEqual([]);
    expect(spent(three, "usr_kim", new Set())).toEqual([]);
    const runs = [entry(`runs~${ITEM}~usr_sam`, "usr_sam", { v: 1, kind: "runs", by: "Sam", when: "Every day" })];
    expect([coverList(runs, "usr_kim"), offerList(runs, "usr_kim"), spentCover(runs, "usr_sam", new Set())]).toEqual([[], [], []]);
  });
  it("only one routine at set times can be covered, and one that covers is nobody’s own", () => {
    const item = { key: ITEM, mine: true }, of = (rows: Routine[]) => coverable(item, [recipe()], {}, rows)?.times;
    const cover = { item: ITEM, person: "usr_lee", name: "Lee", ask: "c_9", day: "2030-01-01" };
    expect(of([routine()])).toEqual(times);
    expect(of([routine(), routine({ id: "b", cover, endsAt: 9 })])).toEqual(times);
    for (const no of [[], [routine(), routine({ id: "b" })], [routine({ enabled: false })], [routine({ schedule: { kind: "event" }, triggerOnEvent: "x.y" })], [routine({ triggerOnEvent: "x.y" })], [routine({ schedule: { kind: "cron", cron: "0 9 * * *" } })]]) expect(of(no)).toBeUndefined();
    expect(myWhen(item, [recipe()], {}, [routine({ cover, endsAt: Date.now() + DAY })])).toBe("");
  });
});

describe("in one room", () => {
  it("an offer, an ask, a yes and a skip, each seen by everybody; only the times and the day go", async () => {
    const { net, sam, kim, lee } = await three();
    await kim.offerCover(ITEM, "usr_sam");
    await tick();
    expect(sam.offers()).toEqual([{ item: ITEM, to: "usr_sam", person: "usr_kim", by: "Kim", mine: false }]);
    await sam.askCover(ITEM, times, inDays(3));
    await tick();
    expect(Object.keys(net.entries.get(coverId(ITEM, "usr_sam"))?.value as object).sort()).toEqual(["by", "day", "id", "kind", "schedule", "tz", "until", "v"]);
    await expect(sam.skipsOwn(sam.covers()[0])).rejects.toThrow("Nobody covers for you");
    await kim.coverFor(kim.covers()[0]);
    await tick();
    expect(lee.covers()[0]).toMatchObject({ by: "Sam", skips: false, who: { by: "Kim", mine: false } });
    await sam.skipsOwn(sam.covers()[0]);
    await tick();
    expect(lee.covers()[0]).toMatchObject({ skips: true, who: { by: "Kim" } });
    // Back early: the ask goes, and with it the yes.
    await sam.stopCover(sam.covers()[0]);
    await tick();
    expect(kim.covers()).toEqual([]);
  });
  it("tells Mini what was done, never when, for whom or what it runs with, and not what was taken back", async () => {
    const net = relay(), said: string[] = [], tell = (words: string, item: { title: string }) => { said.push(`${words}: ${item.title}`); };
    const [sam, kim] = [await openTeamRecipes(collabOf(teamScope("usr_sam", "Sam"), net).collab, tell), await openTeamRecipes(collabOf(teamScope("usr_kim", "Kim"), net).collab, tell)] as [TeamRecipes, TeamRecipes];
    open.push(sam, kim);
    await sam.share(recipe(), { defaults: false });
    await tick();
    await kim.offerCover(ITEM, "usr_sam");
    await sam.askCover(ITEM, times, inDays(3));
    await tick();
    await kim.coverFor(kim.covers()[0]);
    await tick();
    await sam.skipsOwn(sam.covers()[0]);
    await kim.stopCovering(kim.covers()[0]);
    await sam.stopCover(sam.covers()[0]);
    expect(said).toEqual(["shared it", "offered to cover for a teammate", "asked for cover", "covers for a teammate"].map((w) => `${w}: Weekly summary`));
  });
  it("of two who say yes at once one covers, and the other is told and turns nothing on", async () => {
    const { sam, kim, lee } = await three();
    await sam.askCover(ITEM, times, inDays(3));
    await tick();
    const got = await Promise.allSettled([kim.coverFor(kim.covers()[0]), lee.coverFor(lee.covers()[0])]);
    await tick();
    expect(got.map((g) => g.status).sort()).toEqual(["fulfilled", "rejected"]);
    const who = sam.covers()[0]?.who?.by;
    expect(got.map((g) => g.status === "fulfilled")).toEqual([who === "Kim", who === "Lee"]);
    const late = who === "Kim" ? lee : kim;
    const first = who === "Kim" ? kim : lee;
    await expect(first.coverFor(first.covers()[0])).rejects.toThrow("You cover for Sam already."); // in another window
    await expect(late.coverFor(late.covers()[0])).rejects.toThrow(`${who} said yes first, so nothing was turned on here.`);
    // Once the first one stops, the other can.
    await first.stopCovering(sam.covers()[0]);
    await tick();
    await late.coverFor(late.covers()[0]);
    await tick();
    expect(sam.covers()[0]?.who?.by).toBe(who === "Kim" ? "Lee" : "Kim");
  });
  it("an ask that was taken back or asked again, or a recipe no longer shared, takes no yes", async () => {
    const { sam, kim, live } = await three();
    await sam.askCover(ITEM, times, inDays(3));
    await tick();
    const read = kim.covers()[0];
    await sam.askCover(ITEM, times, inDays(5));
    await tick();
    await expect(kim.coverFor(read)).rejects.toThrow("Sam does not ask for cover any more");
    await sam.stop(ITEM);
    await tick();
    await expect(kim.coverFor(kim.covers()[0])).rejects.toThrow("not shared any more");
    expect(live().some((id) => id.startsWith("covers~"))).toBe(false);
  });
  it("without a connection nothing is asked, promised or taken back, and nothing waits to go later", async () => {
    const { net, sam, kim, live } = await three();
    await sam.askCover(ITEM, times, inDays(3));
    await tick();
    const before = live();
    net.offline("usr_kim", true); net.offline("usr_sam", true);
    for (const go of [kim.coverFor(kim.covers()[0]), kim.offerCover(ITEM, "usr_sam"), sam.askCover(ITEM, times, inDays(4)), sam.stopCover(sam.covers()[0])]) await expect(go).rejects.toThrow("You are not connected");
    net.offline("usr_kim", false); net.offline("usr_sam", false);
    await tick();
    expect(live()).toEqual(before);
    expect(kim.covers()[0]).not.toHaveProperty("who");
  });
  it("a yes that met a lost connection is taken back alone: a teammate's yes from meanwhile stays", async () => {
    const { net, sam, kim, lee } = await three();
    await sam.askCover(ITEM, times, inDays(3));
    await tick();
    const cover = kim.covers()[0];
    // Kim's app has not heard yet that the connection is gone.
    net.away.add("usr_kim");
    await expect(kim.coverFor(cover)).rejects.toThrow("Check your connection");
    await lee.coverFor(lee.covers()[0]);
    net.offline("usr_kim", false);
    await tick();
    expect(sam.covers()[0]?.who?.by).toBe("Lee");
  });
  it("a portal that says no leaves no yes, and a viewer can’t say it", async () => {
    const { net, sam, kim } = await three();
    await sam.askCover(ITEM, times, inDays(3));
    await tick();
    net.refuse = true;
    await expect(kim.coverFor(kim.covers()[0])).rejects.toThrow("could not be changed");
    net.refuse = false;
    expect(kim.covers()[0]).not.toHaveProperty("who");
    const viewer = await as(net, "usr_vi", "Vi", "viewer");
    expect(viewer.covers()).toHaveLength(1);
    await expect(viewer.coverFor(viewer.covers()[0])).rejects.toThrow("not change it");
  });
});

describe("a cover that stops or fails", () => {
  const cover = { item: ITEM, person: "usr_sam", name: "Sam", ask: "c_1", day: inDays(3).day };
  const covers = (over: Partial<Routine> & { held?: object; history?: Pick<RunRecord, "status" | "at">[] } = {}) => ({ ...routine({ id: "rt_cover", endsAt: inDays(3).until, cover }), ...over });
  const said = (value: unknown, at = Date.now(), me = "usr_kim") => coverList([entry(coverId(ITEM, "usr_sam"), "usr_sam", ask({ skips: true })), { ...entry(coversId(ITEM, "usr_sam"), "usr_kim", value, 2), at }], me)[0] as Cover;
  it("tells only what the yes agreed to, and only from the computer the routine is or was on", () => {
    const yes = said(coversValue("Kim", "c_1", { on: true })), now = Date.now();
    expect(coverWord(yes, [covers()], [], now)).toBeNull();
    expect(coverWord(yes, [covers({ history: [{ status: "error", at: now }] })], [], now)).toEqual({ on: true, trouble: "fails" });
    expect(coverWord(yes, [covers({ history: [{ status: "ok", at: now }, { status: "error", at: now - 1 }] })], [], now)).toBeNull();
    expect(coverWord(yes, [covers({ held: {} })], [], now)).toEqual({ on: true, trouble: "paused" });
    expect(coverWord(yes, [covers({ enabled: false, updatedAt: now - 5 })], [], now)).toEqual({ on: false, at: now - 5 });
    // Mini turned it off after a run that failed.
    expect(coverWord(yes, [covers({ enabled: false, updatedAt: 1, pausedReason: "PRIVATE reason", history: [{ status: "error", at: now - 9 }] })], [], now)).toEqual({ on: false, at: now - 9, trouble: "fails" });
    expect(coverWord(yes, [], [{ cover, keptAt: now - 7 }], now)).toEqual({ on: false, at: now - 7 });
    expect(coverWord(yes, [covers({ enabled: false, updatedAt: 1 }), covers({ id: "rt_2", updatedAt: 2 })], [], now)).toBeNull();
    // Another computer of Kim's, another person, and a yes from before anything was told.
    expect(coverWord(yes, [], [], now)).toBeNull();
    expect(coverWord(said(coversValue("Kim", "c_1", { on: true }), now, "usr_sam"), [covers({ enabled: false })], [], now)).toBeNull();
    expect(coverWord(said({ v: 1, kind: "covers", by: "Kim", to: "c_1" }), [covers({ enabled: false })], [], now)).toBeNull();
    // One that is on says so again once a day.
    expect(coverWord(said(coversValue("Kim", "c_1", { on: true }), now - DAY), [covers()], [], now)).toEqual({ on: true });
    expect([quiet(yes, now), quiet(said(coversValue("Kim", "c_1", { on: true }), now - 4 * DAY), now)]).toEqual([false, true]);
  });
  it("what comes from the room is checked, and an older Recipes reads a stopped one as no cover", () => {
    const now = Date.now(), off = coversValue("Kim", "c_1", { on: false, at: now - 60_000, trouble: "fails" });
    expect(off.to).not.toBe("c_1"); // all that an older one compares
    expect(said(off, now, "usr_sam")).toMatchObject({ stopped: { by: "Kim", at: now - 60_000, trouble: "fails" } });
    expect(said(off, now, "usr_sam")).not.toHaveProperty("who");
    for (const at of [now + DAY, 5, "soon", null]) expect(said({ ...off, at }, now, "usr_sam").stopped).not.toHaveProperty("at");
    expect(readCovers({ ...off, trouble: "<b>", note: "x", at: Number.NaN })).toEqual({ v: 1, kind: "covers", by: "Kim", to: "off", off: "c_1", tells: true });
    expect(said({ ...off, off: "c_0" })).not.toHaveProperty("stopped");
    const entries = [entry(coverId(ITEM, "usr_sam"), "usr_sam", ask()), entry(coversId(ITEM, "usr_sam"), "usr_kim", off, 2)];
    expect(spentCover(entries, "usr_kim", new Set([ITEM]))).toEqual([]);
    expect(spentCover(entries.slice(1), "usr_kim", new Set([ITEM]))).toEqual([coversId(ITEM, "usr_sam")]);
  });
  it("Sam hears that Kim’s stopped, and Lee can say yes then", async () => {
    const { net, sam, kim, lee } = await three();
    await sam.askCover(ITEM, times, inDays(3));
    await tick();
    await kim.coverFor(kim.covers()[0]);
    await tick();
    await sam.skipsOwn(sam.covers()[0]);
    await tick();
    await expect(lee.tellCover(lee.covers()[0], { on: false, at: 1 })).rejects.toThrow("You do not cover for Sam any more.");
    await kim.tellCover(kim.covers()[0], { on: true, trouble: "fails" });
    await tick();
    expect(sam.covers()[0]).toMatchObject({ who: { by: "Kim" }, word: { trouble: "fails" }, skips: true });
    await kim.tellCover(kim.covers()[0], { on: false, at: Date.now() });
    await tick();
    expect(sam.covers()[0]).toMatchObject({ stopped: { by: "Kim", mine: false }, skips: true });
    expect(JSON.stringify(net.log)).not.toMatch(/private|rt_|secret label/);
    await lee.coverFor(lee.covers()[0]);
    await tick();
    expect(sam.covers()[0]).toMatchObject({ who: { by: "Lee" } });
    expect(sam.covers()[0]).not.toHaveProperty("stopped");
  });
});

describe("the two routines", () => {
  const NOW = Date.parse("2026-12-24T10:00:00Z"), end = inDays(3, NOW); // Sunday 27 December, as it begins in Kolkata
  it("run every time exactly once between them, whatever zone either is in", () => {
    const zones: ScheduleForm[] = [daily, { kind: "daily", at: "00:00", timeZone: "Asia/Kolkata" }, { kind: "daily", at: "23:59", timeZone: "America/New_York" }, { kind: "weekdays", at: "18:30", timeZone: "UTC" }];
    for (const schedule of zones) {
      const all = nextRuns(schedule, 330, NOW, 8);
      const hers = all.filter((t) => t < end.until), his = all.filter((t) => t >= end.until); // worker.ts, as `endsAt` and as `skipUntil`
      expect(his[0]).toBe(nextRunOf({ enabled: true, schedule, tzOffsetMinutes: 330, skipUntil: end.until, host: { nextAt: all[0] } }, NOW));
      expect([...hers, ...his]).toEqual(all);
    }
    const r = { enabled: true, schedule: daily, tzOffsetMinutes: 330, endsAt: end.until };
    expect(nextRunOf({ ...r, host: { nextAt: end.until - 1 } }, NOW)).toBe(end.until - 1);
    expect(nextRunOf({ ...r, host: { nextAt: end.until } }, NOW)).toBeUndefined();
    const cover = { item: ITEM, person: "usr_sam", name: "Sam", ask: "c_1", day: end.day };
    expect(coveringWith([{ ...r, cover }], "c_1", end.until - 1)).toBeDefined();
    expect(coveringWith([{ ...r, cover }], "c_1", end.until)).toBeUndefined();
    // The widget names no run that will not come.
    const widget = (at: number) => nextRoutinesWidget([{ ...routine(), ...r, cover, history: [] }], () => undefined, {}, at).items?.[0];
    expect(widget(NOW)).toHaveProperty("time");
    expect(widget(end.until - 1)).not.toHaveProperty("time");
    const week = planWeek([{ ...r, id: "a", label: "A" }, { ...r, id: "b", label: "B", schedule: { kind: "hours", every: 1 }, host: { nextAt: NOW } }], { zone: "Asia/Kolkata", tz: 330 }, NOW);
    expect(week.days.map((d) => d.entries.length)).toEqual([0, 1, 1, 0, 0, 0, 0]);
    expect(week.days.map((d) => d.bands.length)).toEqual([1, 1, 1, 0, 0, 0, 0]);
  });
  async function made() {
    vi.useFakeTimers({ now: NOW });
    const f = fakeCtx({ invoke: () => ({ text: "Hello", status: "ok" }) });
    const { routine: r } = await worker["recipes.routine.create.v1"]({ conversationId: "c", prompt: "Check in", timeZone: "Asia/Kolkata", daily: "09:00" } as never, f.ctx);
    const cover = { item: ITEM, person: "usr_sam", name: "Sam", ask: "c_1", day: end.day };
    f.store.set(KEY.routine + r.id, { ...(f.store.get(KEY.routine + r.id) as Routine), endsAt: end.until, cover });
    const fire = (due: number, at = due) => { vi.setSystemTime(at); return worker["recipes.routine.fire.v1"]({ routineId: r.id, scheduledFor: due }, f.ctx); };
    return { ...f, id: r.id, fire, now: () => f.store.get(KEY.routine + r.id) as Routine, history: () => (f.store.get(KEY.history + r.id) ?? []) as RunRecord[] };
  }
  it("a cover runs until its day and is off then, by itself, with nothing in its history", async () => {
    const m = await made();
    expect(await m.fire(end.until - 15 * 3_600_000)).toMatchObject({ status: "ok" });
    expect(m.now().enabled).toBe(true);
    expect(await m.fire(end.until + 9 * 3_600_000)).toMatchObject({ status: "skipped" });
    expect(m.invoked).toHaveLength(1);
    expect(m.now()).toMatchObject({ enabled: false });
    expect(m.now()).not.toHaveProperty("pausedReason");
    expect(m.sched.get(m.id)?.enabled).toBe(false);
    expect(m.history()).toHaveLength(1);
  });
  it("what was due while the computer slept does not come after the end, and the history says so", async () => {
    const m = await made();
    await m.fire(end.until - 15 * 3_600_000, end.until + 60_000);
    expect(m.invoked).toEqual([]);
    expect(m.history()[0]?.summary).toContain("asleep");
    expect(m.now().enabled).toBe(false);
  });
  it("one that nothing fired is off once it is looked at, and turned on again it is one like any other", async () => {
    const m = await made();
    vi.setSystemTime(end.until);
    const { routines } = await worker["recipes.routines.list.v1"]({}, m.ctx) as { routines: Routine[] };
    expect(routines[0]).toMatchObject({ enabled: false });
    expect(ended(m.now(), Date.now())).toBe(true);
    const on = await worker["recipes.routine.resume.v1"]({ id: m.id }, m.ctx);
    expect(on.routine).toMatchObject({ enabled: true });
    expect(on.routine).not.toHaveProperty("endsAt");
    expect(on.routine).not.toHaveProperty("cover");
  });
  it("while all routines are paused it does not run, and its end is the same: off, with no line that the pause kept it", async () => {
    const m = await made();
    await worker["recipes.routines.pause.v1"]({}, m.ctx);
    expect(await m.fire(end.until - 15 * 3_600_000)).toMatchObject({ status: "skipped" });
    expect(m.now().enabled).toBe(true);
    const lines = m.history().length;
    expect(await m.fire(end.until + 9 * 3_600_000)).toMatchObject({ status: "skipped" });
    expect(m.invoked).toEqual([]);
    expect(m.now().enabled).toBe(false);
    expect(m.history()).toHaveLength(lines);
  });
});
