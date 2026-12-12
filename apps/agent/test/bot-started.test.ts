// What a bot has started elsewhere (item F): the pieces of work its runs began (sub-tasks, parallel children,
// background helpers, work handed to another bot), each in a state its records can prove. Nothing reads as running
// unless its own record and its starter's both say so.
import { describe, expect, it } from "vitest";
import type { ChildJob, FanoutChild, Run, Step } from "../src/core/types";
import { botStanding, botStateLine } from "../src/ui/bot";
import { pieceState, runCameFrom, type StartedRun, startedLine, starterLive, startedWork } from "../src/ui/bots/startedWork";

const NOW = 1_000_000;
const step = (extra: Partial<Step>): Step => ({ id: "st1", kind: "tool", title: "Look into the logs", status: "running", startedAt: NOW - 5000, ...extra }) as Step;
const run = (extra: Partial<Run>): Run => ({ id: "r1", conversationId: "bot1", title: "Tidy", status: "running", startedAt: NOW - 9000, steps: [], origin: "ui", ...extra }) as unknown as Run;
const kid = (extra: Partial<FanoutChild>): FanoutChild => ({ id: "k1", subRunId: "sub_k1", task: "Check the east region", status: "running", startedAt: NOW - 4000, ...extra });
const job = (extra: Partial<ChildJob>): ChildJob => ({ id: "j1", parentRunId: "r1", runId: "sub_j1", state: "running", startedAt: NOW - 3000, delivered: false, ...extra }) as ChildJob;
const handed = (extra: Partial<StartedRun>): StartedRun => ({ id: "h1", conversationId: "bot2", title: "Write the summary", status: "running", startedAt: NOW - 2000, beatAt: NOW - 1000, ...extra });
const convs = [{ id: "bot1", title: "Scout", bot: true }, { id: "bot2", title: "Relay", bot: true }];
const view = (runs: Run[], extra: { live?: string; started?: StartedRun[] } = {}) => ({
  sessions: extra.live ? { bot1: { running: true, runId: extra.live } } : {},
  runs: Object.fromEntries(runs.map((r) => [r.id, r])),
  botStarted: extra.started ? { bot1: extra.started } : undefined,
  convs,
}) as unknown as Parameters<typeof startedWork>[0];
const conv = { id: "bot1", lastRunId: "r1" };

describe("pieceState", () => {
  it("is running only while its starter is live and the step that began it is still open", () => {
    expect(pieceState(true, "running", "running")).toBe("running");
    expect(pieceState(true, "running", undefined)).toBe("running");
    expect(pieceState(true, "waiting", "waiting")).toBe("waiting");
  });

  it("takes the piece's own ending over anything else", () => {
    expect(pieceState(true, "running", "done")).toBe("done");
    expect(pieceState(false, "running", "error")).toBe("failed");
    expect(pieceState(true, "running", "stopped")).toBe("stopped");
    expect(pieceState(true, "running", "interrupted")).toBe("interrupted");
  });

  it("takes the step's last word when the piece's record still says running", () => {
    expect(pieceState(false, "ok", "running")).toBe("done");
    expect(pieceState(true, "error", "running")).toBe("failed");
    expect(pieceState(true, "denied", undefined)).toBe("stopped");
  });

  it("is lost, never running, when the starter has ended and nothing recorded how the piece ended", () => {
    expect(pieceState(false, "running", "running")).toBe("lost");
    expect(pieceState(false, "running", undefined)).toBe("lost");
    expect(pieceState(false, undefined, "waiting")).toBe("lost");
  });
});

