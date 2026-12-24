// Coding agents in terminal sessions: reading the host's `agent` value, titles and status words, sidebar flags, and when
// the person is told. Everything here is pure; the host side is another branch, so its values are faked.
import { describe, expect, it } from "vitest";
import { tabAgent,
  AGENTS, DONE_MIN_TURN_MS, KNOWN_AGENT_IDS, NO_WATCH, PATTERNS_MAX, agentSidebarState, agentSummary, agentTooltip, alertBody, parseAgent, patternError,
  readPatterns, statusText, tabStatus, unseenIds, watchAgents, type AgentInfo, type AgentWatch, type WatchedSession,
} from "../src/agents";
import type { PtySession } from "@mini/sdk";
import { topbarActivities as ta } from "@mini/types";
import manifest from "../manifest.json";
import { DEFAULT_PROFILE, spawnArgs } from "../src/profiles";
import { DEFAULTS, readSettings } from "../src/settings";
import { applyAgent, orderSessions, sidebarEntries, toView, watched, withAgent } from "../src/sessions";

const host = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "claude", label: "Claude Code", status: "working", reason: null, title: null, tool: null, detail: null, error: null, rich: true, since: 5_000, startedAt: 1_000, ...extra,
});
/** A session as it arrives from the host, which may be older or newer than this app: nothing about `agent` is promised. */
const session = (s: Record<string, unknown> & { id: string }) => s as PtySession;
const agent = (extra: Record<string, unknown> = {}): AgentInfo => {
  const a = parseAgent(host(extra));
  if (!a) throw new Error("no agent");
  return a;
};

describe("parseAgent", () => {
  it("is null for an absent, null or malformed value and never throws", () => {
    for (const raw of [undefined, null, "claude", 7, true, [], [host()]]) expect(parseAgent(raw)).toBeNull();
  });
  it("reads a full object", () => {
    expect(parseAgent(host({ status: "waiting", reason: "permission", tool: "Bash", detail: "rm -rf build", title: "Fix the build" }))).toEqual({
      id: "claude", label: "Claude Code", mark: "CC", status: "waiting", reason: "permission", title: "Fix the build", tool: "Bash", detail: "rm -rf build", error: null, rich: true, since: 5_000, startedAt: 1_000,
    });
  });
  it("an unknown id is an agent of unknown kind, keeping the host's name for it", () => {
    expect(parseAgent(host({ id: "newbot", label: "New Bot" }))).toMatchObject({ id: "unknown", label: "New Bot", mark: "AG" });
    expect(parseAgent(host({ id: 5, label: "" }))).toMatchObject({ id: "unknown", label: "Agent" });
    expect(parseAgent(host({ id: "toString", label: null }))).toMatchObject({ id: "unknown", label: "Agent" });
  });
  it("an unknown status is kept as unknown: drawn without a state", () => {
    const a = agent({ status: "thinking-hard" });
    expect(a.status).toBe("unknown");
    expect(tabStatus(a, true)).toBe("idle");
    expect(agentSidebarState(a, false)).toEqual({ agent: true, asks: false });
  });
  it("fills what is missing with safe values", () => {
    expect(parseAgent({})).toEqual({ id: "unknown", label: "Agent", mark: "AG", status: "unknown", reason: null, title: null, tool: null, detail: null, error: null, rich: false, since: 0, startedAt: 0 });
    expect(parseAgent({ id: "codex", status: "done", since: "soon", startedAt: -4, reason: "bored", rich: "yes" })).toMatchObject({ id: "codex", label: "Codex", status: "done", reason: null, rich: false, since: 0, startedAt: 0 });
    expect(agent({ startedAt: undefined }).startedAt).toBe(5_000);
  });
  it("cleans text: control characters out, trimmed, capped", () => {
    const a = agent({ title: `  Fix\u0007 the\nbuild ${"x".repeat(200)}`, tool: "\u001b", detail: 9 });
    expect(a.title).toHaveLength(80);
    expect(a.title?.startsWith("Fix the build x")).toBe(true);
    expect(a.tool).toBeNull();
    expect(a.detail).toBeNull();
  });
  it("every known agent has a name and a two-letter mark", () => {
    expect(KNOWN_AGENT_IDS).toEqual(["claude", "codex", "gemini", "opencode", "amp", "copilot", "cursor", "aider", "goose", "droid", "pi", "auggie", "kiro", "grok"]);
    for (const v of Object.values(AGENTS)) { expect(v.label).toBeTruthy(); expect(v.mark).toMatch(/^[A-Z]{2}$/); }
  });
});

