// @vitest-environment happy-dom
// AK18 in the shell: a proactive activity is drawn through the shared redaction function (locked or Presenting: "Details hidden", buttons
// off, secret ones not drawn), its buttons run the app's action as the person only when the card is interactive, it goes away at its
// expiry, and Do Not Disturb and per-app mute are the person's settings that the host enforces.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyActivities } from "@mini/sdk/activities";

const saved: Record<string, unknown>[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: async () => ({}), saveCoreSettings: async (s: Record<string, unknown>) => { saved.push(s); return {}; }, proactive: async () => ({}) } };
});

const { activityState, buildPresented, receiveActivity, routeAct, sweepNow } = await import("./islandActivities");
const P = await import("./proactive");
const M = await import("./proactiveModel");

const calm = { locked: false, presenting: false, widgetsWhenLocked: "redact" as const, policy: {} };
const proactive = (privacy = "private", extra: Record<string, unknown> = {}) => ({
  v: 1, appId: "dev.mini.recipes", op: "start", id: "p.routine-failed.abcd1234",
  activity: {
    id: "p.routine-failed.abcd1234", kind: "generic", title: "Nightly backup did not finish", subtitle: "exit 2", priority: "high", tint: "warn",
    compact: { text: "Routine failed", icon: "warn" }, expanded: { body: "It stopped at 02:00.", rows: [{ label: "Exit", value: "2" }] },
    actions: [{ id: "retry", label: "Run again", action: "recipes.run.v1", input: { routine: "backup" } }, { id: "talk", label: "Details" }],
    expiresAt: 5000, staleAt: 3000, proactive: { activity: "routine-failed", trigger: "t1", privacy }, ...extra,
  },
});
const env = () => {
  const calls: { invoke: unknown[][]; command: unknown[][] } = { invoke: [], command: [] };
  return { calls, env: { command: vi.fn(async (...a: unknown[]) => { calls.command.push(a); }), invoke: vi.fn(async (...a: unknown[]) => { calls.invoke.push(a); }), openRequest: vi.fn(), openRequests: vi.fn(), openApp: vi.fn(), dropLegacy: vi.fn(), toast: vi.fn() } as never };
};
const KEY = "dev.mini.recipes/p.routine-failed.abcd1234";
beforeEach(() => { activityState.value = emptyActivities(); saved.length = 0; });

describe("a proactive activity is drawn for whoever is looking", () => {
  it("shows the whole card when nobody else can see, and strips the action a button runs", () => {
    receiveActivity(proactive(), 1000);
    const [a] = buildPresented(activityState.value, [], (id) => id, 1000, calm);
    expect(a).toMatchObject({ title: "Nightly backup did not finish", subtitle: "exit 2" });
    expect(a!.actions).toEqual([{ id: "retry", label: "Run again" }, { id: "talk", label: "Details" }]);
    expect(JSON.stringify(a)).not.toContain("recipes.run.v1");
  });
  it("while locked, or Presenting, a private alert says only that there is one, and its buttons are off", () => {
    receiveActivity(proactive(), 1000);
    for (const ctx of [{ ...calm, locked: true }, { ...calm, presenting: true }]) {
      const [a] = buildPresented(activityState.value, [], (id) => id, 1000, ctx);
      expect(a).toMatchObject({ title: "Details hidden" });
      expect(a!.subtitle).toBeUndefined();
      expect(a!.expanded).toBeUndefined();
      expect(a!.compact?.text).toBe("Routine failed"); // the band's short text is a glance and stays
      expect(a!.actions!.every((x) => x.disabled === true)).toBe(true);
    }
  });
  it("a public alert keeps its words and buttons while Presenting, but not while locked", () => {
    receiveActivity(proactive("public"), 1000);
    const [p] = buildPresented(activityState.value, [], (id) => id, 1000, { ...calm, presenting: true });
    expect(p!.title).toBe("Nightly backup did not finish");
    expect(p!.actions!.some((x) => x.disabled)).toBe(false);
    const [l] = buildPresented(activityState.value, [], (id) => id, 1000, { ...calm, locked: true });
    expect(l!.title).toBe("Nightly backup did not finish");
    expect(l!.actions!.every((x) => x.disabled === true)).toBe(true);
  });
  it("a secret alert is a glance while Presenting and is not drawn when the lock screen is set to show nothing; an app's own activities are never touched", () => {
    receiveActivity(proactive("secret"), 1000);
    receiveActivity({ v: 1, appId: "a.own", op: "start", id: "t", activity: { id: "t", kind: "timer", title: "Tea", priority: "normal", actions: [{ id: "x", label: "Stop" }] } }, 1000);
    const pres = buildPresented(activityState.value, [], (id) => id, 1000, { ...calm, presenting: true });
    expect(pres.find((a) => a.id !== "t")).toMatchObject({ title: "Details hidden" });
    const hidden = buildPresented(activityState.value, [], (id) => id, 1000, { ...calm, locked: true, widgetsWhenLocked: "hide" });
    expect(hidden.map((a) => a.id)).toEqual(["t"]);
    expect(hidden[0]!.actions).toEqual([{ id: "x", label: "Stop" }]);
  });
});