describe("startedWork", () => {
  it("lists a sub-task of the live run with who is doing it and the run to open", () => {
    const parent = run({ steps: [step({ subRunId: "sub_1", subBotId: "bot2", subBotTitle: "Relay", virtual: "handoff" })] });
    const pieces = startedWork(view([parent, run({ id: "sub_1", status: "running", parentRunId: "r1", startedAt: NOW - 5000 })], { live: "r1" }), conv, NOW);
    expect(pieces).toEqual([{ id: "st1", kind: "hand-off", title: "Look into the logs", who: "Relay", botId: "bot2", state: "running", startedAt: NOW - 5000, endedAt: undefined, runId: "sub_1" }]);
  });

  it("keeps recovered work waiting or running while its remote owner still reports", () => {
    const parent = run({
      status: "waiting",
      resume: { heartbeatAt: NOW - 1000 } as Run["resume"],
      steps: [step({ status: "waiting", subRunId: "sub_1" }), step({ id: "st2", children: [kid({})] })],
      childJobs: [job({})],
    });
    const remote = view([parent]);
    expect(startedWork(remote, conv, NOW).map((p) => p.state)).toEqual(["waiting", "running", "running"]);
    expect(startedWork(remote, conv, NOW + 60_000).map((p) => p.state)).toEqual(["lost", "lost", "lost"]);
  });

  it("names a sub-task with no bot by its role, and leaves the doer out when there is none", () => {
    const parent = run({ steps: [step({ subRunId: "sub_1", subRole: "researcher" }), step({ id: "st2", subRunId: "sub_2" })] });
    const pieces = startedWork(view([parent], { live: "r1" }), conv, NOW);
    expect(pieces.map((p) => [p.kind, p.who])).toEqual([["sub-task", "researcher"], ["sub-task", undefined]]);
  });

  it("lists each child of a parallel step under its own task", () => {
    const parent = run({ steps: [step({ children: [kid({}), kid({ id: "k2", subRunId: "sub_k2", task: "Check the west region", status: "done", endedAt: NOW - 100, role: "analyst" })] })] });
    const pieces = startedWork(view([parent], { live: "r1" }), conv, NOW);
    expect(pieces.map((p) => [p.title, p.state, p.who, p.runId])).toEqual([
      ["Check the east region", "running", undefined, "sub_k1"],
      ["Check the west region", "done", "analyst", "sub_k2"],
    ]);
  });

  it("does not call a piece running once the run that started it has ended", () => {
    const parent = run({ status: "stopped", steps: [step({ subRunId: "sub_1" }), step({ id: "st2", children: [kid({})] })], childJobs: [job({})] });
    const pieces = startedWork(view([parent, run({ id: "sub_1", status: "running", parentRunId: "r1" })]), conv, NOW);
    expect(pieces.map((p) => p.state)).toEqual(["lost", "lost", "lost"]);
  });

  it("lists a background helper as running only under a live run, and says how it ended", () => {
    const live = startedWork(view([run({ childJobs: [job({}), job({ id: "j2", runId: "sub_j2", state: "error", endedAt: NOW - 10 })] })], { live: "r1" }), conv, NOW);
    expect(live.map((p) => [p.kind, p.title, p.state, p.runId])).toEqual([["helper", "Background helper", "running", "sub_j1"], ["helper", "Background helper", "failed", "sub_j2"]]);
  });

  it("lists the work handed to another bot under that bot's name, newest first after the run's own pieces", () => {
    const pieces = startedWork(view([], { started: [handed({ id: "h0", status: "error", startedAt: NOW - 9000, endedAt: NOW - 8000 }), handed({})] }), conv, NOW);
    expect(pieces.map((p) => [p.id, p.kind, p.who, p.botId, p.state, p.runId])).toEqual([
      ["h1", "hand-off", "Relay", "bot2", "running", "h1"],
      ["h0", "hand-off", "Relay", "bot2", "failed", "h0"],
    ]);
  });

  it("calls handed-over work lost when its record says running but its owner stopped reporting", () => {
    const pieces = startedWork(view([], { started: [handed({ beatAt: NOW - 31_000 }), handed({ id: "h2", status: "waiting", beatAt: undefined })] }), conv, NOW);
    expect(pieces.map((p) => p.state)).toEqual(["lost", "waiting"]);
  });

  it("is empty for a bot that started nothing", () => {
    expect(startedWork(view([run({ steps: [step({})] })], { live: "r1" }), conv, NOW)).toEqual([]);
    expect(startedWork(view([]), { id: "bot1" }, NOW)).toEqual([]);
  });

  it("says each piece's state in words", () => {
    const words = (state: Parameters<typeof startedLine>[0]["state"]) => startedLine({ state });
    expect([words("running"), words("waiting"), words("done"), words("failed"), words("stopped"), words("interrupted"), words("lost")]).toEqual([
      "Running", "Waiting", "Done", "Failed", "Stopped", "Interrupted", "Lost: the run that started it ended before it reported back",
    ]);
  });
});