describe("titles", () => {
  const raw = (extra: Record<string, unknown> = {}) => session({ id: "p1", status: "running", shell: "/bin/zsh", cwd: "/home/v/work", ...extra });
  it("a custom name wins, then the agent's title, then its name, then the session's own rules", () => {
    expect(toView(raw()).title).toBe("zsh · work");
    expect(toView(raw({ agent: host() })).title).toBe("Claude Code");
    expect(toView(raw({ agent: host({ title: "Fix the build" }), oscTitle: "vim" })).title).toBe("Fix the build");
    expect(toView(raw({ agent: host({ title: "Fix the build" }), customName: "api" })).title).toBe("api");
  });
  it("keeps what the session is called without the agent, for alerts", () => {
    const v = toView(raw({ agent: host({ title: "Fix the build" }) }));
    expect(v.shellTitle).toBe("zsh · work");
    expect(v.agent?.id).toBe("claude");
    expect(toView(raw()).shellTitle).toBeUndefined();
  });
  it("is inert when the host sends no agent key, or null, or recognition is off", () => {
    const plain = toView(raw());
    expect(plain).not.toHaveProperty("agent");
    expect(toView(raw({ agent: null }))).toEqual(plain);
    expect(toView(raw({ agent: "claude" }))).toEqual(plain);
    expect(toView(raw({ agent: host() }), { agents: false })).toEqual(plain);
    expect(orderSessions([raw({ agent: host() })], { agents: false })).toEqual([plain]);
    expect(sidebarEntries([plain], "p1")).toEqual([{ id: "p1", kind: "session", title: "zsh · work", subtitle: "/home/v/work", state: { active: true } }]);
  });
  it("an ended session has no agent", () => {
    expect(toView(raw({ status: "exited", exitCode: 0, agent: host() }))).not.toHaveProperty("agent");
  });
  it("withAgent and applyAgent swap the agent and put the title back", () => {
    const plain = toView(raw());
    const on = withAgent(plain, agent({ title: "Fix the build" }));
    expect(on.title).toBe("Fix the build");
    expect(withAgent(on, agent()).title).toBe("Claude Code");
    expect(withAgent(on, agent()).shellTitle).toBe("zsh · work");
    expect(withAgent(on, null)).toEqual(plain);
    const list = [plain, toView(raw({ id: "p2" }))];
    expect(applyAgent(list, "p2", agent())[1]?.agent?.label).toBe("Claude Code");
    expect(applyAgent(list, "p2", agent())[0]).toBe(plain);
    expect(applyAgent(list, "nope", agent())).toBe(list);
    expect(applyAgent(list, "p1", null)).toBe(list);
  });
});

describe("status words", () => {
  it("names every state without relying on colour", () => {
    expect(statusText(agent())).toBe("Claude Code is working");
    expect(statusText(agent({ tool: "Bash" }))).toBe("Claude Code is working: Bash");
    expect(statusText(agent({ status: "waiting", reason: "permission", tool: "Bash" }))).toBe("Claude Code is waiting for permission: Bash");
    expect(statusText(agent({ status: "waiting", reason: "permission" }))).toBe("Claude Code is waiting for permission");
    expect(statusText(agent({ status: "waiting", reason: "question" }))).toBe("Claude Code is waiting for your answer");
    expect(statusText(agent({ status: "waiting", reason: "input" }))).toBe("Claude Code is waiting for your input");
    expect(statusText(agent({ status: "waiting" }))).toBe("Claude Code needs you");
    expect(statusText(agent({ status: "done" }))).toBe("Claude Code finished");
    expect(statusText(agent({ status: "failed" }))).toBe("Claude Code failed");
    expect(statusText(agent({ status: "failed", error: "Out of credit" }))).toBe("Claude Code failed: Out of credit");
    expect(statusText(agent({ status: "cancelled" }))).toBe("Claude Code was stopped");
    expect(statusText(agent({ status: "???" }))).toBe("Claude Code is running");
  });
  it("the tooltip adds the detail when there is one", () => {
    expect(agentTooltip(agent({ status: "waiting", reason: "permission", tool: "Bash", detail: "rm -rf build" }))).toBe("Claude Code is waiting for permission: Bash · rm -rf build");
    expect(agentTooltip(agent())).toBe("Claude Code is working");
  });
  it("the tab shows the finished check only until it has been looked at", () => {
    expect(tabStatus(agent({ status: "done" }), true)).toBe("done");
    expect(tabStatus(agent({ status: "done" }), false)).toBe("idle");
    for (const s of ["working", "waiting", "failed", "cancelled"] as const) {
      expect(tabStatus(agent({ status: s }), false)).toBe(s);
      expect(tabStatus(agent({ status: s }), true)).toBe(s);
    }
  });
  it("the summary other apps get is the short one", () => {
    expect(agentSummary(agent({ status: "waiting", reason: "question", title: "Fix the build", detail: "private" }))).toEqual({ id: "claude", label: "Claude Code", status: "waiting", reason: "question", title: "Fix the build" });
  });
});

