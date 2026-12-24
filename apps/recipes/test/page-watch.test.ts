// "Tell me when this page changes": one check of a watched page (src/watchRun.ts) and the words around it (src/pageWatch.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN, resolveInputs, type Routine, validateRecipe } from "../src/core";
import { type PageWatch, lookLine, missedBy, oftenOf, pageFrom, readState, scheduleFor, tellFailure, watchOf } from "../src/pageWatch";
import { pace } from "../src/watchRun";
import worker from "../src/worker";
import { fakeCtx, type FakeOpts } from "./fake-ctx";

const watch: PageWatch = { title: "Kettle", look: "appears", words: "In stock" };
const routine = (o: Partial<Routine> = {}): Routine => ({ id: "rt_1", recipeId: "watch-page", label: "Kettle", inputs: { url: "https://shop.example/kettle" }, watch, schedule: { kind: "hours", every: 1 }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, ...o });
type Ask = { watch?: { confirm?: boolean; end?: boolean; forget?: boolean } };

function setup(answer: (action: string, input: Ask, n: number) => unknown, r = routine(), o: FakeOpts = {}) {
  let n = 0;
  const c = fakeCtx({ ...o, invoke: (action, input: Ask) => (action === "browser.navigate.v1" ? answer(action, input, n) ?? { tabId: "t1" } : input.watch?.end || input.watch?.forget ? {} : answer(action, input, ++n)) });
  c.store.set(`routine:${r.id}`, r);
  return {
    ...c,
    fire: (manual = false) => worker["recipes.routine.fire.v1"]({ routineId: r.id, ...(manual ? { manual } : {}) }, c.ctx),
    toasts: () => c.caps.filter((x) => x.capability === "notify" && x.op === "toast").map((x) => x.args as { text: string; action?: string; view?: unknown }),
    state: () => readState(c.store.get(`watch-state:${r.id}`)),
    kept: () => c.store.get(`routine:${r.id}`) as Routine,
  };
}
const said = (w: Record<string, unknown>) => (action: string) => (action === "browser.navigate.v1" ? undefined : { watch: w });
const fails = (code: string, message = "x") => () => { throw Object.assign(new Error(message), { code }); };

beforeEach(() => { Object.assign(pace, { apart: 0, second: 0, retry: 0 }); });

