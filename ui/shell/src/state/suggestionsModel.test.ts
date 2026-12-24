import { describe, expect, it } from "vitest";
import {
  appCandidate, appToBuild, buildSentence, cardOf, emptyState, expire, markAdded, neverForApp, neverThis, neverUsage, notNow, offer, parseState, relevanceCandidates, shelf, usageCandidates,
  type AppInfo, type Candidate, type Gate, type SuggestionState,
} from "./suggestionsModel";

const T0 = Date.UTC(2026, 10, 9, 8, 0, 0);
const H = 3_600_000;
const open: Gate = { locked: false, presenting: false, proactive: true, usageOn: true };
const app = (id: string, over: Partial<AppInfo> = {}): AppInfo => ({
  id, name: id.split(".").pop()!.replace(/^./, (c) => c.toUpperCase()), enabled: true,
  widgets: [{ id: "recent", title: "Recent", action: `${id}.recent` }, { id: "pinned", title: "Pinned" }, { id: "stats", title: "Stats" }, { id: "extra", title: "Extra" }],
  actions: [{ id: "notes.search.v1", title: "Search notes", sideEffect: "none" }, { id: "notes.delete.v1", title: "Delete note", sideEffect: "destructive" }], relevance: [], ...over,
});
const fromApp = (a: string, w: string): Candidate => ({ id: `app:${a}/${w}`, source: "app", kind: "add", app: a, widget: w, reason: `Try ${w}` });
const fromUsage = (a: string): Candidate => ({ id: `usage:add:${a}/recent`, source: "usage", kind: "add", app: a, widget: "recent", reason: `You open ${a} often` });
const ok = (r: ReturnType<typeof offer>) => r.outcome.accepted;
const why = (r: ReturnType<typeof offer>) => (r.outcome.accepted ? "" : r.outcome.reason);