describe("sidebar state", () => {
  const two = () => [session({ id: "p1", status: "running", shell: "/bin/zsh", agent: host({ status: "done" }) }), session({ id: "p2", status: "running", shell: "/bin/zsh" })];
  it("for every status, looked at or not", () => {
    expect(agentSidebarState(agent({ status: "working" }), false)).toEqual({ agent: true, loading: true, asks: false });
    expect(agentSidebarState(agent({ status: "waiting" }), false)).toEqual({ agent: true, unread: true, asks: true });
    expect(agentSidebarState(agent({ status: "waiting" }), true)).toEqual({ agent: true, unread: true, asks: true });
    for (const s of ["done", "failed", "cancelled"] as const) {
      expect(agentSidebarState(agent({ status: s }), false)).toEqual({ agent: true, asks: false });
      expect(agentSidebarState(agent({ status: s }), true)).toEqual({ agent: true, unread: true, asks: false });
    }
  });
  it("entries carry the flags and no badge, and are equal poll after poll", () => {
    const list = orderSessions(two());
    const entries = sidebarEntries(list, "p2", new Set(["p1"]));
    expect(entries.map((e) => e.state)).toEqual([{ active: false, agent: true, unread: true, asks: false }, { active: true }]);
    expect(entries[0]).not.toHaveProperty("badge");
    expect(JSON.stringify(sidebarEntries(orderSessions(two()), "p2", new Set(["p1"])))).toBe(JSON.stringify(entries));
    expect(sidebarEntries(list, "p2")[0]?.state).toEqual({ active: false, agent: true, asks: false });
  });
});

