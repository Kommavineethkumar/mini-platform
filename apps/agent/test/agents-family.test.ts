// A run's family (src/ui/agents/family.ts): every sub-agent a run started, as a tree, each in a state the records prove.
import { describe, expect, it } from "vitest";
import type { Run, Step } from "../src/core/types";
import {
  AGENT_STATE_WORD, agentGoing, agentName, botOfRole, elapsedWords, familyCounts, familyLine, familyUnloaded, flatFamily, roleName, runFamily, sortFamily,
  type AgentNode, type FamilyView,
} from "../src/ui/agents/family";

const NOW = 1_000_000;
const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv", title: `Title of ${id}`, prompt: "p", status: "done", startedAt: 1000, endedAt: 4000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
/** A run its owner reported on just now: the only proof that it is being driven. */
const live = (id: string, o: Partial<Run> = {}): Run => run(id, { status: "running", endedAt: undefined, resume: { heartbeatAt: NOW } as Run["resume"], ...o });
const tool = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", title: `Step ${id}`, status: "ok", startedAt: 2000, endedAt: 3000, ...o } as Step);
const view = (runs: Run[], convs: FamilyView["convs"] = []): FamilyView => ({ sessions: {}, runs: Object.fromEntries(runs.map((r) => [r.id, r])), convs });
const node = (o: Partial<AgentNode>): AgentNode => ({ id: "n", kind: "sub-task", name: "Sub-agent", task: "t", state: "done", startedAt: 0, depth: 1, children: [], ...o });

describe("runFamily", () => {
  it("is empty without a run, and for a run that started no one", () => {
    expect(runFamily(view([]), undefined, NOW)).toEqual([]);
    expect(runFamily(view([]), run("r", { steps: [tool("a")] }), NOW)).toEqual([]);
  });

  it("reads a single delegate: its role's name, the task, its run's model, steps, tokens and report", () => {
    const sub = run("sub", { title: "Look into the logs", model: "deep", parentRunId: "r", steps: [tool("x"), tool("y"), { ...tool("m"), kind: "model" } as Step], segments: [{ type: "text", text: "Found\nthe cause." }], tokens: { inputTokens: 900, outputTokens: 100 } });
    const root = run("r", { steps: [tool("st", { virtual: "delegate", subRunId: "sub", subRole: "researcher" } as Partial<Step>)] });
    const [n, ...rest] = runFamily(view([root, sub]), root, NOW);
    expect(rest).toEqual([]);
    expect(n).toMatchObject({ id: "st", kind: "sub-task", name: "Researcher", role: "researcher", task: "Look into the logs", model: "deep", state: "done", runId: "sub", steps: 2, tokens: 1000, preview: "Found the cause.", depth: 1, children: [] });
    expect(n!.botId).toBeUndefined();
  });

  it("names a delegate to a bot by the bot, never by its raw role", () => {
    const root = run("r", { steps: [tool("st", { virtual: "delegate", subRunId: "sub", subRole: "bot:conv_9" } as Partial<Step>), tool("ho", { virtual: "handoff", subRunId: "sub2", subBotId: "conv_9", subBotTitle: " Scout " } as Partial<Step>)] });
    const [a, b] = runFamily(view([root], [{ id: "conv_9", title: "Scout", bot: true }]), root, NOW);
    expect(a).toMatchObject({ name: "Scout", botId: "conv_9", kind: "sub-task" });
    expect(b).toMatchObject({ name: "Scout", botId: "conv_9", kind: "hand-off" });
    // A bot this view does not list is still not named by its id.
    const [c] = runFamily(view([root]), root, NOW);
    expect(c!.name).toBe("Sub-agent");
    expect(c!.botId).toBe("conv_9");
  });

  it("reads a fan-out: one piece per child, each in its own state, with what it is doing or what it reported", () => {
    const root = live("r", { steps: [tool("f", { status: "running", endedAt: undefined, children: [
      { id: "k1", subRunId: "s1", task: "Look up A", role: "explore", model: "fast", status: "done", summary: "A is fine.", tokens: { inputTokens: 1200, outputTokens: 300 }, startedAt: 1000, endedAt: 3500 },
      { id: "k2", subRunId: "s2", task: "Look up B", status: "error", summary: "The model went away", startedAt: 1000, endedAt: 2000 },
      { id: "k3", subRunId: "s3", task: "Look up C", status: "running", lastAction: "Reading c.ts", startedAt: 1500 },
      { id: "k4", subRunId: "s4", task: "Look up D", status: "waiting", startedAt: 1500 },
    ] } as Partial<Step>)] });
    const kids = runFamily(view([root]), root, NOW);
    expect(kids.map((k) => [k.id, k.name, k.state, k.preview])).toEqual([
      ["k1", "Explore", "done", "A is fine."],
      ["k2", "Sub-agent", "failed", "The model went away"],
      ["k3", "Sub-agent", "running", "Reading c.ts"],
      ["k4", "Sub-agent", "waiting", undefined],
    ]);
    expect(kids[0]).toMatchObject({ model: "fast", tokens: 1500, endedAt: 3500, runId: "s1" });
    expect(familyUnloaded(view([root]), kids)).toEqual(["s1", "s2", "s3", "s4"]);
  });

  it("lists a background helper by what it is, in its job's state", () => {
    const helper = run("h1", { title: "Index the repo", model: "fast", steps: [tool("x")] });
    const jobs: NonNullable<Run["childJobs"]> = [
      { id: "j1", parentRunId: "r", runId: "h1", state: "done", startedAt: 1, endedAt: 2, delivered: true },
      { id: "j2", parentRunId: "r", runId: "h2", state: "error", startedAt: 1, endedAt: 2, delivered: false },
      { id: "j3", parentRunId: "r", runId: "h3", state: "running", startedAt: 1, delivered: false },
    ];
    const root = live("r", { childJobs: jobs });
    const got = runFamily(view([root, helper]), root, NOW);
    expect(got.map((n) => [n.kind, n.name, n.task, n.state])).toEqual([
      ["helper", "Background helper", "Index the repo", "done"],
      ["helper", "Background helper", "Background helper", "failed"],
      ["helper", "Background helper", "Background helper", "running"],
    ]);
    expect(got[0]).toMatchObject({ model: "fast", steps: 1, runId: "h1" });
  });

  it("nests what a sub-agent started under it, one level deeper", () => {
    const grand = run("g", { title: "Read the config", parentRunId: "sub" });
    const sub = run("sub", { title: "Look into the logs", parentRunId: "r", steps: [tool("inner", { virtual: "delegate", subRunId: "g", subRole: "explore" } as Partial<Step>)] });
    const root = run("r", { steps: [tool("st", { virtual: "delegate", subRunId: "sub", subRole: "worker" } as Partial<Step>)] });
    const tree = runFamily(view([root, sub, grand]), root, NOW);
    expect(tree).toHaveLength(1);
    expect(tree[0]!.children.map((n) => [n.id, n.name, n.task, n.depth])).toEqual([["inner", "Explore", "Read the config", 2]]);
    expect(flatFamily(tree).map((n) => n.id)).toEqual(["st", "inner"]);
    expect(familyUnloaded(view([root, sub]), runFamily(view([root, sub]), root, NOW))).toEqual(["g"]);
  });

  it("calls a piece lost, not working, when the run that started it is no longer driven", () => {
    const sub = run("sub", { status: "running", endedAt: undefined, parentRunId: "r" });
    const steps = [tool("st", { status: "running", endedAt: undefined, virtual: "delegate", subRunId: "sub" } as Partial<Step>)];
    const dead = run("r", { status: "running", endedAt: undefined, resume: { heartbeatAt: 1 } as Run["resume"], steps, childJobs: [{ id: "j", parentRunId: "r", runId: "h", state: "running", startedAt: 1, delivered: false }] });
    expect(runFamily(view([dead, sub]), dead, NOW).map((n) => n.state)).toEqual(["lost", "lost"]);
    const going = live("r", { steps });
    expect(runFamily(view([going, sub]), going, NOW).map((n) => n.state)).toEqual(["running"]);
    expect(agentGoing({ state: "lost" })).toBe(false);
    expect(AGENT_STATE_WORD.lost).toBe("Lost");
  });
});