describe("limits shared by both sources", () => {
  it("drops the 4th suggestion from one app in a day (3 a day, 1 an hour)", () => {
    let st: SuggestionState = emptyState();
    const got: string[] = [];
    // The person acts on each one (it leaves the shelf), the app suggests the next an hour later.
    for (const [i, w] of ["recent", "pinned", "stats", "extra"].entries()) {
      const r = offer(st, fromApp("dev.mini.notes", w), T0 + i * H, open);
      got.push(ok(r) ? "shown" : why(r));
      st = ok(r) ? notNow(r.state, `app:dev.mini.notes/${w}`, T0 + i * H) : r.state;
    }
    expect(got).toEqual(["shown", "shown", "shown", "app_day"]);
  });
  it("drops a second suggestion from the same app within the hour", () => {
    const a = offer(emptyState(), fromApp("dev.mini.notes", "recent"), T0, open);
    const b = offer(notNow(a.state, "app:dev.mini.notes/recent", T0), fromApp("dev.mini.notes", "pinned"), T0 + 10 * 60_000, open);
    expect(why(b)).toBe("app_hour");
  });
  it("shows one suggestion per app at a time", () => {
    const a = offer(emptyState(), fromApp("dev.mini.notes", "recent"), T0, open);
    expect(why(offer(a.state, fromApp("dev.mini.notes", "pinned"), T0 + 2 * H, open))).toBe("one_visible");
    expect(ok(offer(a.state, fromApp("dev.mini.sysmon", "load"), T0 + 2 * H, open))).toBe(true);
  });
  it("counts usage suggestions against the same 6 a day", () => {
    let st: SuggestionState = emptyState();
    const apps = ["a", "b", "c", "d"].map((x) => `dev.test.${x}`);
    const got: string[] = [];
    // Three from apps, three from Mini's own usage, then a seventh of either kind.
    for (const [i, id] of [apps[0], apps[1], apps[2]].entries()) { const r = offer(st, fromApp(id!, "recent"), T0 + i * 60_000, open); got.push(why(r) || "shown"); st = r.state; }
    for (const [i, id] of ["dev.test.e", "dev.test.f", "dev.test.g"].entries()) { const r = offer(st, fromUsage(id), T0 + (10 + i) * 60_000, open); got.push(why(r) || "shown"); st = r.state; }
    expect(got).toEqual(Array(6).fill("shown"));
    expect(why(offer(st, fromUsage("dev.test.h"), T0 + 30 * 60_000, open))).toBe("day");
    expect(why(offer(st, fromApp(apps[3]!, "recent"), T0 + 30 * 60_000, open))).toBe("day");
    // A day later the window has moved on.
    expect(ok(offer(st, fromApp(apps[3]!, "recent"), T0 + 25 * H, open))).toBe(true);
  });
  it("drops a suggestion dismissed twice, and hides one for 7 days after 'Not now'", () => {
    const c = fromApp("dev.mini.notes", "recent");
    const a = offer(emptyState(), c, T0, open);
    const n1 = notNow(a.state, c.id, T0);
    expect(why(offer(n1, c, T0 + 2 * H, open))).toBe("snoozed");
    const b = offer(n1, c, T0 + 8 * 24 * H, open);
    expect(ok(b)).toBe(true);
    const n2 = notNow(b.state, c.id, T0 + 8 * 24 * H);
    expect(why(offer(n2, c, T0 + 20 * 24 * H, open))).toBe("dismissed");
  });
  it("never suggests what was added, and 'don't suggest' for an app stops that app", () => {
    const c = fromApp("dev.mini.notes", "recent");
    const a = offer(emptyState(), c, T0, open);
    const added = markAdded(a.state, c.id);
    expect(added.visible).toEqual([]);
    expect(why(offer(added, c, T0 + 30 * H, open))).toBe("added");
    const never = neverForApp(offer(emptyState(), c, T0, open).state, "dev.mini.notes");
    expect(never.visible).toEqual([]);
    expect(why(offer(never, fromApp("dev.mini.notes", "pinned"), T0 + 30 * H, open))).toBe("never");
  });
  it("'Don't suggest' › 'This one' (LIB-21) drops that one suggestion for good and leaves the app's others", () => {
    const c = fromApp("dev.mini.notes", "recent");
    const st = neverThis(offer(emptyState(), c, T0, open).state, c.id);
    expect(st.visible).toEqual([]);
    expect(st.ledger.refused).toEqual([c.id]);
    expect(neverThis(st, c.id).ledger.refused).toEqual([c.id]); // twice is still once
    expect(why(offer(st, c, T0 + 30 * 24 * H, open))).toBe("refused");
    expect(ok(offer(st, fromApp("dev.mini.notes", "pinned"), T0 + 30 * H, open))).toBe(true);
    expect(st.ledger.neverApps).toEqual([]);
    expect(parseState(JSON.parse(JSON.stringify(st))).ledger.refused).toEqual([c.id]);
    expect(parseState({ ledger: { refused: [1, "x"] } }).ledger.refused).toEqual(["x"]);
    expect("refused" in parseState({ ledger: {} }).ledger).toBe(false); // an older ledger reads as before
  });
  it("expires at until", () => {
    const a = offer(emptyState(), { ...fromApp("dev.mini.notes", "recent"), until: T0 + H }, T0, open);
    expect(shelf(a.state, T0 + 30 * 60_000, open)).toHaveLength(1);
    expect(shelf(a.state, T0 + 2 * H, open)).toHaveLength(0);
    expect(expire(a.state, T0 + 2 * H).visible).toHaveLength(0);
    expect(why(offer(emptyState(), { ...fromApp("dev.mini.notes", "recent"), until: T0 - 1 }, T0, open))).toBe("expired");
  });
  it("refreshes a visible suggestion without counting it again", () => {
    const a = offer(emptyState(), fromApp("dev.mini.notes", "recent"), T0, open);
    const b = offer(a.state, { ...fromApp("dev.mini.notes", "recent"), reason: "New words" }, T0 + 5 * 60_000, open);
    expect(b.outcome).toEqual({ accepted: true, refreshed: true });
    expect(b.state.ledger.shown).toHaveLength(1);
    expect(b.state.visible[0]!.reason).toBe("New words");
  });
});

