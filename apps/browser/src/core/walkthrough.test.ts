import { describe, expect, it } from "vitest";
import {
  WALKTHROUGH_LIMITS, followPhase, followReducer as r, followTarget, followerSignal, initialFollow, landingProblem, parseFollowerSignal, personLabel, shareableUrl, stepFrom, stepTab,
  walkthroughProblem, type FollowState, type WalkthroughStep,
} from "./walkthrough";

const tab = (url: string, extra: Partial<{ title: string; private: boolean }> = {}) => ({ url, title: "Docs", private: false, ...extra });
const step = (seq: number, url = `https://site.test/${seq}`): WalkthroughStep => ({ seq, url, title: `Page ${seq}`, at: 1000 + seq });
const invited = (): FollowState => r(initialFollow(), { type: "access", guests: [{ id: "u_bob", name: "Bob" }], self: "u_bob" });

describe("a person's words in a list", () => {
  it("tells people with one name apart by a number, and never shows an id", () => {
    const list = [{ id: "u-one", name: "Sam" }, { id: "u-kim", name: "Kim" }, { id: "u-two", name: "Sam" }, { id: "u-none", name: "" }];
    expect(list.map((p) => personLabel(list, p))).toEqual(["Sam (1)", "Kim", "Sam (2)", "Unnamed teammate"]);
  });
});

describe("what a presenter may share", () => {
  it("shares only web pages", () => {
    expect(shareableUrl("https://site.test/a?q=1#part")).toBe("https://site.test/a?q=1#part");
    for (const bad of ["mini://newtab", "file:///etc/passwd", "about:blank", "javascript:alert(1)", "data:text/html,x", "https://"]) expect(shareableUrl(bad)).toBeNull();
  });

  it("removes sign-in parts and credential parameters, keeps the place", () => {
    expect(shareableUrl("https://ann:hunter2@site.test/doc?id=7&token=abc&Access_Token=x&page=2")).toBe("https://site.test/doc?id=7&page=2");
    expect(shareableUrl("https://site.test/cb#access_token=abc&state=1")).toBe("https://site.test/cb");
    expect(shareableUrl("https://site.test/doc#section-2")).toBe("https://site.test/doc#section-2");
  });

  it("refuses an address too long to share", () => {
    expect(shareableUrl(`https://site.test/${"a".repeat(WALKTHROUGH_LIMITS.urlChars)}`)).toBeNull();
  });

  it("never shares a private tab", () => {
    const out = stepFrom(tab("https://site.test/a", { private: true }), "secret", 1, 5);
    expect(out).toEqual({ ok: false, reason: expect.stringContaining("Private") });
  });

  it("builds a step with a trimmed title and highlight, and no highlight when none is selected", () => {
    const out = stepFrom(tab("https://site.test/a", { title: "  Release\n notes " }), `  the  ${"x".repeat(400)}`, 3, 5);
    expect(out.ok && out.step).toMatchObject({ seq: 3, url: "https://site.test/a", title: "Release notes", at: 5 });
    expect(out.ok && out.step.highlight).toHaveLength(WALKTHROUGH_LIMITS.highlightChars);
    const bare = stepFrom(tab("https://site.test/b", { title: "" }), "   ", 4, 6);
    expect(bare.ok && bare.step).toEqual({ seq: 4, url: "https://site.test/b", title: "site.test", at: 6 });
  });
});

describe("room entries", () => {
  it("accepts the three entries in shape", () => {
    expect(walkthroughProblem("meta", { title: "Onboarding", started: 1 })).toBeNull();
    expect(walkthroughProblem("meta", { title: "Onboarding", started: 1, ended: 9 })).toBeNull();
    expect(walkthroughProblem("access", { guests: [{ id: "u_bob", name: "Bob" }] })).toBeNull();
    expect(walkthroughProblem("step", { ...step(1), highlight: "this line" })).toBeNull();
  });

  it("refuses unknown ids and malformed values", () => {
    expect(walkthroughProblem("cookies", {})).toMatch(/not a walkthrough entry/);
    expect(walkthroughProblem("step", { ...step(1), url: "file:///x" })).toMatch(/malformed/);
    expect(walkthroughProblem("step", { ...step(1), url: "https://a:b@site.test/" })).toMatch(/malformed/);
    expect(walkthroughProblem("step", { ...step(1), seq: 0 })).toMatch(/malformed/);
    expect(walkthroughProblem("step", { ...step(1), highlight: "" })).toMatch(/malformed/);
    expect(walkthroughProblem("access", { guests: [{ id: "", name: "x" }] })).toMatch(/malformed/);
    expect(walkthroughProblem("meta", { title: "t" })).toMatch(/malformed/);
  });
});

