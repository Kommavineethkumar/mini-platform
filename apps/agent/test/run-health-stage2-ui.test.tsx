// @vitest-environment happy-dom
// Run health stage 2 gates, end to end: the real engine, store, HealthActions and components, with a fake `mini`.
// Marker for `bad` only, an Issue on 2 of the last 5, one vocabulary for Fleet, Bot Studio and the Inspector, the switch, the sweep, Clear.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotRuntimeState } from "../src/core/bot-engine";
import type { IssueChange } from "../src/core/run-health-issues";
import { ISSUES_KEY, RING_KEY, readIssues, runStampKey, stampRun } from "../src/core/run-health-store";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";
import { botHealth, botStanding } from "../src/ui/bot";
import { fleetTone } from "../src/ui/bots/Fleet";
import { botHealthTone } from "../src/ui/BotStudio";
import type { Controller } from "../src/ui/controller";
import { HealthActions } from "../src/ui/controllerHealth";
import { Inspector } from "../src/ui/Inspector";
import { IssuesTab } from "../src/ui/IssuesTab";
import { RunBody } from "../src/ui/parts";
import type { UiState } from "../src/ui/uiState";

const TOOL = "web.fetch.v1";
const SECRET = "SECRET-do-not-store";
const TITLE = `${TOOL} keeps failing inside a run`;
const OFF = "Run health is off. Turn it on in Settings.";