describe("none while locked or Presenting, none against policy", () => {
  const c = fromApp("dev.mini.notes", "recent");
  it("drops new suggestions while locked or Presenting, and hides the waiting ones", () => {
    const a = offer(emptyState(), c, T0, open);
    for (const [gate, reason] of [[{ ...open, locked: true }, "locked"], [{ ...open, presenting: true }, "presenting"], [{ ...open, focus: true }, "focus"]] as const) {
      expect(why(offer(emptyState(), fromApp("dev.mini.sysmon", "load"), T0, gate))).toBe(reason);
      expect(shelf(a.state, T0, gate)).toEqual([]);
    }
    expect(shelf(a.state, T0, open)).toHaveLength(1); // and they come back
  });
  it("shows nothing when the organization says dashboard.proactive: off", () => {
    const gate = { ...open, proactive: false };
    expect(why(offer(emptyState(), c, T0, gate))).toBe("policy");
    expect(shelf(offer(emptyState(), c, T0, open).state, T0, gate)).toEqual([]);
  });
  it("a dropped suggestion is not counted", () => {
    const r = offer(emptyState(), c, T0, { ...open, presenting: true });
    expect(r.state.ledger.shown).toEqual([]);
  });
});

describe("usage suggestions", () => {
  const apps = new Map([["dev.mini.notes", app("dev.mini.notes")], ["dev.mini.terminal", app("dev.mini.terminal", { widgets: [], actions: [] })]]);
  const none = new Set<string>();
  it("suggests the widget of an app opened often, naming only the app", () => {
    const c = usageCandidates([{ app: "dev.mini.notes", opens: 9, actions: [] }], apps, none);
    expect(c).toEqual([{ id: "usage:add:dev.mini.notes/recent", source: "usage", kind: "add", app: "dev.mini.notes", widget: "recent", reason: "You open Notes often" }]);
  });
  it("does not offer the Dashboard its own widget, however often it is opened", () => {
    expect(usageCandidates([{ app: "dev.mini.dashboard", opens: 40, actions: [] }], new Map([["dev.mini.dashboard", app("dev.mini.dashboard")]]), none)).toEqual([]);
  });
  it("offers the next widget when the first is already placed, and 'build' for an app without any", () => {
    expect(usageCandidates([{ app: "dev.mini.notes", opens: 9, actions: [] }], apps, new Set(["dev.mini.notes/recent"]))[0]!.widget).toBe("pinned");
    expect(usageCandidates([{ app: "dev.mini.terminal", opens: 12, actions: [] }], apps, none)[0]).toMatchObject({ kind: "build", app: "dev.mini.terminal", id: "usage:build:dev.mini.terminal" });
  });
  it("an action pressed often suggests building a widget for it, only for an action that changes nothing", () => {
    const c = usageCandidates([{ app: "dev.mini.notes", opens: 2, actions: [{ action: "notes.delete.v1", count: 20 }, { action: "notes.search.v1", count: 6 }] }], apps, none);
    expect(c).toEqual([{ id: "usage:build:dev.mini.notes/notes.search.v1", source: "usage", kind: "build", app: "dev.mini.notes", action: "notes.search.v1", reason: 'You use "Search notes" often' }]);
  });
  it("suggests nothing below the thresholds or for a switched-off app", () => {
    expect(usageCandidates([{ app: "dev.mini.notes", opens: 7, actions: [{ action: "notes.search.v1", count: 4 }] }], apps, none)).toEqual([]);
    const off = new Map([["dev.mini.notes", app("dev.mini.notes", { enabled: false })]]);
    expect(usageCandidates([{ app: "dev.mini.notes", opens: 50, actions: [] }], off, none)).toEqual([]);
  });
  it("is dropped when the person switched usage suggestions off, and 'never from usage' clears the shelf", () => {
    const c = usageCandidates([{ app: "dev.mini.notes", opens: 9, actions: [] }], apps, none)[0]!;
    expect(why(offer(emptyState(), c, T0, { ...open, usageOn: false }))).toBe("usage_off");
    const a = offer(emptyState(), c, T0, open);
    expect(neverUsage(a.state).visible).toEqual([]);
    expect(shelf(a.state, T0, { ...open, usageOn: false })).toEqual([]);
    expect(why(offer(neverUsage(emptyState()), c, T0, open))).toBe("never");
  });
  it("carries no content: every word of a candidate is an app name or an action title", () => {
    for (const c of usageCandidates([{ app: "dev.mini.notes", opens: 30, actions: [{ action: "notes.search.v1", count: 30 }] }], apps, none)) {
      expect(c.reason).toMatch(/^You (open Notes|use "Search notes") often$/);
    }
  });
});