describe("following", () => {
  it("waits for an invitation, then for the first step", () => {
    let s = r(initialFollow(), { type: "step", step: step(1) });
    expect(s.step).toBeNull();
    expect(followPhase(s)).toBe("notInvited");
    s = invited();
    expect(followPhase(s)).toBe("waiting");
    expect(followTarget(s)).toBeNull();
  });

  it("opens each new step, once", () => {
    let s = r(invited(), { type: "step", step: step(1) });
    expect(followPhase(s)).toBe("live");
    expect(followTarget(s)?.seq).toBe(1);
    s = r(s, { type: "opened", seq: 1 });
    expect(followTarget(s)).toBeNull();
    s = r(s, { type: "step", step: step(2) });
    expect(followTarget(s)?.seq).toBe(2);
    expect(r(s, { type: "step", step: step(1) })).toBe(s);
  });

  it("pauses to explore while steps queue up, and rejoins at the latest", () => {
    let s = r(r(invited(), { type: "step", step: step(1) }), { type: "opened", seq: 1 });
    s = r(s, { type: "explore" });
    expect(s).toMatchObject({ mode: "exploring", shown: null });
    s = r(s, { type: "step", step: step(2) });
    s = r(s, { type: "step", step: step(3) });
    expect(followTarget(s)).toBeNull();
    expect(r(s, { type: "opened", seq: 3 })).toBe(s);
    s = r(s, { type: "rejoin" });
    expect(followTarget(s)?.seq).toBe(3);
  });

  it("rejoining goes back to the presenter's page even when it was already showing before exploring", () => {
    let s = r(r(invited(), { type: "step", step: step(1) }), { type: "opened", seq: 1 });
    s = r(r(s, { type: "explore" }), { type: "rejoin" });
    expect(followTarget(s)?.seq).toBe(1);
  });

  it("shows a page the teammate cannot open instead of retrying it, and tries again on the next step or a rejoin", () => {
    let s = r(invited(), { type: "step", step: step(1, "https://intranet.test/hr") });
    s = r(s, { type: "failed", seq: 1, reason: "403 Forbidden" });
    expect(s.blocked).toEqual({ seq: 1, url: "https://intranet.test/hr", reason: "403 Forbidden" });
    expect(followTarget(s)).toBeNull();
    expect(r(s, { type: "rejoin" }).blocked).toBeNull();
    expect(followTarget(r(s, { type: "rejoin" }))?.seq).toBe(1);
    s = r(s, { type: "step", step: step(2) });
    expect(followTarget(s)?.seq).toBe(2);
    s = r(s, { type: "opened", seq: 2 });
    expect(s.blocked).toBeNull();
  });

  it("ignores load results for a step that is no longer current", () => {
    const s = r(r(invited(), { type: "step", step: step(1) }), { type: "step", step: step(2) });
    expect(r(s, { type: "failed", seq: 1, reason: "x" })).toBe(s);
    expect(r(s, { type: "opened", seq: 1 })).toBe(s);
  });

  it("notes the presenter leaving and coming back", () => {
    let s = r(invited(), { type: "step", step: step(1) });
    expect(s.presenterHere).toBeNull();
    s = r(s, { type: "presenter", here: false });
    expect(followPhase(s)).toBe("presenterAway");
    s = r(s, { type: "presenter", here: true });
    expect(followPhase(s)).toBe("live");
  });

  it("stops at the end and takes no more steps", () => {
    let s = r(r(invited(), { type: "step", step: step(1) }), { type: "ended" });
    expect(followPhase(s)).toBe("ended");
    expect(followTarget(s)).toBeNull();
    s = r(s, { type: "step", step: step(2) });
    expect(s.step?.seq).toBe(1);
  });

  it("forgets what was shared when revoked, and takes no more steps", () => {
    let s = r(r(invited(), { type: "step", step: step(1) }), { type: "opened", seq: 1 });
    s = r(s, { type: "access", guests: [{ id: "u_cy", name: "Cy" }], self: "u_bob" });
    expect(s).toMatchObject({ access: "revoked", step: null, shown: null, blocked: null });
    expect(followPhase(s)).toBe("revoked");
    expect(r(s, { type: "step", step: step(2) }).step).toBeNull();
  });
});