describe("a check", () => {
  it("opens the page in a tab of its own and asks the Browser what changed", async () => {
    const t = setup(said({ verdict: "first", present: false }));
    const rec = await t.fire();
    expect(rec).toMatchObject({ status: "ok", steps: [], summary: "“In stock” is not on the page now. Mini tells you when it is." });
    expect(t.invoked).toEqual([
      { action: "browser.navigate.v1", input: { url: "https://shop.example/kettle", runId: "page-watch:w-rt_1", watch: true, newTab: true } },
      { action: "browser.page.compare.v1", input: { watchId: "w-rt_1", tabId: "t1", runId: "page-watch:w-rt_1", watch: { look: "appears", words: "In stock", title: "Kettle", notify: true, confirm: false, from: "https://shop.example/kettle" } } },
    ]);
    expect(t.state()).toMatchObject({ present: false, at: expect.any(Number) });
    // The Browser tells what changed; the routine's own message would be a second one, every hour.
    expect(t.toasts()).toEqual([]);
    expect(t.caps.some((x) => x.capability === "shell.sidebar")).toBe(false);
  });

  it("looks twice before a change counts, in the same tab, and keeps the line", async () => {
    const t = setup((action, i) => (action === "browser.navigate.v1" ? undefined : i.watch?.confirm ? { watch: { verdict: "found", line: "“In stock” is on the page now", present: true } } : { watch: { verdict: "maybe" } }));
    expect((await t.fire()).summary).toBe("“In stock” is on the page now");
    expect(t.invoked.map((i) => [i.action.split(".")[1], i.input.tabId ?? i.input.newTab])).toEqual([["navigate", true], ["page", "t1"], ["navigate", "t1"], ["page", "t1"]]);
    expect(t.state()).toMatchObject({ line: "“In stock” is on the page now", foundAt: expect.any(Number) });
  });

  it("stops and offers a word when the page changes every time, with one message", async () => {
    const t = setup(said({ verdict: "noisy", line: "New: “Headline”" }), routine({ watch: { title: "News", look: "any" } }));
    await t.fire();
    expect(t.toasts()).toEqual([expect.objectContaining({ text: expect.stringContaining("Mini stopped looking until you choose what to look for."), action: "Choose", view: { viewId: "main", params: { tab: "routines", routineId: "rt_1", watchWords: true } } })]);
    expect(t.kept()).toMatchObject({ enabled: false, pausedReason: "This page changes at almost every look." });
    expect(t.state().noisy).toBe(true);
  });

  it("tells a failing page once, at the second time, and not again until it worked", async () => {
    let ok = false;
    const t = setup((action) => (action === "browser.navigate.v1" ? undefined : { watch: ok ? { verdict: "same", present: false } : { problem: "error", status: 503 } }));
    const rec = await t.fire();
    expect(rec).toMatchObject({ status: "skipped", summary: "Not checked: the site answered with an error (503)." });
    expect(t.toasts()).toHaveLength(0);
    for (let i = 0; i < 4; i++) await t.fire();
    expect(t.toasts().map((x) => x.text)).toEqual(["Mini can’t check “Kettle”: the site answered with an error (503). It keeps trying."]);
    expect(t.kept().enabled).toBe(true);
    ok = true;
    await t.fire();
    expect(t.state()).not.toHaveProperty("toldFail");
  });

  it("gives up after a week of failures, and says so", async () => {
    const t = setup(said({ problem: "empty" }));
    t.store.set("watch-state:rt_1", { fails: 40, failing: Date.now() - 8 * 86_400_000, why: "x", toldFail: true });
    await t.fire();
    expect(t.toasts()).toHaveLength(1);
    expect(t.kept()).toMatchObject({ enabled: false, pausedReason: "For a week, the page was empty" });
  });

  it("stops asking when it is not allowed, and leaves a check out when it is nobody's fault", async () => {
    const no = setup(fails("request_denied", "Denied."));
    expect((await no.fire()).status).toBe("skipped");
    expect(no.kept().enabled).toBe(false);
    const away = setup(fails("internal", "Open the action's workspace or project before running it."));
    expect((await away.fire()).summary).toBe("Not checked: another workspace or project was open.");
    expect(away.toasts()).toEqual([]);
    expect(away.state().fails).toBeUndefined();
    expect(away.kept().enabled).toBe(true);
  });

  it("tries a page that did not answer in time again, and asks for its tab to be closed", async () => {
    const t = setup((action, _i, n) => { if (action === "browser.navigate.v1") return undefined; if (n < 2) throw Object.assign(new Error("Browser did not answer within 30 s."), { code: "timeout" }); return { watch: { verdict: "same", present: false } }; });
    expect((await t.fire()).status).toBe("ok");
    expect(t.invoked.filter((i) => i.input.watch?.end)).toHaveLength(1);
  });

  it("a paused watch is not checked on its schedule, and one stopped meanwhile leaves nothing behind", async () => {
    const off = setup(said({ verdict: "same" }), routine({ enabled: false }));
    await off.fire();
    expect(off.invoked).toEqual([]);
    const gone: ReturnType<typeof setup> = setup((action) => { if (action === "browser.navigate.v1") { gone.store.delete("routine:rt_1"); return undefined; } return { watch: { problem: "empty" } }; });
    await gone.fire(true);
    expect(gone.store.has("watch-state:rt_1")).toBe(false);
    expect(gone.store.has("routine:rt_1")).toBe(false);
    expect(gone.invoked.some((i) => i.input.watch?.forget)).toBe(true);
  });

  it("deleting the routine lets the Browser go of the page", async () => {
    const t = setup(said({ verdict: "same" }));
    await t.fire();
    await worker["recipes.routine.delete.v1"]({ id: "rt_1" }, t.ctx);
    expect(t.invoked.at(-1)).toEqual({ action: "browser.page.compare.v1", input: { watchId: "w-rt_1", watch: { forget: true } } });
    expect(t.store.has("watch-state:rt_1")).toBe(false);
  });

  it("spaces checks that come due together", async () => {
    pace.apart = 15_000;
    vi.useFakeTimers();
    try {
      const t = setup(said({ verdict: "same", present: false }));
      t.store.set("routine:rt_2", routine({ id: "rt_2" }));
      const both = Promise.all([t.fire(), worker["recipes.routine.fire.v1"]({ routineId: "rt_2" }, t.ctx)]);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(t.invoked.filter((i) => i.action === "browser.navigate.v1")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(15_000);
      await both;
      expect(t.invoked.filter((i) => i.action === "browser.navigate.v1")).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });
});

describe("the built-in recipe", () => {
  const recipe = BUILTIN.find((r) => r.id === "watch-page");
  if (!recipe) throw new Error("Missing");
  it("asks for the page only, and names what is kept by itself", () => {
    expect(recipe.inputs.map((i) => i.name)).toEqual(["url"]);
    const one = resolveInputs(recipe, { url: "https://a.example/" }), two = resolveInputs(recipe, { url: "https://b.example/" });
    expect(one.watchId).toMatch(/^page-[a-z0-9]+$/);
    expect(two.watchId).not.toBe(one.watchId);
    expect(resolveInputs(validateRecipe({ ...recipe, id: "mine", builtin: undefined }), { url: "https://a.example/" })).toEqual(one);
  });
  it("goes on with the ID an older routine was saved with", () => {
    expect(resolveInputs(recipe, { url: "https://a.example/", watchId: "news" }).watchId).toBe("news");
    expect(resolveInputs(recipe, { url: "https://a.example/", watchId: "../bad" }).watchId).toMatch(/^page-/);
  });
});

it("reads what it is handed and what it stored with care", () => {
  expect(pageFrom({ url: "https://a.example/x", title: " A  page " })).toEqual({ url: "https://a.example/x", title: "A page" });
  for (const bad of [undefined, "x", {}, { url: "javascript:alert(1)" }, { url: "mini://newtab" }, { url: 3 }]) expect(pageFrom(bad)).toBeUndefined();
  expect(watchOf(routine({ watch: { title: "x", look: "appears" } }))).toBeUndefined();
  expect(watchOf(routine({ recipeId: "daily-standup" }))).toBeUndefined();
  expect(watchOf(routine())).toEqual(watch);
});

it("offers an hour at the least, and says the rest in words", () => {
  expect([scheduleFor("hour", "09:00"), scheduleFor("hours", ""), scheduleFor("day", "08:15", "Europe/Oslo")]).toEqual([{ kind: "hours", every: 1 }, { kind: "hours", every: 4 }, { kind: "daily", at: "08:15", timeZone: "Europe/Oslo" }]);
  expect([oftenOf({ kind: "hours", every: 4 }), oftenOf({ kind: "minutes", every: 5 }), oftenOf({ kind: "hours", every: 3 })]).toEqual(["hours", undefined, undefined]);
  expect(lookLine(watch, "first", { present: true })).toContain("already on the page");
  expect(tellFailure({ fails: 1 }, { kind: "daily", at: "09:00" })).toBe(true);
  expect(missedBy("not_found", "This view does not handle \"browser.navigate.v1\".").kind).toBe("again");
  expect(missedBy("request_denied", "The person pressed Stop on the agent's tab.").kind).toBe("left_out");
});