describe("app suggestions", () => {
  const notes = app("dev.mini.notes");
  it("accepts a widget of the app at glance level and nothing else", () => {
    expect(appCandidate(notes, { widget: "recent", reason: "x", level: "glance" })).toMatchObject({ id: "app:dev.mini.notes/recent", source: "app", kind: "add" });
    expect(appCandidate(notes, { widget: "recent", reason: "x" })).not.toBeNull();
    expect(appCandidate(notes, { widget: "recent", reason: "x", level: "full" })).toBeNull();
    expect(appCandidate(notes, { widget: "nope", reason: "x" })).toBeNull();
    expect(appCandidate(app("a", { enabled: false }), { widget: "recent", reason: "x" })).toBeNull();
    expect(appCandidate(undefined, { widget: "recent", reason: "x" })).toBeNull();
  });
  it("cuts the reason to 80 characters and strips control characters", () => {
    const r = offer(emptyState(), { ...fromApp("dev.mini.notes", "recent"), reason: "A\u0000B " + "x".repeat(200) }, T0, open);
    expect(Array.from(r.state.visible[0]!.reason).length).toBeLessThanOrEqual(80);
    expect(r.state.visible[0]!.reason.startsWith("AB x")).toBe(true);
  });
  it("relevance rules: a condition needs data and holds or not; none always holds", () => {
    const sys = app("dev.mini.sysmon", { widgets: [{ id: "load", title: "Load" }], relevance: [{ widget: "load", relevance: { reason: "CPU is high", when: { path: "$.value", op: ">", value: 90 } } }] });
    const data = (v: number) => new Map([["dev.mini.sysmon/load", { kind: "metric", value: v }]]);
    expect(relevanceCandidates([sys], new Map(), none(), T0)).toEqual([]);
    expect(relevanceCandidates([sys], data(40), none(), T0)).toEqual([]);
    expect(relevanceCandidates([sys], data(95), none(), T0)).toMatchObject([{ id: "app:dev.mini.sysmon/load", reason: "CPU is high", source: "app" }]);
    expect(relevanceCandidates([sys], data(95), new Set(["dev.mini.sysmon/load"]), T0)).toEqual([]);
    const always = app("dev.mini.sysmon", { widgets: [{ id: "load", title: "Load" }], relevance: [{ widget: "load", relevance: { reason: "Watch your load" } }] });
    expect(relevanceCandidates([always], new Map(), none(), T0)).toHaveLength(1);
  });
});

function none(): Set<string> { return new Set(); }

