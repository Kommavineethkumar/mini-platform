// Tell me when it's live (Labs, liveNotify.ts): who is told about a start, how, and in what words.
import { describe, expect, it } from "vitest";
import {
  bellLabel, FOLLOW_MAX, FRESH_MS, liveNotifyLab, markTold, noteFor, readFollows, readTold, SPACING_MS, toastFor, toggleFollow,
  toldKey, waitBeforeToast, wayFor, type Moment, type Started,
} from "../src/liveNotifyRules";

const T = 1_800_000_000_000;
const s = (over: Partial<Started> = {}): Started => ({ session: "crit", title: "Design crit", kind: "review", startedAt: T - 30_000, host: { id: "priya", name: "Priya" }, ...over });
const m = (over: Partial<Moment> = {}): Moment => ({ me: "me", here: null, looking: false, dnd: false, now: T, told: {}, ...over });

describe("the lab", () => {
  it("is on only when the setting is exactly true", () => {
    expect(liveNotifyLab({ labsLiveNotify: true })).toBe(true);
    expect(liveNotifyLab({ labsLiveNotify: "true" })).toBe(false);
    expect(liveNotifyLab(undefined)).toBe(false);
  });
});

describe("bells", () => {
  it("rings and quiets a bell per workspace", () => {
    const a = toggleFollow({}, "ws1", { session: "crit", title: "Design crit", kind: "review" }, T);
    expect(a.on).toBe(true);
    expect(a.follows.ws1.map((f) => f.session)).toEqual(["crit"]);
    expect(a.follows.ws2).toBeUndefined();
    const b = toggleFollow(a.follows, "ws1", { session: "crit", title: "Design crit", kind: "review" }, T + 1);
    expect(b.on).toBe(false);
    expect(b.follows.ws1).toBeUndefined();
  });

  it("lets the oldest bell go past the limit and says which", () => {
    let f = {};
    for (let i = 0; i < FOLLOW_MAX; i++) f = toggleFollow(f, "ws", { session: `s${i}`, title: `S${i}`, kind: "meeting" }, T + i).follows;
    const r = toggleFollow(f, "ws", { session: "new", title: "New", kind: "meeting" }, T + 99);
    expect(r.follows.ws).toHaveLength(FOLLOW_MAX);
    expect(r.follows.ws[0].session).toBe("new");
    expect(r.dropped?.session).toBe("s0");
  });

  it("reads back only what is ours, cleaned", () => {
    const f = readFollows({ ws: [{ session: "ok", title: "A\u202eB\nC", kind: "build", at: T }, { session: "BAD ID", title: "x", kind: "build", at: T }, { session: "ok", title: "dup", kind: "build", at: T }], other: "nope" });
    expect(f).toEqual({ ws: [{ session: "ok", title: "A B C", kind: "build", at: T }] });
    expect(readFollows(null)).toEqual({});
  });
});

describe("who is told, and how", () => {
  it("toasts when Creative does not have the person's attention", () => {
    expect(wayFor(s(), m())).toEqual({ way: "toast" });
  });
  it("leaves a quiet note when they are looking at Creative", () => {
    expect(wayFor(s(), m({ looking: true }))).toEqual({ way: "note" });
  });
  it("holds it while Do Not Disturb is on", () => {
    expect(wayFor(s(), m({ dnd: true }))).toEqual({ way: "hold" });
  });
  it("never tells the host, the session on screen, a start told before, an old start or an ended one", () => {
    expect(wayFor(s({ host: { id: "me", name: "Me" } }), m()).why).toBe("yours");
    expect(wayFor(s(), m({ here: "crit" })).why).toBe("here");
    expect(wayFor(s(), m({ told: { [toldKey("crit", T - 30_000)]: T } })).why).toBe("told");
    expect(wayFor(s({ startedAt: T - FRESH_MS - 1 }), m()).why).toBe("old");
    expect(wayFor({ ...s(), endedAt: T }, m()).why).toBe("ended");
  });
  it("tells a new start of a session told before", () => {
    expect(wayFor(s({ startedAt: T - 1_000 }), m({ told: { [toldKey("crit", T - 9_000_000)]: T } })).way).toBe("toast");
  });
});

describe("words", () => {
  it("one start opens that session", () => {
    expect(toastFor([s()])).toEqual({ text: "Design crit just went live · Priya is hosting", action: "Hop in", params: { session: "crit", title: "Design crit", kind: "review" } });
  });
  it("starts together are one line that opens the list", () => {
    expect(toastFor([s(), s({ session: "jam", title: "Idea jam" })])).toEqual({ text: "Design crit and Idea jam just went live", action: "See them", params: {} });
    expect(toastFor([s(), s({ session: "a" }), s({ session: "b" })])?.text).toBe("3 sessions you follow just went live");
  });
  it("after Do Not Disturb, says it is still going", () => {
    expect(toastFor([s()], true)?.text).toBe("While Do Not Disturb was on, Design crit went live, and it's still going");
  });
  it("says nothing for nothing", () => {
    expect(toastFor([])).toBeNull();
  });
  it("note and bell", () => {
    expect(noteFor(s())).toBe("Design crit is live · Priya is hosting");
    expect(bellLabel("Design crit", false)).toBe("Tell me when Design crit goes live");
    expect(bellLabel("Design crit", true)).toBe("Stop telling me when Design crit goes live");
  });
});

describe("pacing and memory", () => {
  it("keeps toasts apart", () => {
    expect(waitBeforeToast(null, T)).toBe(0);
    expect(waitBeforeToast(T - 1_000, T)).toBe(SPACING_MS - 1_000);
    expect(waitBeforeToast(T - SPACING_MS, T)).toBe(0);
  });
  it("remembers told starts for a day", () => {
    const t = markTold({}, ["a|1"], T);
    expect(readTold(t, T + 1_000)).toEqual({ "a|1": T });
    expect(readTold(t, T + 25 * 3600_000)).toEqual({});
  });
});
