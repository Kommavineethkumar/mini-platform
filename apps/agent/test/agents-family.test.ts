// A run's family (src/ui/agents/family.ts): every sub-agent a run started, as a tree, each in a state the records prove.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Run, Step } from "../src/core/types";
import {
  AGENT_STATE_WORD, agentDoes, agentElapsedLabel, agentGoing, agentsTabLabel, agentsTabWaiting, agentName, agentStateWord, botOfRole, elapsedWords, familyCounts, familyLine, familyUnloaded, fanoutChildId, fanoutLine, flatFamily, plainLine, roleName, rolePill, runFamily, sortFamily, tookWords, withoutEngineIds,
  type AgentNode, type FamilyView,
} from "../src/ui/agents/family";
import { FACE_STATE, faceState } from "../src/ui/agents/AgentFace";
import { agentElapsed, agentPath, familyRootId } from "../src/ui/agents/view";

const NOW = 1_000_000;
const run = (id: string, o: Partial<Run> = {}): Run => ({
  id, conversationId: "conv", title: `Title of ${id}`, prompt: "p", status: "done", startedAt: 1000, endedAt: 4000, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
/** A run its owner reported on just now: the only proof that it is being driven. */
const live = (id: string, o: Partial<Run> = {}): Run => run(id, { status: "running", endedAt: undefined, resume: { heartbeatAt: NOW } as Run["resume"], ...o });
const tool = (id: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", title: `Step ${id}`, status: "ok", startedAt: 2000, endedAt: 3000, ...o } as Step);
const view = (runs: Run[], convs: FamilyView["convs"] = []): FamilyView => ({ sessions: {}, runs: Object.fromEntries(runs.map((r) => [r.id, r])), convs });
const node = (o: Partial<AgentNode>): AgentNode => ({ id: "n", kind: "sub-task", name: "Helper", task: "t", state: "done", startedAt: 0, depth: 1, children: [], ...o });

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
    expect(n?.botId).toBeUndefined();
  });

  it("gives the task whole, as the step's input recorded it, where the run's title is cut to a line", () => {
    const whole = "List every note and say which ones are still open. Report the titles only.\nKeep it short.";
    const sub = run("sub", { title: "Explore · List every note and say which ones are still open. Report the tit", parentRunId: "r" });
    const root = run("r", { steps: [tool("st", { virtual: "delegate", subRunId: "sub", subRole: "explore", input: { task: `  ${whole} `, mode: "read" } } as Partial<Step>)] });
    expect(runFamily(view([root, sub]), root, NOW)[0]?.task).toBe(whole);
    // An input with no task of its own (a stored reference, another shape) falls back to the title.
    const bare = run("r", { steps: [tool("st", { virtual: "delegate", subRunId: "sub", input: "ref:1" } as Partial<Step>)] });
    expect(runFamily(view([bare, sub]), bare, NOW)[0]?.task).toBe(sub.title);
  });

  it("tells helpers apart by what each does, where the agent said it; a bot keeps its own name", () => {
    const root = live("r", { steps: [
      tool("a", { virtual: "delegate", subRunId: "s1", input: { task: "Open the price list and compare it", title: "Check the prices" } } as Partial<Step>),
      tool("f", { children: [{ id: "k", subRunId: "s2", task: "Read every note", title: "Read the notes", status: "done", startedAt: 1 }, { id: "l", subRunId: "s3", task: "Look", status: "done", startedAt: 1 }] } as Partial<Step>),
      tool("h", { virtual: "handoff", subRunId: "s4", subBotId: "conv_9", subBotTitle: "Scout" } as Partial<Step>),
    ] });
    expect(runFamily(view([root]), root, NOW).map(agentDoes)).toEqual(["Check the prices", "Read the notes", "Helper", "Scout"]);
  });

  it("names a delegate to a bot by the bot, never by its raw role", () => {
    const root = run("r", { steps: [tool("st", { virtual: "delegate", subRunId: "sub", subRole: "bot:conv_9" } as Partial<Step>), tool("ho", { virtual: "handoff", subRunId: "sub2", subBotId: "conv_9", subBotTitle: " Scout " } as Partial<Step>)] });
    const [a, b] = runFamily(view([root], [{ id: "conv_9", title: "Scout", bot: true }]), root, NOW);
    expect(a).toMatchObject({ name: "Scout", botId: "conv_9", kind: "sub-task" });
    expect(b).toMatchObject({ name: "Scout", botId: "conv_9", kind: "hand-off" });
    // A bot this view does not list is still not named by its id.
    const [c] = runFamily(view([root]), root, NOW);
    expect(c?.name).toBe("Helper");
    expect(c?.botId).toBe("conv_9");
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
      ["f:k1", "Explore", "done", "A is fine."],
      ["f:k2", "Helper", "failed", "The model went away"],
      ["f:k3", "Helper", "running", "Reading c.ts"],
      ["f:k4", "Helper", "waiting", undefined],
    ]);
    expect(kids[0]).toMatchObject({ model: "fast", tokens: 1500, endedAt: 3500, runId: "s1" });
    expect(familyUnloaded(view([root]), kids)).toEqual(["s1", "s2", "s3", "s4"]);
  });

  it("gives every piece an id of its own when a run fans out twice, and when a child fans out itself", () => {
    // The model numbers its tasks t1, t2… afresh in every parallel step.
    const kid = (subRunId: string, task: string) => ({ id: "t1", subRunId, task, status: "done" as const, startedAt: 1000, endedAt: 2000 });
    const inner = run("s1", { parentRunId: "r", steps: [tool("f3", { children: [kid("s3", "Third")] } as Partial<Step>)] });
    const root = run("r", { steps: [tool("f1", { children: [kid("s1", "First")] } as Partial<Step>), tool("f2", { children: [kid("s2", "Second")] } as Partial<Step>)] });
    const tree = runFamily(view([root, inner]), root, NOW);
    const ids = flatFamily(tree).map((n) => n.id);
    expect(ids).toEqual(["f1:t1", "f3:t1", "f2:t1"]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(fanoutChildId("f2", "t1")).toBe("f2:t1");
    // Each id opens its own piece, with the pieces above it.
    expect(agentPath(tree, "f2:t1")?.map((n) => n.task)).toEqual(["Second"]);
    expect(agentPath(tree, "f3:t1")?.map((n) => n.task)).toEqual(["First", "Third"]);
    expect(agentPath(tree, "t1")).toBeUndefined();
  });

  it("lists a delegate sent to the background once, as a helper in its job's state", () => {
    // The step closes as soon as the helper is started; the job and the step name the same run.
    const steps = [tool("st", { status: "ok", virtual: "delegate", subRunId: "h1", subRole: "researcher" } as Partial<Step>), tool("st2", { status: "ok", virtual: "delegate", subRunId: "h2" } as Partial<Step>)];
    const jobs: NonNullable<Run["childJobs"]> = [
      { id: "j1", parentRunId: "r", runId: "h1", state: "running", startedAt: 1, delivered: false },
      { id: "j2", parentRunId: "r", runId: "h2", state: "done", startedAt: 1, endedAt: 9000, delivered: true },
      { id: "j3", parentRunId: "r", runId: "h3", state: "done", startedAt: 1, endedAt: 2, delivered: true },
    ];
    const helper = run("h1", { status: "running", endedAt: undefined, parentRunId: "r", title: "Index the repo" });
    const root = live("r", { steps, childJobs: jobs });
    const got = runFamily(view([root, helper]), root, NOW);
    expect(got.map((n) => [n.id, n.kind, n.name, n.state, n.runId])).toEqual([
      ["st", "helper", "Researcher", "running", "h1"],
      ["st2", "helper", "Background helper", "done", "h2"],
      ["j3", "helper", "Background helper", "done", "h3"],
    ]);
    expect(got[1]?.endedAt).toBe(9000);
    expect(familyCounts(got)).toMatchObject({ total: 3, going: 1, done: 2 });
    const alone = live("r", { steps: steps.slice(0, 1), childJobs: jobs.slice(0, 1) });
    expect(familyLine(familyCounts(runFamily(view([alone, helper]), alone, NOW)))).toBe("1 working");
    // Once the run that started it is no longer driven, the helper is lost, still once.
    const dead = run("r", { status: "running", endedAt: undefined, resume: { heartbeatAt: 1 } as Run["resume"], steps: steps.slice(0, 1), childJobs: jobs.slice(0, 1) });
    expect(runFamily(view([dead, helper]), dead, NOW).map((n) => n.state)).toEqual(["lost"]);
  });

  it("tells a sub-agent waiting for the person from a child still queued for a slot", () => {
    const asking = run("sub", { status: "waiting", endedAt: undefined, startedAt: NOW - 42_000, parentRunId: "r", steps: [tool("ask", { status: "waiting", endedAt: undefined })] });
    const begun = run("s2", { status: "waiting", endedAt: undefined, parentRunId: "r", steps: [tool("ask2", { status: "waiting", endedAt: undefined })] });
    const root = live("r", { steps: [
      tool("st", { status: "running", endedAt: undefined, virtual: "delegate", subRunId: "sub" } as Partial<Step>),
      tool("f", { status: "running", endedAt: undefined, children: [
        { id: "t1", subRunId: "", task: "Not begun", status: "waiting", startedAt: NOW - 5000 },
        { id: "t2", subRunId: "s2", task: "Asks you", status: "running", startedAt: NOW - 5000 },
      ] } as Partial<Step>),
    ] });
    const [blocked, queued, child] = runFamily(view([root, asking, begun]), root, NOW);
    expect([blocked?.state, blocked?.queued, queued?.state, queued?.queued, child?.state, child?.queued]).toEqual(["waiting", undefined, "waiting", true, "waiting", undefined]);
    expect([blocked, queued, child].map((n) => n && agentStateWord(n))).toEqual(["Waiting for you", "Queued", "Waiting for you"]);
    // A blocked sub-agent has been going all that time; a queued one has not started the clock.
    expect(blocked && agentElapsed(blocked, NOW)).toBe("42s");
    expect(child && agentElapsed(child, NOW)).toBe("5s");
    expect(queued && agentElapsed(queued, NOW)).toBeUndefined();
    expect(FACE_STATE.waiting).toBe("needs-you");
    expect(AGENT_STATE_WORD.waiting).toBe("Waiting for you");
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
    expect(tree[0]?.children.map((n) => [n.id, n.name, n.task, n.depth])).toEqual([["inner", "Explore", "Read the config", 2]]);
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

describe("the run a card's View points at", () => {
  it("is the run a person started, however deep the card's own run sits", () => {
    const runs = { r: run("r"), sub: run("sub", { parentRunId: "r" }), g: run("g", { parentRunId: "sub" }) };
    expect(familyRootId(runs, "g")).toBe("r");
    expect(familyRootId(runs, "sub")).toBe("r");
    expect(familyRootId(runs, "r")).toBe("r");
    expect(familyRootId(runs, undefined)).toBeUndefined();
    // A loop in bad records ends instead of spinning.
    expect(familyRootId({ a: run("a", { parentRunId: "b" }), b: run("b", { parentRunId: "a" }) }, "a")).toBeDefined();
  });
});

describe("the working pulse", () => {
  it("is scoped to sub-agent surfaces: no rule reaches every running step", () => {
    const css = readFileSync(new URL("../src/ui/agents/agents.css", import.meta.url), "utf8");
    const pulsing = css.split("\n").filter((line) => line.includes(".step.running"));
    expect(pulsing).toHaveLength(3); // the rule, and the two that still it when motion is reduced
    for (const line of pulsing) {
      expect(line).toContain(".ag-agent-steps .step.running .t");
      expect(line.replaceAll(".ag-agent-steps .step.running .t", "")).not.toContain(".step.running");
    }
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
    expect(agentName([], "bot:conv_1")).toBe("Helper");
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
    expect(counts).toMatchObject({ total: 7, going: 2, done: 2, failed: 2, other: 1 });
    expect(familyLine(counts)).toBe("1 waiting for you · 1 working · 2 done · 2 failed · 1 stopped");
    expect(familyLine(familyCounts([node({ state: "done" })]))).toBe("1 done");
    expect(familyLine(familyCounts([]))).toBe("");
  });

  it("puts going pieces first, a parent counting as going while anything under it is, and keeps the rest in order", () => {
    const sorted = sortFamily(tree);
    expect(sorted.map((n) => n.id)).toEqual(["b", "c", "a", "d", "e"]);
    expect(sorted[0]?.children.map((n) => n.id)).toEqual(["b1", "b2"]);
    expect(tree.map((n) => n.id)).toEqual(["a", "b", "c", "d", "e"]); // the input is left alone
  });

  it("elapsedWords is compact", () => {
    expect(elapsedWords(-5)).toBe("0s");
    expect(elapsedWords(42_900)).toBe("42s");
    expect(elapsedWords(187_000)).toBe("3m 07s");
    expect(elapsedWords(3_900_000)).toBe("1h 05m");
  });

  it("tookWords says under a second in words, never 0s", () => {
    expect(tookWords(0)).toBe("under 1s");
    expect(tookWords(999)).toBe("under 1s");
    expect(tookWords(1000)).toBe("1s");
    expect(tookWords(187_000)).toBe("3m 07s");
  });

  it("agentElapsed: a piece that ended within a second took under 1s; one still going counts from 0s", () => {
    expect(agentElapsed({ state: "done", startedAt: 1000, endedAt: 1400 }, 9000)).toBe("under 1s");
    expect(agentElapsed({ state: "done", startedAt: 1000, endedAt: 3500 }, 9000)).toBe("2s");
    expect(agentElapsed({ state: "running", startedAt: 1000 }, 1400)).toBe("0s");
    expect(agentElapsed({ state: "running", startedAt: 1000 }, 43_000)).toBe("42s");
    expect(agentElapsed({ state: "waiting", queued: true, startedAt: 1000 }, 9000)).toBeUndefined();
    expect(agentElapsed({ state: "stopped", startedAt: 1000 }, 9000)).toBeUndefined();
  });

  it("plainLine takes markdown's marks off and gives one line", () => {
    expect(plainLine("One duplicate: **Release checklist** and **Release checklist (copy)** have the same first line.")).toBe("One duplicate: Release checklist and Release checklist (copy) have the same first line.");
    expect(plainLine("1. Merge the two.\n2. Archive the copy.\n3) Turn it into a recipe.")).toBe("Merge the two. Archive the copy. Turn it into a recipe.");
    expect(plainLine("## Findings\n\n- first\n* second\n  + third\n- [x] ticked")).toBe("Findings first second third ticked");
    expect(plainLine("Run `pnpm test` in __the app__, see [the guide](https://example.test/a) and ![a chart](x.png).")).toBe("Run pnpm test in the app, see the guide and a chart.");
    expect(plainLine("```ts\nconst a = 1;\n```\n> quoted ~~old~~ words")).toBe("const a = 1; quoted old words");
    expect(plainLine("  spaced \n\t out  ")).toBe("spaced out");
  });

  it("plainLine takes the number off every item of a list, on its own lines or already joined into one", () => {
    expect(plainLine("1. Merge the two release checklists.\n2. Archive the copy.\n3. Turn the merged checklist into a recipe.")).toBe("Merge the two release checklists. Archive the copy. Turn the merged checklist into a recipe.");
    expect(plainLine("  1) one\n  2) two\n 10. ten")).toBe("one two ten");
    // The engine's summary of a report joins its lines before it is stored: the markers are then inside the line.
    expect(plainLine("1. Merge the two release checklists. 2. Archive the copy. 3. Turn the merged checklist into a recipe.")).toBe("Merge the two release checklists. Archive the copy. Turn the merged checklist into a recipe.");
    // Only the next number in turn is a marker: a number in prose stays.
    expect(plainLine("1. Use version 4. It is stable. 2. Ship it.")).toBe("Use version 4. It is stable. Ship it.");
    expect(plainLine("Found 3. Kept 2. Dropped 1.")).toBe("Found 3. Kept 2. Dropped 1.");
  });

  it("plainLine leaves plain words, sums and names alone", () => {
    expect(plainLine("2 * 3 - 1 is 5, in snake_case_name and file__name.")).toBe("2 * 3 - 1 is 5, in snake_case_name and file__name.");
    expect(plainLine("Version 1.5 costs #3 of 4")).toBe("Version 1.5 costs #3 of 4");
    expect(plainLine(undefined)).toBe("");
    expect(plainLine("  ")).toBe("");
  });

  it("a helper that failed says why in plain words, not the service's page", () => {
    const root = run("r", { steps: [tool("st", { virtual: "delegate", subRunId: "sub", status: "error", error: "Failed: <html><title>502 Bad Gateway</title></html>" })] });
    const [n] = runFamily(view([root]), root, NOW);
    expect(n?.preview).toMatch(/^The AI service is busy right now/);
  });

  it("a preview in the family is plain words", () => {
    const root = run("r", { steps: [tool("st", { virtual: "delegate", subRunId: "sub", subRole: "reviewer", output: { report: "**Keep** the older one.\n\n- `a.md`" } } as Partial<Step>)] });
    const [n] = runFamily(view([root]), root, NOW);
    expect(n?.preview).toBe("Keep the older one. a.md");
  });

  it("rolePill shows a role only where it differs from the name", () => {
    expect(rolePill("Planner", "Planner")).toBeUndefined();
    expect(rolePill("Helper", "Helper")).toBeUndefined();
    expect(rolePill("planner", " Planner ")).toBeUndefined();
    expect(rolePill("Relay", "Bot")).toBe("Bot");
    expect(rolePill("Relay", "Reviewer")).toBe("Reviewer");
    expect(rolePill("Relay", undefined)).toBeUndefined();
    expect(rolePill("Relay", " ")).toBeUndefined();
  });

  it("fanoutLine says each outcome by name, and never calls a failed child finished", () => {
    const k = (status: string) => ({ status });
    expect(fanoutLine([k("done"), k("done"), k("done"), k("error")])).toBe("3 done · 1 failed");
    expect(fanoutLine([k("running"), k("waiting"), k("done"), k("stopped"), k("interrupted")])).toBe("1 working · 1 queued · 1 done · 2 stopped");
    expect(fanoutLine([])).toBe("");
  });

  it("faceState: the dot a tile wears for each state of a piece", () => {
    expect(faceState("running")).toBe("working");
    expect(faceState("waiting")).toBe("needs-you");
    expect(faceState("waiting", true)).toBe("thinking");
    expect(faceState("failed")).toBe("trouble");
    expect(faceState("lost")).toBe("trouble");
    expect(faceState("stopped")).toBe("paused");
    expect(faceState("interrupted")).toBe("paused");
    expect(faceState("done")).toBe("idle");
    expect(faceState(undefined)).toBe("idle");
  });
});

describe("a family that waits on the person", () => {
  it("says so before anything else", () => {
    expect(familyLine({ total: 4, going: 2, waiting: 1, done: 1, failed: 1, other: 0 })).toBe("1 waiting for you · 1 working · 1 done · 1 failed");
    expect(familyLine({ total: 1, going: 1, waiting: 1, done: 0, failed: 0, other: 0 })).toBe("1 waiting for you");
  });
});

describe("the Agents tab's label", () => {
  const c = (going: number, waiting: number, total = going + 1) => ({ total, going, waiting, done: total - going, failed: 0, other: 0 });
  it("is plain with no one, else counts every row the list holds; who waits is a mark said aloud, not a second number", () => {
    expect(agentsTabLabel(c(0, 0, 0))).toBe("Agents");
    expect(agentsTabLabel(c(2, 0, 5))).toBe("Agents · 5");
    expect(agentsTabLabel(c(3, 1, 5))).toBe("Agents · 5");
    expect(agentsTabWaiting(c(3, 1))).toBe("1 waiting for you");
    expect(agentsTabWaiting(c(3, 0))).toBe("");
  });

  it("counts a five-piece family as the strip says it: 4 done and 1 failed", () => {
    const counts = familyCounts([node({ state: "done" }), node({ state: "done" }), node({ state: "done" }), node({ state: "done" }), node({ state: "failed" })]);
    expect(familyLine(counts)).toBe("4 done · 1 failed");
    expect(agentsTabLabel(counts)).toBe("Agents · 5");
  });
});

describe("engine ids in a step's line", () => {
  it("are left out, with their separator; other words and numbers stay", () => {
    expect(withoutEngineIds("Create a note · id n_mxkwfxzvgjwv")).toBe("Create a note");
    expect(withoutEngineIds("id n_mxkwfxzvgjwv")).toBe("");
    expect(withoutEngineIds("Saved it (id n_mxkwfxzvgjwv).")).toBe("Saved it.");
    expect(withoutEngineIds("Valid id 42 · the id field")).toBe("Valid id 42 · the id field");
  });
});

describe("what a piece's time is called", () => {
  it("is working, waiting, queued (no time) or took, by state", () => {
    expect(agentElapsedLabel({ state: "running" })).toBe("Working for");
    expect(agentElapsedLabel({ state: "waiting" })).toBe("Waiting for");
    expect(agentElapsedLabel({ state: "waiting", queued: true })).toBe("Queued");
    for (const state of ["done", "failed", "stopped", "interrupted", "lost"] as const) expect(agentElapsedLabel({ state })).toBe("Took");
    // A queued piece has no time to label: the row, the chip and the detail all draw none.
    expect(agentElapsed({ state: "waiting", queued: true, startedAt: 0 }, 5000)).toBeUndefined();
  });
});