describe("cards and storage", () => {
  it("a card holds names and a reason, never data", () => {
    const apps = new Map([["dev.mini.notes", app("dev.mini.notes")]]);
    const s = offer(emptyState(), fromApp("dev.mini.notes", "recent"), T0, open).state.visible[0]!;
    expect(cardOf(s, apps)).toEqual({ id: s.id, source: "app", kind: "add", app: "dev.mini.notes", appName: "Notes", widget: "recent", widgetTitle: "Recent", action: undefined, actionTitle: undefined, reason: "Try recent", createdAt: T0 });
    expect(cardOf({ ...s, widget: "gone" }, apps)).toBeNull();
    expect(cardOf({ ...s, app: "dev.gone" }, apps)).toBeNull();
  });
  it("round-trips through the settings and reads garbage as empty", () => {
    const st = notNow(offer(offer(emptyState(), fromApp("dev.mini.notes", "recent"), T0, open).state, fromUsage("dev.mini.sysmon"), T0 + H, open).state, "app:dev.mini.notes/recent", T0 + H);
    expect(parseState(JSON.parse(JSON.stringify(st)))).toEqual(st);
    for (const bad of [null, 3, "x", [], { ledger: 3, visible: "x" }, { visible: [{ id: 1 }] }]) expect(parseState(bad)).toEqual(emptyState());
  });
  it("the ledger leaves the page's own words out: ids, apps and times only", () => {
    const st = offer(emptyState(), fromApp("dev.mini.notes", "recent"), T0, open).state;
    expect(Object.keys(st.ledger.shown[0]!).sort()).toEqual(["app", "at", "id", "source"]);
  });
});

