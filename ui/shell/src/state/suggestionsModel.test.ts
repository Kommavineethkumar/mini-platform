import { describe, expect, it } from "vitest";
import {
  appCandidate, cardOf, emptyState, expire, markAdded, neverForApp, neverUsage, notNow, offer, parseState, relevanceCandidates, shelf, usageCandidates,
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