describe("what a teammate tells the presenter", () => {
  it("is step numbers and a mode, never an address", () => {
    let s = r(r(invited(), { type: "step", step: step(1) }), { type: "opened", seq: 1 });
    expect(followerSignal(s)).toEqual({ mode: "following", on: 1 });
    s = r(r(s, { type: "step", step: step(2) }), { type: "failed", seq: 2, reason: "offline" });
    expect(followerSignal(s)).toEqual({ mode: "following", blocked: 2 });
    expect(followerSignal(r(s, { type: "explore" }))).toEqual({ mode: "exploring", blocked: 2 });
    expect(followerSignal(r(s, { type: "ended" }))).toBeNull();
    expect(followerSignal(initialFollow())).toBeNull();
  });

  it("reads back only the known fields", () => {
    expect(parseFollowerSignal({ mode: "exploring", on: 2, url: "https://elsewhere.test/" })).toEqual({ mode: "exploring", on: 2 });
    expect(parseFollowerSignal({ mode: "following", on: -1, blocked: 1.5 })).toEqual({ mode: "following" });
    expect(parseFollowerSignal({ mode: "driving" })).toBeNull();
    expect(parseFollowerSignal(null)).toBeNull();
  });
});

describe("whether the teammate really opened a page", () => {
  it("counts 401 and 403 as not opened, whatever the address", () => {
    expect(landingProblem("https://intranet.test/a", "https://intranet.test/a", 403)).toBe("403 Forbidden");
    expect(landingProblem("https://intranet.test/a", "https://intranet.test/a", 401)).toBe("401 Unauthorized");
    expect(landingProblem("https://site.test/a", "https://site.test/a", 200)).toBeNull();
    expect(landingProblem("https://site.test/a", "https://site.test/a", 404)).toBeNull();
    expect(landingProblem("https://site.test/a", "https://site.test/a")).toBeNull();
  });

  it("counts a redirect to another site as not opened, but not a scheme upgrade or a www. prefix", () => {
    expect(landingProblem("https://site.test/a", "https://accounts.idp.test/o/authorize?x=1")).toBe("Sent to another site instead (accounts.idp.test)");
    expect(landingProblem("https://site.test/a", "https://site.test:8443/a")).toBe("Sent to another site instead (site.test:8443)");
    expect(landingProblem("http://site.test/a", "https://www.site.test/a")).toBeNull();
    expect(landingProblem("https://site.test/a", "https://site.test/b")).toBeNull();
  });

  it("counts a redirect to a sign-in path as not opened, unless a sign-in page was what was shared", () => {
    for (const path of ["/login", "/users/sign_in", "/sign-in?next=%2Fa", "/auth/realms/x", "/sso/start", "/oauth2/authorize"]) {
      expect(landingProblem("https://site.test/a", `https://site.test${path}`), path).toBe("Sent to a sign-in page instead");
    }
    expect(landingProblem("https://site.test/login", "https://site.test/login")).toBeNull();
    expect(landingProblem("https://site.test/login", "https://site.test/signin")).toBeNull();
    expect(landingProblem("https://site.test/a", "https://site.test/authors")).toBeNull();
  });

  it("gives up quietly on addresses it cannot read", () => {
    expect(landingProblem("https://site.test/a", "")).toBeNull();
  });
});

describe("stepTab (BRW-26): each shared page in its own tab", () => {
  const open = [{ id: "w", url: "https://docs.example/a#top" }, { id: "w2", url: "https://docs.example/b" }];
  it("stays on the walkthrough tab when it already shows the step's page", () => {
    expect(stepTab("https://docs.example/a#install", { tab: "w", pages: new Map() }, open)).toBe("w");
  });
  it("goes back to the tab opened for a page, even when another is in front", () => {
    expect(stepTab("https://docs.example/a", { tab: "w2", pages: new Map([["https://docs.example/a", { id: "w", url: "https://docs.example/a" }]]) }, open)).toBe("w");
  });
  it("still reuses a verified landing after a redirect, but not when the follower moves on", () => {
    const url = "https://docs.example/a";
    const nav = { tab: "w2", pages: new Map([[url, { id: "w", url: "https://docs.example/canonical" }]]) };
    expect(stepTab(url, nav, [{ id: "w", url: "https://docs.example/canonical#notes" }])).toBe("w");
    expect(stepTab(url, nav, [{ id: "w", url: "https://docs.example/personal" }])).toBeNull();
  });
  it("opens a new tab for a new page, or when the page's tab was closed", () => {
    expect(stepTab("https://docs.example/c", { tab: "w", pages: new Map() }, open)).toBeNull();
    expect(stepTab("https://docs.example/d", { tab: "w", pages: new Map([["https://docs.example/d", { id: "gone", url: "https://docs.example/d" }]]) }, open)).toBeNull();
    expect(stepTab("https://docs.example/a", { tab: null, pages: new Map() }, [])).toBeNull();
  });
});