const chat = { id: "c1", title: SECRET, titleSet: true, createdAt: 1, updatedAt: 2, items: [], history: [] } as unknown as Conversation;
const run = (id: string, o: object = {}): Run =>
  ({
    id, conversationId: "c1", title: SECRET, prompt: SECRET, startedAt: 1000, endedAt: 2000, status: "done", mode: "ask", research: false, maxSteps: 25,
    // A text segment on purpose: a done run with no tool step and no text is an `empty_answer`, which would make a "clean" run bad.
    segments: [{ type: "text", text: "Done." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", steps: [], ...o,
  }) as unknown as Run;
// Each step has its own input: three equal calls would also be a `no_progress_loop`, a second bad hit.
const errorStep = (n: number) => ({ id: `s${n}`, kind: "tool", action: TOOL, input: { n }, title: SECRET, error: SECRET, status: "error" });
const badRun = (id: string, startedAt = 1000): Run => run(id, { startedAt, endedAt: startedAt + 1000, steps: [1, 2, 3].map(errorStep) });

function harness() {
  const kv = new MemoryKv();
  const store = new AgentStore(kv);
  const state: Partial<UiState> = {};
  const flags = { on: true, now: 10_000 };
  const h = new HealthActions({
    store, kv, now: () => flags.now, getState: () => state as UiState, set: (p) => { Object.assign(state, p); }, on: () => flags.on, isDisposed: () => false,
  });
  const c = {
    healthOn: () => h.enabled(), runNotice: (r: Run) => h.runNotice(r), loadIssues: () => h.loadIssues(),
    changeIssue: (fp: string, ch: IssueChange) => h.changeIssue(fp, ch), clearHealthData: () => h.clearData(),
    toggleInspector: vi.fn(), state: { actions: [], runs: {}, sessions: {} }, subscribeRun: () => () => {}, mini: { context: {} },
  } as unknown as Controller;
  return { kv, store, state, flags, h, c };
}
type Harness = ReturnType<typeof harness>;

let x: Harness;
let root: HTMLElement;
beforeEach(async () => {
  x = harness();
  await x.store.saveConversation(chat);
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

const settle = async () => {
  for (let i = 0; i < 2; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const stampIt = async (r: Run) => {
  await x.store.saveRun(r);
  await stampRun(x.store, x.kv, r, { now: () => x.flags.now });
  return r;
};
const showRun = async (r: Run) => {
  await act(() => render(null, root)); // a fresh mount, so the run asks for its notice again
  await act(() => render(<RunBody run={r} c={x.c} compact={false} />, root));
  await settle();
};
const issuesState = () => ({ ...x.state, actions: [], convs: [] }) as unknown as UiState;
const showIssues = async () => {
  await act(() => render(null, root)); // a fresh mount, so the tab loads the list again
  await act(() => render(<IssuesTab c={x.c} s={issuesState()} />, root));
  await settle();
  await act(() => render(<IssuesTab c={x.c} s={issuesState()} />, root)); // the list the load put in the state
};
const showInspector = async () => {
  const s = { ...issuesState(), inspectorOpen: true, inspectorTab: "issues", conv: chat, session: { running: false }, runs: {} } as unknown as UiState;
  await act(() => render(<Inspector c={x.c} s={s} />, root));
  await settle();
  await act(() => render(<Inspector c={x.c} s={{ ...s, ...x.state } as UiState} />, root));
};
const button = (name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`Missing button: ${name}`);
  await act(async () => { b.click(); });
  await settle();
};
const marker = () => root.querySelector(".noticed")?.textContent ?? null;
const headings = () => [...root.querySelectorAll("h3")].map((h) => h.textContent);
const choose = async (name: string) => { await press(`${name}: ${TITLE}`); await showIssues(); };
const stampReads = (spy: { mock: { calls: unknown[][] } }, id: string) => spy.mock.calls.filter(([k]) => k === runStampKey(id)).length;

describe("gate 1: the marker is for bad runs only", () => {
  it("shows for a bad run and a run that stopped at its limit, never for a clean, stopped, waiting, running or interrupted one", async () => {
    await showRun(await stampIt(badRun("bad")));
    expect(marker()).toContain("Noticed: a tool failed 3 times in this run.");

    await showRun(await stampIt(run("clean")));
    expect(marker()).toBeNull();
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Details")).toBe(false);

    // The person stopped it: not a signal, even with failed steps in it.
    await showRun(await stampIt(run("person", { status: "stopped", reason: "stopped", steps: [1, 2, 3].map(errorStep) })));
    expect(marker()).toBeNull();

    // A run that stopped itself at a limit is `stopped_by_limit`, a bad signal.
    await showRun(await stampIt(run("limit", { status: "stopped", reason: "max_steps" })));
    expect(marker()).toContain("Noticed: it hit its step limit.");

    const spy = vi.spyOn(x.kv, "get");
    for (const status of ["waiting", "running", "interrupted"]) {
      const live = run(`live-${status}`, { status, endedAt: undefined, steps: [1, 2, 3].map(errorStep) });
      await x.store.saveRun(live);
      await stampRun(x.store, x.kv, badRun(`live-${status}`)); // a stamp that exists is still not read for a run that is not finished
      spy.mockClear();
      await showRun(live);
      expect(marker(), status).toBeNull();
      expect(stampReads(spy, `live-${status}`), status).toBe(0);
    }
  });
});

describe("gate 2: an Issue opens on 2 of the last 5", () => {
  it("opens on the second bad run, with the Issue's facts and a way to it from Details", async () => {
    await stampIt(badRun("r1", 1000));
    expect((await readIssues(x.kv)).issues).toHaveLength(0);
    await showIssues();
    expect(root.textContent).toContain("No issues.");

    const r2 = await stampIt(badRun("r2", 2000));
    expect((await readIssues(x.kv)).issues).toHaveLength(1);
    await showIssues();
    expect(headings()).toEqual(["Open · 1"]);
    for (const s of [TITLE, "In chats", "Seen 2 times"]) expect(root.textContent).toContain(s);

    await showRun(r2);
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Details")?.click(); });
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "See it in Issues")?.click(); });
    expect(x.c.toggleInspector).toHaveBeenCalledWith(true, "issues");
  });
});

describe("the person's choices survive more runs", () => {
  it("mutes, brings back, resolves, comes back on new bad runs, and is told it is not a problem", async () => {
    await stampIt(badRun("r1", 1000));
    const r2 = await stampIt(badRun("r2", 2000));
    await showIssues();

    await choose("Mute");
    expect(headings()).toEqual(["Muted · 1"]);
    await showRun(r2);
    expect(marker()).toBeNull(); // its only bad hit is the muted Issue's
    await showIssues();
    await choose("Bring back");
    expect(headings()).toEqual(["Open · 1"]);
    await showRun(r2);
    expect(marker()).toContain("Noticed:");

    await showIssues();
    await choose("Resolve");
    expect(headings()).toEqual(["Resolved · 1"]);
    expect(root.textContent).toContain("Resolved by you");

    x.flags.now = 30_000;
    await stampIt(badRun("r3", 20_000));
    await stampIt(badRun("r4", 21_000));
    await showIssues();
    // Four bad runs in a row also open the cross-run Issue beside the in-run one; the first one is the one that came back.
    expect(headings()).toEqual(["Open · 2"]);
    expect(root.textContent).toContain("Came back");

    await choose("Not a problem");
    expect(headings()).toEqual(["Open · 1", "Not a problem · 1"]);
    await showRun(r2);
    expect(marker()).toBeNull();
  });
});

describe("gate 3: one health vocabulary for Fleet, Bot Studio and the Inspector", () => {
  const rt = (o: Partial<BotRuntimeState> = {}) =>
    ({ id: "b1", title: "Scout", role: "", mode: "ask", enabled: true, paused: false, circuitState: "closed", consecutiveFailures: 0, deadLetterCount: 0, triggerCount: 1, lastStatus: "done", updatedAt: 1, ...o }) as BotRuntimeState;
  const view = { sessions: {}, runs: {}, deadLetters: [] } as never;
  const STATES = [
    { name: "circuit open", runtime: rt({ circuitState: "open", paused: true }), row: { id: "b1", lastStatus: "done", botHealth: { circuitOpen: true, consecutiveFailures: 3, totalRuns: 3, successRuns: 0, failedRuns: 3 } }, tone: "danger", label: "Stopped after repeated failures" },
    { name: "last run failed", runtime: rt({ lastStatus: "error" }), row: { id: "b1", lastStatus: "error" }, tone: "danger", label: "Last run failed" },
    { name: "ready", runtime: rt(), row: { id: "b1", lastStatus: "done" }, tone: "ok", label: "Ready" },
  ] as const;
  it.each(STATES)("$name is the same words and tone on every surface", (st) => {
    const expected = { tone: st.tone, label: st.label };
    expect(fleetTone(st.runtime)).toEqual(expected);
    expect(botHealthTone(view, st.row as never)).toEqual(expected);
    expect(botHealth(botStanding(view, st.row as never))).toEqual(expected);
  });
});

describe("the switch", () => {
  it("hides the marker and reads nothing while off, keeps the Issues tab for Clear, and returns the marker when turned back on", async () => {
    const r = await stampIt(badRun("r1"));
    await showRun(r);
    expect(marker()).toContain("Noticed:");

    x.flags.on = false;
    const spy = vi.spyOn(x.kv, "get");
    await showRun(r);
    expect(marker()).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    await showInspector();
    expect(root.textContent).toContain(OFF);
    expect(button("Clear run health data")).toBeDefined();
    expect(x.state.health).toMatchObject({ on: false });

    x.flags.on = true;
    await showRun(r);
    expect(marker()).toContain("Noticed:");
  });
});

describe("the backfill sweep", () => {
  it("stamps a finished run nobody stamped, once", async () => {
    const thrown = badRun("thrown");
    await x.store.saveRun(thrown); // saved by the store only, never stamped
    await showRun(thrown);
    expect(marker()).toBeNull();
    expect(await x.h.sweep()).toBe(1);
    await settle();
    await showRun(thrown);
    expect(marker()).toContain("Noticed:");
    expect(await x.h.sweep()).toBe(0);
  });
});

describe("text-free storage", () => {
  it("keeps none of the runs' titles, prompts or error messages in stamps, the ring or Issues", async () => {
    await stampIt(badRun("r1", 1000));
    await stampIt(badRun("r2", 2000));
    await stampIt(run("r3", { status: "stopped", reason: "max_steps" }));
    const kept = [...x.kv.data.entries()].filter(([k]) => k.startsWith("runstamp:") || k.startsWith("rh:"));
    expect(kept.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(kept)).not.toContain("SECRET");
  });
});

describe("Clear works while the switch is off", () => {
  it("deletes the ring, the Issues and the stamps, and the tab still says health is off", async () => {
    await stampIt(badRun("r1", 1000));
    await stampIt(badRun("r2", 2000));
    expect(x.kv.data.has(ISSUES_KEY)).toBe(true);
    x.flags.on = false;
    await showInspector();
    await press("Clear run health data");
    await press("Clear it");
    expect(x.kv.data.has(RING_KEY)).toBe(false);
    expect(x.kv.data.has(ISSUES_KEY)).toBe(false);
    expect([...x.kv.data.keys()].filter((k) => k.startsWith("runstamp:"))).toEqual([]);
    expect(root.textContent).toContain(OFF);
  });
});
