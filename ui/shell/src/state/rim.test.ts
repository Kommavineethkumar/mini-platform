import { describe, expect, it } from "vitest";
import { parseRimPrefs, requestPane, rimByPane, rimFor, RIM_ICON, RIM_WORD, type RimPane } from "./rim";

const AGENT = "dev.mini.agent", BROWSER = "dev.mini.browser", NOTES = "dev.mini.notes";
const panes: RimPane[] = [{ id: "a", appId: AGENT }, { id: "b", appId: BROWSER }, { id: "n", appId: NOTES }];
const agentAsks = { appId: BROWSER, actor: { kind: "agent" as const, runId: "r1", appId: AGENT }, status: "pending" };

describe("rimByPane", () => {
  it("lights nothing when nothing happens, or when nothing is on screen", () => {
    expect(rimByPane({ panes }).size).toBe(0);
    expect(rimByPane({ panes: [], appStates: [{ appId: AGENT, kind: "working" }] }).size).toBe(0);
  });

  it("lights every pane of an app from its island state; done, admin and rest stay dark", () => {
    const two = [...panes, { id: "a2", appId: AGENT }];
    const m = rimByPane({ panes: two, appStates: [{ appId: AGENT, kind: "working" }, { appId: NOTES, kind: "done" }, { appId: BROWSER, kind: "admin" }] });
    expect([...m]).toEqual([["a", "working"], ["a2", "working"]]);
    expect(rimByPane({ panes, appStates: [{ appId: NOTES, kind: "listening" }] }).get("n")).toBe("listening");
  });

  it("reads live activities by kind and ignores ended ones and the kinds that are not the pane being busy", () => {
    const m = rimByPane({ panes, activities: [{ appId: NOTES, kind: "recording" }, { appId: BROWSER, kind: "media" }, { appId: AGENT, kind: "agent", endedAt: 5 }] });
    expect([...m]).toEqual([["n", "listening"]]);
    expect(rimByPane({ panes, activities: [{ appId: BROWSER, kind: "download" }] }).get("b")).toBe("working");
  });

  it("lights the pane whose tab the Agent holds (its hands are there)", () => {
    expect([...rimByPane({ panes, agentHolds: new Set(["b"]) })]).toEqual([["b", "working"]]);
  });

  it("puts a request on one pane, and waiting on you outranks working", () => {
    const m = rimByPane({ panes, appStates: [{ appId: BROWSER, kind: "working" }], requests: [agentAsks] });
    expect(m.get("b")).toBe("needs");
    expect(m.has("a")).toBe(false);
  });

  it("skips requests that are no longer pending", () => {
    expect(rimByPane({ panes, requests: [{ ...agentAsks, status: "allowed" }] }).size).toBe(0);
  });

  it("listens on the microphone's app and on Voice's target pane, and not on a pane that is not shown", () => {
    expect([...rimByPane({ panes, micApp: NOTES })]).toEqual([["n", "listening"]]);
    expect([...rimByPane({ panes, voiceTarget: "a" })]).toEqual([["a", "listening"]]);
    expect(rimByPane({ panes, voiceTarget: "gone" }).size).toBe(0);
  });

  it("ranks needs over listening over working on one pane", () => {
    const m = rimByPane({ panes, appStates: [{ appId: AGENT, kind: "working" }], voiceTarget: "a" });
    expect(m.get("a")).toBe("listening");
    const n = rimByPane({ panes, voiceTarget: "a", requests: [{ actor: { kind: "agent", runId: "r", appId: AGENT }, status: "pending" }] });
    expect(n.get("a")).toBe("needs");
  });
});

describe("requestPane", () => {
  const twoBrowsers: RimPane[] = [{ id: "a", appId: AGENT }, { id: "b1", appId: BROWSER }, { id: "b2", appId: BROWSER }];

  it("prefers the Browser pane the Agent holds, then the focused one, then the first", () => {
    expect(requestPane(agentAsks, twoBrowsers, new Set(["b2"]), "b1")).toBe("b2");
    expect(requestPane(agentAsks, twoBrowsers, new Set(), "b2")).toBe("b2");
    expect(requestPane(agentAsks, twoBrowsers)).toBe("b1");
  });

  it("only follows the Agent's hands for the Agent's own requests", () => {
    const appAsks = { appId: BROWSER, actor: { kind: "app" as const, appId: BROWSER } };
    expect(requestPane(appAsks, twoBrowsers, new Set(["b2"]), null)).toBe("b1");
  });

  it("falls back to the asker's pane, and to none when neither is on screen", () => {
    expect(requestPane({ appId: "dev.mini.mail", actor: { kind: "agent", runId: "r", appId: AGENT } }, twoBrowsers)).toBe("a");
    expect(requestPane({ appId: "dev.mini.mail", actor: { kind: "user" } }, twoBrowsers)).toBeNull();
    expect(requestPane({ actor: { kind: "external", agentId: "x", name: "X" } }, twoBrowsers)).toBeNull();
  });
});

describe("rimFor", () => {
  const calm = { locked: false, presenting: false, audience: "you" as const };
  it("keeps the person's strength when only they are looking", () => {
    expect(rimFor(calm, "clear")).toBe("clear");
    expect(rimFor(calm, "whisper")).toBe("whisper");
  });
  it("only ever gets quieter: a whisper beside you, out while sharing, away, locked, presenting or on Voice's stage", () => {
    expect(rimFor({ ...calm, audience: "beside" }, "clear")).toBe("whisper");
    expect(rimFor({ ...calm, audience: "sharing" }, "clear")).toBeNull();
    expect(rimFor({ ...calm, audience: "away" }, "whisper")).toBeNull();
    expect(rimFor({ ...calm, locked: true }, "clear")).toBeNull();
    expect(rimFor({ ...calm, presenting: true }, "clear")).toBeNull();
    expect(rimFor({ ...calm, stage: true }, "clear")).toBeNull();
  });
});

describe("prefs and words", () => {
  it("defaults to Whisper and keeps only known strengths", () => {
    expect(parseRimPrefs(null)).toEqual({ strength: "whisper" });
    expect(parseRimPrefs({ strength: "loud" })).toEqual({ strength: "whisper" });
    expect(parseRimPrefs({ strength: "clear" })).toEqual({ strength: "clear" });
  });
  it("gives every kind a word and a glyph", () => {
    for (const k of ["needs", "listening", "working"] as const) { expect(RIM_WORD[k]).toBeTruthy(); expect(RIM_ICON[k]).toBeTruthy(); }
  });
});