describe("apps to build", () => {
  const BUILDER = "dev.mini.builder";
  const act = (id: string, title: string, sideEffect = "none") => ({ id, title, sideEffect });
  const apps = new Map<string, AppInfo>([
    [BUILDER, app(BUILDER, { name: "Builder", widgets: [], actions: [act("builder.draft.new.v1", "New draft")] })],
    ["dev.mini.notes", app("dev.mini.notes", { widgets: [{ id: "recent", title: "Recent", action: "notes.recent.v1" }], actions: [act("notes.search.v1", "Search notes"), act("notes.new.v1", "New note", "local"), act("notes.recent.v1", "Recent notes")] })],
    ["dev.mini.schedule", app("dev.mini.schedule", { widgets: [], actions: [act("schedule.add.v1", "New event", "local")] })],
    ["dev.mini.timer", app("dev.mini.timer", { widgets: [], actions: [act("timer.start.v1", "Start timer", "local")] })],
  ]);
  const use = (a: string, ...actions: [string, number][]) => ({ app: a, opens: 1, actions: actions.map(([action, count]) => ({ action, count })) });
  const three = [use("dev.mini.notes", ["notes.search.v1", 9]), use("dev.mini.schedule", ["schedule.add.v1", 6]), use("dev.mini.timer", ["timer.start.v1", 5])];
  const steps = [{ app: "dev.mini.notes", action: "notes.search.v1" }, { app: "dev.mini.schedule", action: "schedule.add.v1" }, { app: "dev.mini.timer", action: "timer.start.v1" }];

  const build = (usage = three, among = apps) => {
    const c = appToBuild(usage, among, BUILDER);
    if (!c) throw new Error("no app to build");
    return c;
  };

  it("suggests one app for three actions of different apps pressed often, held under the Builder", () => {
    const c = build(three);
    expect(c).toMatchObject({ source: "usage", kind: "build", app: BUILDER, steps, reason: "You use these 3 actions often" });
    expect(c.id).toMatch(/^usage:app:[0-9a-z]+$/);
  });
  it("gives the same suggestion whichever of the actions was pressed most, and another for another set", () => {
    const a = build(three);
    const b = build([use("dev.mini.timer", ["timer.start.v1", 40]), use("dev.mini.schedule", ["schedule.add.v1", 7]), use("dev.mini.notes", ["notes.search.v1", 5])]);
    expect(b).toEqual(a);
    const other = build([use("dev.mini.notes", ["notes.search.v1", 9], ["notes.new.v1", 8]), use("dev.mini.schedule", ["schedule.add.v1", 6])]);
    expect(other.id).not.toBe(a.id);
  });
  it("suggests nothing for fewer than three such actions, or below five presses each", () => {
    expect(appToBuild(three.slice(0, 2), apps, BUILDER)).toBeNull();
    expect(appToBuild([...three.slice(0, 2), use("dev.mini.timer", ["timer.start.v1", 4])], apps, BUILDER)).toBeNull();
    expect(appToBuild([], apps, BUILDER)).toBeNull();
  });
  it("suggests nothing when one app already holds them all, and swaps the last for another app's when one does not", () => {
    const one = app("dev.mini.notes", { widgets: [], actions: [act("a.v1", "A"), act("b.v1", "B"), act("c.v1", "C")] });
    const all = new Map(apps).set("dev.mini.notes", one);
    expect(appToBuild([use("dev.mini.notes", ["a.v1", 9], ["b.v1", 8], ["c.v1", 7])], all, BUILDER)).toBeNull();
    const c = build([use("dev.mini.notes", ["a.v1", 9], ["b.v1", 8], ["c.v1", 7]), use("dev.mini.timer", ["timer.start.v1", 5])], all);
    expect(c.steps).toEqual([{ app: "dev.mini.notes", action: "a.v1" }, { app: "dev.mini.notes", action: "b.v1" }, { app: "dev.mini.timer", action: "timer.start.v1" }]);
  });
  it("leaves out an action a widget already shows, an unknown action, a switched-off app and the Builder's own", () => {
    const usage = [
      use("dev.mini.notes", ["notes.recent.v1", 50], ["notes.gone.v1", 50], ["notes.search.v1", 9]),
      use("dev.mini.schedule", ["schedule.add.v1", 6]),
      use(BUILDER, ["builder.draft.new.v1", 50]),
      use("dev.gone", ["gone.v1", 50]),
    ];
    expect(appToBuild(usage, apps, BUILDER)).toBeNull();
    expect(build([...usage, ...three.slice(2)]).steps).toEqual(steps);
    const off = new Map(apps).set("dev.mini.timer", app("dev.mini.timer", { enabled: false, widgets: [], actions: [act("timer.start.v1", "Start timer")] }));
    expect(appToBuild([...usage, ...three.slice(2)], off, BUILDER)).toBeNull();
  });
  it("suggests nothing without the Builder installed and switched on", () => {
    const without = new Map(apps); without.delete(BUILDER);
    expect(appToBuild(three, without, BUILDER)).toBeNull();
    expect(appToBuild(three, new Map(apps).set(BUILDER, app(BUILDER, { enabled: false })), BUILDER)).toBeNull();
  });

  it("counts against the day's six like any other suggestion", () => {
    let st: SuggestionState = emptyState();
    for (let i = 0; i < 6; i++) st = offer(st, fromUsage(`dev.mini.a${i}`), T0 + i * 60_000, open).state;
    expect(why(offer(st, build(three), T0 + H, open))).toBe("day");
    expect(ok(offer(st, build(three), T0 + 25 * H, open))).toBe(true);
  });
  it("shows one app to build at a time, and is refreshed, not counted again, when offered again", () => {
    const a = offer(emptyState(), build(three), T0, open);
    const again = offer(a.state, build(three), T0 + H, open);
    expect(again.outcome).toEqual({ accepted: true, refreshed: true });
    expect(again.state.ledger.shown).toHaveLength(1);
    const other = build([use("dev.mini.notes", ["notes.search.v1", 9], ["notes.new.v1", 8]), use("dev.mini.schedule", ["schedule.add.v1", 6])]);
    expect(why(offer(a.state, other, T0 + H, open))).toBe("one_visible");
  });
  it("'Not now' hides every app to build for 7 days, and the same one dismissed twice is dropped for good", () => {
    const c = build(three);
    const other = build([use("dev.mini.notes", ["notes.search.v1", 9], ["notes.new.v1", 8]), use("dev.mini.schedule", ["schedule.add.v1", 6])]);
    let st = notNow(offer(emptyState(), c, T0, open).state, c.id, T0);
    expect(st.visible).toEqual([]);
    expect(why(offer(st, c, T0 + 6 * 24 * H, open))).toBe("snoozed");
    expect(why(offer(st, other, T0 + 6 * 24 * H, open))).toBe("snoozed");
    // A widget suggestion is not held back by it.
    expect(ok(offer(st, fromUsage("dev.mini.notes"), T0 + H, open))).toBe(true);
    const back = offer(st, c, T0 + 8 * 24 * H, open);
    expect(ok(back)).toBe(true);
    st = notNow(back.state, c.id, T0 + 8 * 24 * H);
    expect(why(offer(st, c, T0 + 30 * 24 * H, open))).toBe("dismissed");
    expect(ok(offer(st, other, T0 + 30 * 24 * H, open))).toBe(true);
  });
  it("is dropped with usage suggestions off or refused, while locked, Presenting, in Do Not Disturb or against policy", () => {
    const c = build(three);
    expect(why(offer(emptyState(), c, T0, { ...open, usageOn: false }))).toBe("usage_off");
    expect(why(offer(neverUsage(emptyState()), c, T0, open))).toBe("never");
    expect(neverUsage(offer(emptyState(), c, T0, open).state).visible).toEqual([]);
    expect(why(offer(emptyState(), c, T0, { ...open, locked: true }))).toBe("locked");
    expect(why(offer(emptyState(), c, T0, { ...open, presenting: true }))).toBe("presenting");
    expect(why(offer(emptyState(), c, T0, { ...open, focus: true }))).toBe("focus");
    expect(why(offer(emptyState(), c, T0, { ...open, proactive: false }))).toBe("policy");
    expect(why(offer(markAdded(emptyState(), c.id), c, T0, open))).toBe("added");
  });

  it("the card names the actions and their apps, and is not drawn once one of them is gone", () => {
    const s = offer(emptyState(), build(three), T0, open).state.visible.find((v) => v.steps) ?? { ...build(), createdAt: 0, until: 0 };
    expect(cardOf(s, apps)).toEqual({
      id: s.id, source: "usage", kind: "build", app: BUILDER, appName: "Builder", reason: "You use these 3 actions often", createdAt: T0,
      steps: [{ appName: "Notes", actionTitle: "Search notes" }, { appName: "Schedule", actionTitle: "New event" }, { appName: "Timer", actionTitle: "Start timer" }],
    });
    const gone = new Map(apps); gone.delete("dev.mini.timer");
    expect(cardOf(s, gone)).toBeNull();
    expect(buildSentence(s.steps ?? [], gone)).toBeNull();
    expect(parseState(JSON.parse(JSON.stringify({ ledger: emptyState().ledger, visible: [s] }))).visible[0]).toEqual(s);
  });
  it("the sentence holds fixed words and titles only: no ids, no counts", () => {
    const sentence = buildSentence(steps, apps) ?? "";
    expect(sentence).toBe("A small app with a button for each of these: Search notes (Notes), New event (Schedule) and Start timer (Timer)");
    // Whatever the counters say, the words are the same; and nothing in them is a number or an id.
    const loud = three.map((u) => ({ ...u, opens: 777, actions: u.actions.map((a) => ({ ...a, count: 4242 })) }));
    expect(buildSentence(build(loud).steps ?? [], apps)).toBe(sentence);
    expect(sentence).not.toMatch(/\d|dev\.mini|\.v1/);
    const titles = new Set(["Search notes", "Notes", "New event", "Schedule", "Start timer", "Timer"]);
    const rest = [...titles].reduce((t, w) => t.split(w).join(""), sentence.replace("A small app with a button for each of these: ", ""));
    expect(rest.replace(/[\s(),]|and/g, "")).toBe("");
  });
  it("a title is cut to one short line before it goes into the sentence", () => {
    const long = new Map(apps).set("dev.mini.timer", app("dev.mini.timer", { name: "Timer", widgets: [], actions: [act("timer.start.v1", `Start\n\u0007 ${"x".repeat(80)}`)] }));
    const sentence = buildSentence(steps, long) ?? "";
    expect(sentence.endsWith(`Start ${"x".repeat(26)} (Timer)`)).toBe(true);
    expect(sentence).not.toMatch(/\p{Cc}/u);
  });
});