describe("alerts", () => {
  const ON = { waiting: true, done: true };
  const at = (a: AgentInfo | null, where: "viewed" | "front" | "back" = "back", id = "p1"): WatchedSession => ({ id, name: "zsh · work", agent: a, viewed: where === "viewed", front: where !== "back" });
  /** Feed the looks in order; returns the last result. */
  const run = (looks: WatchedSession[][], notify = ON, start: AgentWatch = NO_WATCH) => {
    let watch = start;
    let last = watchAgents(watch, [], notify);
    const all: string[] = [];
    for (const l of looks) { last = watchAgents(watch, l, notify); watch = last.watch; all.push(...last.alerts.map((x) => x.name)); }
    return { ...last, all };
  };
  const working = agent({ status: "working", since: 1_000 });
  const done = (ms: number) => agent({ status: "done", since: 1_000 + ms, title: "Fix the build" });

  it("waiting alerts at once, even when it is the first thing seen", () => {
    const r = run([[at(agent({ status: "waiting", reason: "permission", tool: "Bash", since: 2_000 }))]]);
    expect(r.alerts).toEqual([{ name: "agent.waiting", key: "p1:2000", data: { agent: "Claude Code", session: "zsh · work", what: "Permission needed: Bash", sessionId: "p1" }, fallback: { title: "Claude Code needs you", priority: "high" } }]);
  });
  it("nothing alerts while the person is looking at the session", () => {
    expect(run([[at(working, "viewed")], [at(agent({ status: "waiting", since: 2_000 }), "viewed")], [at(agent({ status: "working", since: 3_000 }), "viewed")], [at(agent({ status: "done", since: 90_000 }), "viewed")]]).all).toEqual([]);
  });
  it("done after a short turn stays quiet when its tab is in front, and alerts when it is a background tab", () => {
    expect(run([[at(working, "front")], [at(done(DONE_MIN_TURN_MS - 1), "front")]]).all).toEqual([]);
    expect(run([[at(working, "back")], [at(done(DONE_MIN_TURN_MS - 1), "back")]]).all).toEqual(["agent.done"]);
  });
  it("done after a long turn alerts when Terminal is not on screen", () => {
    const r = run([[at(working, "front")], [at(done(DONE_MIN_TURN_MS), "front")]]);
    expect(r.alerts).toEqual([{ name: "agent.done", key: `p1:${1_000 + DONE_MIN_TURN_MS}`, data: { agent: "Claude Code", session: "zsh · work", what: "Fix the build", sessionId: "p1" }, fallback: { title: "Claude Code finished", priority: "normal" } }]);
  });
  it("a turn is measured from when the work began, through a wait for permission", () => {
    const looks = [[at(working, "front")], [at(agent({ status: "waiting", since: 4_000 }), "viewed")], [at(agent({ status: "working", since: 9_000 }), "front")], [at(agent({ status: "done", since: 12_000 }), "front")]];
    expect(run(looks).all).toEqual(["agent.done"]);
    expect(run([[at(agent({ status: "done", since: 500 }), "front")], [at(agent({ status: "working", since: 9_000 }), "front")], [at(agent({ status: "done", since: 12_000 }), "front")]]).all).toEqual([]);
  });
  it("failed alerts whatever the turn took", () => {
    const r = run([[at(working, "front")], [at(agent({ status: "failed", since: 1_200, error: "Out of credit" }), "front")]]);
    expect(r.alerts.map((x) => [x.name, x.data.what, x.fallback])).toEqual([["agent.failed", "Out of credit", { title: "Claude Code failed", priority: "high" }]]);
  });
  it("a state first met already finished does not alert, and cancelled never does", () => {
    expect(run([[at(done(60_000))]]).all).toEqual([]);
    expect(run([[at(agent({ status: "failed", since: 9_000 }))]]).all).toEqual([]);
    expect(run([[at(working)], [at(agent({ status: "cancelled", since: 90_000 }))]]).all).toEqual([]);
    expect(run([[at(working)], [at(agent({ status: "mystery", since: 90_000 }))]]).all).toEqual([]);
  });
  it("never alerts twice for the same transition", () => {
    const waiting = agent({ status: "waiting", since: 2_000 });
    expect(run([[at(waiting)], [at(waiting)], [at(waiting, "viewed")], [at(waiting)]]).all).toEqual(["agent.waiting"]);
    // Even if the session was forgotten between (recognition turned off and on again).
    expect(run([[at(waiting)], [at(null)], [at(waiting)]]).all).toEqual(["agent.waiting"]);
    expect(run([[at(waiting)], [at(agent({ status: "working", since: 3_000 }))], [at(agent({ status: "waiting", since: 4_000 }))]]).all).toEqual(["agent.waiting", "agent.waiting"]);
  });
  it("going back to work, the agent leaving, or the session going withdraws a pending alert", () => {
    const waiting = agent({ status: "waiting", since: 2_000 });
    expect(run([[at(waiting)], [at(agent({ status: "working", since: 3_000 }))]]).withdrawn).toEqual(["p1:2000"]);
    expect(run([[at(waiting)], [at(null)]]).withdrawn).toEqual(["p1:2000"]);
    expect(run([[at(waiting)], []]).withdrawn).toEqual(["p1:2000"]);
    expect(run([[at(waiting)], [at(waiting)]]).withdrawn).toEqual([]);
    expect(run([[at(waiting, "viewed")], [at(agent({ status: "working", since: 3_000 }))]]).withdrawn).toEqual([]);
    expect(run([[at(waiting)], [at(agent({ status: "done", since: 3_000 }))]]).withdrawn).toEqual([]);
  });
  it("each notification can be turned off", () => {
    const looks = [[at(working)], [at(agent({ status: "waiting", since: 2_000 }))], [at(agent({ status: "working", since: 3_000 }))], [at(agent({ status: "done", since: 60_000 }))]];
    expect(run(looks).all).toEqual(["agent.waiting", "agent.done"]);
    expect(run(looks, { waiting: false, done: true }).all).toEqual(["agent.done"]);
    expect(run(looks, { waiting: true, done: false }).all).toEqual(["agent.waiting"]);
    expect(run(looks, { waiting: false, done: false }).all).toEqual([]);
    expect(run([[at(working)], [at(agent({ status: "failed", since: 60_000 }))]], { waiting: true, done: false }).all).toEqual([]);
  });
  it("remembers what finished unseen until the session is looked at", () => {
    const r = run([[at(working)], [at(done(500))]]);
    expect(unseenIds(r.watch)).toEqual(["p1"]);
    expect(unseenIds(run([[at(done(500), "viewed")]], ON, r.watch).watch)).toEqual([]);
    expect(unseenIds(run([[at(working, "viewed")], [at(done(500), "viewed")]]).watch)).toEqual([]);
    expect(unseenIds(run([[at(working)], [at(agent({ status: "failed", since: 2_000 }))], [at(agent({ status: "working", since: 3_000 }))]]).watch)).toEqual([]);
    expect(unseenIds(run([[at(agent({ status: "waiting", since: 2_000 }))]]).watch)).toEqual([]);
  });
  it("sessions are watched one by one", () => {
    const r = run([[at(working, "viewed", "a"), at(working, "back", "b")], [at(agent({ status: "waiting", since: 2_000 }), "viewed", "a"), at(agent({ status: "waiting", since: 2_000 }), "back", "b")]]);
    expect(r.alerts.map((x) => x.key)).toEqual(["b:2000"]);
  });
  it("is inert without agents", () => {
    expect(watchAgents(NO_WATCH, [at(null), at(null, "viewed", "p2")], ON)).toEqual({ watch: NO_WATCH, alerts: [], withdrawn: [] });
  });
  it("the body says what is being waited on", () => {
    expect(alertBody(agent({ status: "waiting", reason: "question", detail: "Which branch?" }))).toBe("Which branch?");
    expect(alertBody(agent({ status: "waiting", reason: "question" }))).toBe("Has a question for you");
    expect(alertBody(agent({ status: "waiting", reason: "input" }))).toBe("Waiting for your input");
    expect(alertBody(agent({ status: "waiting", title: "Fix the build" }))).toBe("Fix the build");
    expect(alertBody(agent({ status: "waiting" }))).toBe("Needs you");
    expect(alertBody(agent({ status: "done" }))).toBe("Finished");
    expect(alertBody(agent({ status: "failed" }))).toBe("Stopped with an error");
  });
  it("watched() says which sessions are in front and looked at", () => {
    const list = orderSessions([session({ id: "p1", status: "running", shell: "/bin/zsh", cwd: "/w", agent: host({ title: "Fix" }) }), session({ id: "p2", status: "running", customName: "api" })]);
    expect(watched(list, new Set(["p1"]), true).map((w) => [w.id, w.name, !!w.agent, w.front, w.viewed])).toEqual([["p1", "zsh · w", true, true, true], ["p2", "api", false, false, false]]);
    expect(watched(list, new Set(["p1"]), false).map((w) => [w.front, w.viewed])).toEqual([[true, false], [false, false]]);
  });
});