describe("names", () => {
  it("roleName gives a built-in role its label, a file role its own id, and nothing for a bot role", () => {
    expect(roleName("explore")).toBe("Explore");
    expect(roleName("critic")).toBe("critic");
    expect(roleName("bot:conv_1")).toBeUndefined();
    expect(roleName(undefined)).toBeUndefined();
    expect(roleName("  ")).toBeUndefined();
  });

  it("botOfRole reads the bot from the step's record first, then from a bot role", () => {
    expect(botOfRole("bot:conv_1")).toBe("conv_1");
    expect(botOfRole("bot:conv_1", "conv_2")).toBe("conv_2");
    expect(botOfRole("explore")).toBeUndefined();
  });

  it("agentName never shows a raw bot role", () => {
    const convs = [{ id: "conv_1", title: "Relay", bot: true }];
    expect(agentName(convs, "bot:conv_1")).toBe("Relay");
    expect(agentName([], "bot:conv_1")).toBe("Sub-agent");
    expect(agentName(convs, "reviewer")).toBe("Reviewer");
    expect(agentName(convs, undefined, "conv_x", "Scout")).toBe("Scout");
  });
});

describe("counts, order and time", () => {
  const tree = [
    node({ id: "a", state: "done" }),
    node({ id: "b", state: "done", children: [node({ id: "b1", state: "running", depth: 2 }), node({ id: "b2", state: "failed", depth: 2 })] }),
    node({ id: "c", state: "waiting" }),
    node({ id: "d", state: "lost" }),
    node({ id: "e", state: "stopped" }),
  ];

  it("counts the whole tree and says it in a line", () => {
    const counts = familyCounts(tree);
    expect(counts).toEqual({ total: 7, going: 2, done: 2, failed: 2, other: 1 });
    expect(familyLine(counts)).toBe("2 working · 2 done · 2 failed · 1 stopped");
    expect(familyLine(familyCounts([node({ state: "done" })]))).toBe("1 done");
    expect(familyLine(familyCounts([]))).toBe("");
  });

  it("puts going pieces first, a parent counting as going while anything under it is, and keeps the rest in order", () => {
    const sorted = sortFamily(tree);
    expect(sorted.map((n) => n.id)).toEqual(["b", "c", "a", "d", "e"]);
    expect(sorted[0]!.children.map((n) => n.id)).toEqual(["b1", "b2"]);
    expect(tree.map((n) => n.id)).toEqual(["a", "b", "c", "d", "e"]); // the input is left alone
  });

  it("elapsedWords is compact", () => {
    expect(elapsedWords(-5)).toBe("0s");
    expect(elapsedWords(42_900)).toBe("42s");
    expect(elapsedWords(187_000)).toBe("3m 07s");
    expect(elapsedWords(3_900_000)).toBe("1h 05m");
  });
});