describe("a bot with work running elsewhere", () => {
  const bot = { id: "bot1", lastStatus: "done" as const, lastRunId: "r1" };

  it("reads as working, with the count in its line, while its own turn is idle", () => {
    const three = view([], { started: [handed({}), handed({ id: "h2" }), handed({ id: "h3", status: "waiting" })] });
    expect(botStanding(three, bot, NOW)).toEqual({ state: "working", why: "elsewhere", count: 3 });
    expect(botStateLine(botStanding(three, bot, NOW))).toBe("3 tasks running");
    expect(botStateLine(botStanding(view([], { started: [handed({})] }), bot, NOW))).toBe("1 task running");
  });

  it("does not count what has ended or been lost", () => {
    const none = view([], { started: [handed({ status: "done" }), handed({ id: "h2", beatAt: NOW - 60_000 })] });
    expect(botStanding(none, bot, NOW)).toEqual({ state: "idle", why: "ready" });
  });

  it("still says trouble first", () => {
    const st = botStanding(view([], { started: [handed({})] }), { ...bot, botHealth: { circuitOpen: true } as never }, NOW);
    expect(st.state).toBe("trouble");
  });
});

describe("starterLive", () => {
  const view = (sessions: Record<string, unknown> = {}) => ({ sessions }) as unknown as Parameters<typeof starterLive>[0];
  const starter = (o: Partial<Run> = {}) => ({ id: "r1", conversationId: "bot1", status: "running", ...o }) as Run;

  it("is live while a chat of this view is running it", () => {
    expect(starterLive(view({ bot1: { running: true, runId: "r1" } }), starter(), NOW)).toBe(true);
    expect(starterLive(view({ bot1: { running: true, runId: "other" } }), starter(), NOW)).toBe(false);
  });

  it("is live on its owner's recent report, and not once the report is older than the owner timeout", () => {
    expect(starterLive(view(), starter({ resume: { heartbeatAt: NOW - 1000 } as Run["resume"] }), NOW)).toBe(true);
    expect(starterLive(view(), starter({ resume: { heartbeatAt: NOW - 31_000 } as Run["resume"] }), NOW)).toBe(false);
  });

  it("is not live on a record that only says running, on one that ended, or with no record", () => {
    expect(starterLive(view(), starter(), NOW)).toBe(false);
    expect(starterLive(view({ bot1: { running: true, runId: "r1" } }), starter({ status: "done" }), NOW)).toBe(false);
    expect(starterLive(view(), undefined, NOW)).toBe(false);
  });
});

describe("runCameFrom", () => {
  const convs = [{ id: "bot1", title: "Scout", bot: true }, { id: "plain", title: "Notes" }, { id: "bot2", title: "  ", bot: true }];

  it("leads a handed-over run back to the bot that handed it over", () => {
    expect(runCameFrom({ triggerSource: "handoff:bot1" }, convs)).toEqual({ words: "Handed over by Scout", botId: "bot1" });
    expect(runCameFrom({ triggerSource: "handoff:bot2" }, convs)).toEqual({ words: "Handed over by another bot", botId: "bot2" });
  });

  it("offers no way back when the bot that handed it over is not one this view lists", () => {
    expect(runCameFrom({ triggerSource: "handoff:gone" }, convs)).toBeUndefined();
    expect(runCameFrom({ triggerSource: "handoff:plain" }, convs)).toBeUndefined();
  });

  it("leads a piece of a bot's run to that bot, and a piece of any other run to the run", () => {
    expect(runCameFrom({ parentRunId: "r1", rootConversationId: "bot1" }, convs)).toEqual({ words: "Started by Scout", botId: "bot1" });
    expect(runCameFrom({ parentRunId: "r1", rootConversationId: "plain" }, convs)).toEqual({ words: "Started by another run", runId: "r1" });
    expect(runCameFrom({ parentRunId: "r1" }, convs)).toEqual({ words: "Started by another run", runId: "r1" });
  });

  it("has nowhere to lead for a run a person, a trigger or another app started", () => {
    expect(runCameFrom({}, convs)).toBeUndefined();
    expect(runCameFrom({ triggerSource: "trigger:t1" }, convs)).toBeUndefined();
    expect(runCameFrom({ triggerSource: "schedule" }, convs)).toBeUndefined();
  });
});