describe("the person's own agent commands", () => {
  it("says in plain words why a pattern cannot be used", () => {
    expect(patternError("  ")).toBe("Type a pattern first.");
    expect(patternError("my-agent")).toBeNull();
    expect(patternError("npx * my-agent?[0-9]")).toBeNull();
    expect(patternError("a[]]b[!]]c")).toBeNull();
    expect(patternError("[unclosed")).toMatch(/opening \[ without a closing \]/);
    expect(patternError("a[]")).toMatch(/opening \[ without a closing \]/);
    expect(patternError("my-**")).toMatch(/single \*/);
    expect(patternError("a\u0007b")).toMatch(/cannot be typed/);
    expect(patternError("x".repeat(201))).toMatch(/under 200 characters/);
  });
  it("reads the stored list, dropping what cannot be used", () => {
    expect(readPatterns(undefined)).toEqual([]);
    expect(readPatterns("x")).toEqual([]);
    expect(readPatterns([{ pattern: " ^bot ", agent: "codex" }, { pattern: "^bot", agent: null }, { pattern: "[bad" }, { pattern: 4 }, null, { pattern: "^other", agent: "newbot" }, { pattern: "^u", agent: "unknown" }])).toEqual([
      { pattern: "^bot", agent: "codex" }, { pattern: "^other", agent: null }, { pattern: "^u", agent: null },
    ]);
    expect(readPatterns(Array.from({ length: 40 }, (_, i) => ({ pattern: `^a${i}`, agent: null })))).toHaveLength(PATTERNS_MAX);
  });
});