describe("what a press does", () => {
  it("runs the app's action as the person, with the manifest's input, when the card is interactive", () => {
    receiveActivity(proactive(), 1000);
    const { env: e, calls } = env();
    expect(routeAct(e, "action", KEY, "retry", activityState.value, [], calm)).toBe("ok");
    expect(calls.invoke).toEqual([["dev.mini.recipes", "recipes.run.v1", { routine: "backup" }]]);
    expect(calls.command).toEqual([]);
  });
  it("a button without an action of its own goes to the app as activity.action", () => {
    receiveActivity(proactive(), 1000);
    const { env: e, calls } = env();
    expect(routeAct(e, "action", KEY, "talk", activityState.value, [], calm)).toBe("ok");
    expect(calls.command).toEqual([["dev.mini.recipes", "activity.action", { id: "p.routine-failed.abcd1234", action: "talk" }, { open: true, sayIfUnheard: true }]]);
  });
  it("does nothing while locked or Presenting: the buttons of a redacted card are inactive", () => {
    receiveActivity(proactive(), 1000);
    const { env: e, calls } = env();
    for (const ctx of [{ ...calm, locked: true }, { ...calm, presenting: true }]) {
      expect(routeAct(e, "action", KEY, "retry", activityState.value, [], ctx)).toBe("ignored");
      expect(routeAct(e, "action", KEY, "talk", activityState.value, [], ctx)).toBe("ignored");
    }
    expect(calls.invoke).toEqual([]);
    expect(calls.command).toEqual([]);
  });
  it("an action the activity does not have is ignored", () => {
    receiveActivity(proactive(), 1000);
    const { env: e, calls } = env();
    expect(routeAct(e, "action", KEY, "nope", activityState.value, [], calm)).toBe("ignored");
    expect(calls.invoke).toEqual([]);
  });
});

describe("expiry", () => {
  it("is removed once its time is up even if the host's end never arrived", () => {
    receiveActivity(proactive(), 1000);
    expect(sweepNow(4999)).toBe(false);
    expect(Object.keys(activityState.value.items)).toEqual([KEY]);
    expect(sweepNow(5000)).toBe(true);
    expect(activityState.value.items).toEqual({});
  });
});

describe("Do Not Disturb and mute are the person's settings", () => {
  it("Do Not Disturb writes the two settings Mini's notifications read, and a timed one ends by itself", async () => {
    await P.setDnd(true);
    expect(saved.at(-1)).toEqual({ "dnd.enabled": true, "dnd.until": null });
    expect(P.dnd.value).toBe(true);
    await P.setDnd(false);
    expect(saved.at(-1)).toEqual({ "dnd.enabled": false, "dnd.until": null });
    expect(P.dnd.value).toBe(false);
    const t0 = Date.now();
    await P.setDnd(true, 3_600_000);
    const until = saved.at(-1)!["dnd.until"] as number;
    expect(until).toBeGreaterThanOrEqual(t0 + 3_600_000);
    expect(saved.at(-1)!["dnd.enabled"]).toBe(false);
    expect(P.dnd.value).toBe(true);
    expect(M.dndOn({ "dnd.enabled": false, "dnd.until": until }, until + 1)).toBe(false);
  });
  it("muting an app saves only what differs from the defaults", async () => {
    P.applyProactiveSettings({});
    await P.setAppAlerts("dev.mini.terminal", { muted: true });
    expect(saved.at(-1)).toEqual({ "topbar.alerts": { "dev.mini.terminal": { muted: true } } });
    await P.setTrigger("dev.mini.terminal", "session-ended/ended", false);
    expect(saved.at(-1)).toEqual({ "topbar.alerts": { "dev.mini.terminal": { muted: true, off: ["session-ended/ended"] } } });
    await P.setAppAlerts("dev.mini.terminal", { muted: false });
    await P.setTrigger("dev.mini.terminal", "session-ended/ended", true);
    expect(saved.at(-1)).toEqual({ "topbar.alerts": {} });
  });
  it("an unsaved change is put back when the host refuses it", async () => {
    const { api } = await import("../api/client");
    const was = api.saveCoreSettings;
    (api as { saveCoreSettings: unknown }).saveCoreSettings = async () => { throw new Error("no"); };
    P.applyProactiveSettings({});
    await P.setDnd(true);
    expect(P.dnd.value).toBe(false);
    (api as { saveCoreSettings: unknown }).saveCoreSettings = was;
  });
});

