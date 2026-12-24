import { expect, it } from "vitest";
import type { IslandEntry } from "./island";
import { endedNotice, agentGroups, finishedSince, remember, needsCount, FINISHED_MAX, type AgentInput, type AgentRequest } from "./agentAttentionLogic";

const names: Record<string, string> = { "dev.mini.agent": "Mini Agent", "dev.mini.coder": "Coder", "dev.mini.notes": "Notes" };
const isAgent = (id: string) => id !== "dev.mini.notes" && id !== "core.requests";
const entry = (appId: string, kind: IslandEntry["kind"], at: number, extra: Partial<IslandEntry> = {}): IslandEntry => ({ appId, kind, text: `${kind} text`, at, ...extra });
const req = (id: string, appId: string, createdAt: number, extra: Partial<AgentRequest> = {}): AgentRequest =>
  ({ id, kind: "action", actor: { kind: "agent", appId } as AgentRequest["actor"], summary: `Run ${id}`, createdAt, status: "pending", ...extra });
const input = (o: Partial<AgentInput>): AgentInput => ({ requests: [], entries: [], finished: [], isAgent, nameOf: (id) => names[id] ?? id, ...o });

it("groups agent work as Needs you, Working, Finished and leaves empty groups out", () => {
  const g = agentGroups(input({
    requests: [req("r2", "dev.mini.coder", 20), req("r1", "dev.mini.agent", 10)],
    entries: [entry("dev.mini.agent", "working", 30), entry("dev.mini.notes", "working", 31)],
    finished: [{ appId: "dev.mini.coder", text: "Tests pass", at: 5 }],
  }));
  expect(g.map((x) => x.id)).toEqual(["needs", "working", "finished"]);
  // Longest waiting first; a non-agent app's state is not an agent's.
  expect(g[0].rows.map((r) => r.requestId)).toEqual(["r1", "r2"]);
  expect(g[1].rows.map((r) => r.appId)).toEqual(["dev.mini.agent"]);
  expect(g[2].rows[0].label).toBe("Coder finished: Tests pass");
  expect(agentGroups(input({}))).toEqual([]);
  expect(needsCount(g)).toBe(2);
});

it("lists only pending agent requests, and offers decline for all but a question", () => {
  const g = agentGroups(input({
    requests: [
      req("a", "dev.mini.agent", 1), req("q", "dev.mini.agent", 2, { kind: "question" }),
      req("done", "dev.mini.agent", 3, { status: "allowed" }), req("user", "dev.mini.agent", 4, { actor: { kind: "user" } as AgentRequest["actor"] }),
    ],
  }));
  expect(g[0].rows.map((r) => [r.requestId, r.deniable])).toEqual([["a", true], ["q", false]]);
});

it("does not list a request twice when the agent's own needs state points at it", () => {
  const g = agentGroups(input({ requests: [req("r1", "dev.mini.agent", 1)], entries: [entry("dev.mini.agent", "needs", 1, { requestId: "r1" }), entry("dev.mini.coder", "needs", 2)] }));
  expect(g[0].rows.map((r) => r.key)).toEqual(["request/r1", "app/dev.mini.coder"]);
});

it("drops a finished run once that agent is busy again", () => {
  const g = agentGroups(input({ entries: [entry("dev.mini.agent", "working", 9)], finished: [{ appId: "dev.mini.agent", text: "old", at: 1 }, { appId: "dev.mini.coder", text: "ok", at: 2 }] }));
  expect(g.find((x) => x.id === "finished")?.rows.map((r) => r.appId)).toEqual(["dev.mini.coder"]);
});

it("reports a run once when it moves into done, never on later refreshes or for other apps", () => {
  const first = finishedSince(new Map(), [entry("dev.mini.agent", "working", 1), entry("dev.mini.notes", "done", 1)], isAgent);
  expect(first.runs).toEqual([]);
  const second = finishedSince(first.kinds, [entry("dev.mini.agent", "done", 2), entry("dev.mini.notes", "done", 2)], isAgent);
  expect(second.runs.map((r) => r.appId)).toEqual(["dev.mini.agent"]);
  const third = finishedSince(second.kinds, [entry("dev.mini.agent", "done", 3)], isAgent);
  expect(third.runs).toEqual([]);
  // Working again, then done again, is a new run.
  const again = finishedSince(finishedSince(third.kinds, [entry("dev.mini.agent", "working", 4)], isAgent).kinds, [entry("dev.mini.agent", "done", 5)], isAgent);
  expect(again.runs).toHaveLength(1);
});

it("remembers one run per app, newest first, and only the most recent few", () => {
  let list = remember([], [{ appId: "a", text: "1", at: 1 }]);
  list = remember(list, [{ appId: "a", text: "2", at: 2 }]);
  expect(list).toEqual([{ appId: "a", text: "2", at: 2 }]);
  for (let n = 0; n < FINISHED_MAX + 3; n++) list = remember(list, [{ appId: `x${n}`, text: "", at: 10 + n }]);
  expect(list).toHaveLength(FINISHED_MAX);
  expect(list[0].appId).toBe(`x${FINISHED_MAX + 2}`);
});

it("says how a run ended: a tick only for one that got to its end", () => {
  expect(endedNotice("Agent", "Plan a picnic · done")).toEqual({ text: "Agent finished: Plan a picnic", icon: "check" });
  expect(endedNotice("Agent", "Plan a picnic · failed")).toEqual({ text: "Agent could not finish: Plan a picnic", icon: "warn" });
  expect(endedNotice("Agent", "Plan a picnic · stopped")).toEqual({ text: "Agent stopped: Plan a picnic", icon: "stop" });
  expect(endedNotice("Coder", "Tests pass")).toEqual({ text: "Coder finished: Tests pass", icon: "check" });
  expect(endedNotice("Coder", "")).toEqual({ text: "Coder finished", icon: "check" });
});