describe("the manifest's agent alerts", () => {
  const acts = ta.activitiesOf(manifest).filter((a) => a.id.startsWith("agent-"));
  it("are valid, one per alert the app sends, each on its own event", () => {
    expect(ta.validateActivities(manifest)).toBeUndefined();
    expect(acts.map((a) => [a.id, ...a.triggers.map((x) => `${x.source}:${x.name}`)])).toEqual([["agent-waiting", "app:agent.waiting"], ["agent-failed", "app:agent.failed"], ["agent-done", "app:agent.done"]]);
  });
  it("an alert the watcher raises starts its own activity and no other, named for the agent and the session", () => {
    const { alerts } = watchAgents(NO_WATCH, [{ id: "p1", name: "zsh · work", agent: agent({ status: "waiting", reason: "permission", tool: "Bash" }), viewed: false, front: false }], { waiting: true, done: true });
    const [alert] = alerts;
    const [waiting] = acts;
    const [trigger] = waiting?.triggers ?? [];
    if (!alert || !waiting || !trigger) throw new Error("No alert, or no activity for it");
    const ev = { source: "app" as const, name: alert.name, data: alert.data };
    expect(acts.filter((a) => a.triggers.some((x) => ta.matches(x, ev))).map((a) => a.id)).toEqual(["agent-waiting"]);
    const card = ta.render(waiting, trigger, ev.data, 10_000, "high");
    expect(card.title).toBe("Claude Code needs you");
    expect(card.subtitle).toBe("zsh · work");
    expect(card.proactive).toMatchObject({ privacy: "private" });
    expect(JSON.stringify(card)).toContain("Permission needed: Bash");
  });
  it("needing you outranks finishing", () => {
    expect(acts.map((a) => a.priority)).toEqual(["high", "high", "normal"]);
  });
});

describe("settings and what a new session is started with", () => {
  it("shell integration, recognition and both notifications are on unless turned off", () => {
    expect(readSettings(undefined)).toMatchObject({ shellIntegration: true, agentDetect: true, agentNotifyWaiting: true, agentNotifyDone: true });
    expect(readSettings({ shellIntegration: false, agentDetect: false, agentNotifyWaiting: false, agentNotifyDone: false })).toMatchObject({ shellIntegration: false, agentDetect: false, agentNotifyWaiting: false, agentNotifyDone: false });
    expect(readSettings({ shellIntegration: "no", agentDetect: 0 })).toMatchObject({ shellIntegration: DEFAULTS.shellIntegration, agentDetect: DEFAULTS.agentDetect });
  });
  it("spawn says whether to integrate, on or off, and sends the person's own agent commands only when there are some", () => {
    expect(spawnArgs(DEFAULT_PROFILE, { cols: 80, rows: 24, shellIntegration: true })).toEqual({ cols: 80, rows: 24, shellIntegration: true });
    expect(spawnArgs(DEFAULT_PROFILE, { cols: 80, rows: 24, shellIntegration: false, agentPatterns: [] })).toEqual({ cols: 80, rows: 24, shellIntegration: false });
    expect(spawnArgs(DEFAULT_PROFILE, { cols: 80, rows: 24, shellIntegration: true, agentPatterns: [{ pattern: "^bot ", agent: "codex" }, { pattern: "^x$", agent: null }] }))
      .toEqual({ cols: 80, rows: 24, shellIntegration: true, agentPatterns: [{ pattern: "^bot ", agent: "codex" }, { pattern: "^x$", agent: null }] });
    expect(spawnArgs(DEFAULT_PROFILE, { cols: 80, rows: 24 })).toEqual({ cols: 80, rows: 24 });
  });
});

describe("the tab's agent", () => {
  const pane = (extra: Record<string, unknown>, unseen = false) => ({ agent: agent(extra), unseen });
  it("is none without an agent", () => {
    expect(tabAgent([])).toBeNull();
    expect(tabAgent([{ agent: null, unseen: false }, { agent: undefined, unseen: true }])).toBeNull();
  });
  it("carries the status, its accessible name and a tooltip naming what is waited on", () => {
    expect(tabAgent([pane({ status: "waiting", reason: "permission", tool: "Bash", detail: "rm -rf build" })])).toMatchObject({ status: "waiting", text: "Claude Code is waiting for permission: Bash", tip: "Claude Code is waiting for permission: Bash · rm -rf build" });
  });
  it("in a tab with several panes, the agent that most needs the person wins", () => {
    const of = (...s: [string, boolean?][]) => tabAgent(s.map(([status, unseen]) => pane({ status }, unseen)))?.status;
    expect(of(["working"], ["waiting"])).toBe("waiting");
    expect(of(["working"], ["failed"], ["done", true])).toBe("failed");
    expect(of(["done", true], ["working"])).toBe("working");
    expect(of(["cancelled"], ["done", true])).toBe("done");
    expect(of(["done", false], ["cancelled"])).toBe("cancelled");
    expect(of(["done", false])).toBe("idle");
  });
});