describe("the settings model", () => {
  it("reads the overview defensively", () => {
    expect(M.overviewOf(null)).toEqual({ dnd: false, policyAllowed: true, apps: [] });
    const o = M.overviewOf({ dnd: true, policy: { allowed: false }, apps: [{ appId: "a", name: "A", consent: true, muted: false, urgent: { allowed: false }, dropped: { dnd: 2, muted: 1 }, activities: [{ id: "x", title: "X", triggers: [{ id: "t", key: "x/t", on: "app:done", minIntervalSec: 120, off: true }] }] }] });
    expect(o).toMatchObject({ dnd: true, policyAllowed: false });
    expect(o.apps[0]!.activities[0]!.triggers[0]).toMatchObject({ key: "x/t", off: true });
    expect(M.droppedLine(o.apps[0]!.dropped)).toBe("2 held by Do Not Disturb, 1 muted");
  });
  it("says in words when a trigger fires", () => {
    expect(M.describeTrigger({ on: "app:session.ended", minIntervalSec: 300 })).toBe("when the app reports session.ended, at most once every 5 min");
    expect(M.describeTrigger({ on: "schedule:*", when: "status=error", minIntervalSec: 30 })).toBe("when any of its routines runs and status is error, at most once every 30 s");
    expect(M.describeTrigger({ on: "host:network.online", minIntervalSec: 7200 })).toBe("when network.online happens, at most once every 2 h");
  });
});

describe("Do Not Disturb with a length (NTF-08)", () => {
  const at = (h: number, m = 0, d = 10) => new Date(2026, 11, d, h, m, 0, 0).getTime();
  it("offers an hour, this evening while the day lasts, tomorrow morning and until turned off", () => {
    const now = at(14, 15);
    const c = M.dndChoices(now);
    expect(c.map((x) => x.id)).toEqual(["1h", "evening", "tomorrow", "on"]);
    expect(c.map((x) => x.label)).toEqual(["For 1 hour", "Until this evening", "Until tomorrow", "Until I turn it off"]);
    expect(c.map((x) => x.until)).toEqual([now + 3_600_000, at(18), at(8, 0, 11), undefined]);
  });
  it("drops 'this evening' once it is less than half an hour away, or past", () => {
    expect(M.eveningEnd(at(17, 29))).toBe(at(18));
    expect(M.eveningEnd(at(17, 31))).toBeUndefined();
    expect(M.dndChoices(at(21)).map((x) => x.id)).toEqual(["1h", "tomorrow", "on"]);
    // Tomorrow is the next day's morning even just after midnight.
    expect(M.tomorrowEnd(at(0, 30))).toBe(at(8, 0, 11));
  });
  it("says until when in words", () => {
    const now = at(14);
    const six = new Date(at(18)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const eight = new Date(at(8, 0, 11)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    expect(M.dndEndText(at(18), now)).toBe(`until ${six}`);
    expect(M.dndEndText(at(8, 0, 11), now)).toBe(`until tomorrow, ${eight}`);
    expect(M.dndEndText(at(8, 0, 12), now)).toMatch(new RegExp(`^until \\S+ ${eight.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
    expect(M.dndEndText(undefined, now)).toBe("until you turn it off");
  });
  it("writes only Mini's own two settings, timed or not", async () => {
    expect(M.dndPatchUntil(at(18))).toEqual({ "dnd.enabled": false, "dnd.until": at(18) });
    expect(M.dndPatchUntil()).toEqual({ "dnd.enabled": true, "dnd.until": null });
    P.applyProactiveSettings({});
    const until = Date.now() + 7_200_000;
    await P.setDndUntil(until);
    expect(saved.at(-1)).toEqual({ "dnd.enabled": false, "dnd.until": until });
    expect(P.dnd.value).toBe(true);
    expect(P.dndEnds.value).toBe(until);
    await P.setDnd(false);
    expect(P.dnd.value).toBe(false);
  });
});
