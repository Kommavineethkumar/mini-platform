import { expect, it } from "vitest";
import { followTurns, inWorkspace, isTyping, typedIn } from "../src/agentChanges";
import type { AgentInfo } from "../src/agents";

const a = (status: AgentInfo["status"], since: number, startedAt = 1): { id: string; agent: AgentInfo } =>
  ({ id: "s", agent: { id: "claude", label: "Claude Code", mark: "CC", status, reason: null, title: null, tool: null, detail: null, error: null, rich: true, since, startedAt } });
const gone = { id: "s" };

it("is news when a turn ends, in any way, until the person types", () => {
  for (const end of ["done", "failed", "cancelled"] as const) {
    let t = followTurns({}, [a("working", 5)]);
    expect(t.s).toMatchObject({ fresh: false, worked: false });
    t = followTurns(t, [a(end, 9)]);
    expect(t.s).toMatchObject({ fresh: true, worked: true });
    expect(followTurns(t, [a(end, 9)])).toBe(t);
    t = typedIn(t, "s");
    expect(t.s).toMatchObject({ fresh: false, worked: true });
    expect(followTurns(t, [a(end, 9)]).s?.fresh).toBe(false); // the same look again does not bring it back
    expect(followTurns(t, [gone]).s).toMatchObject({ fresh: true, status: null }); // it left
  }
});

it("says nothing for an agent that only started and left, and for a shell without one", () => {
  const t = followTurns({}, [a("done", 1)]);
  expect(t.s).toMatchObject({ fresh: false, worked: false });
  expect(followTurns(t, [gone]).s).toMatchObject({ fresh: false, worked: false });
  expect(followTurns({}, [gone])).toEqual({});
  expect(followTurns({}, [a("done", 9)]).s?.fresh).toBe(true); // it had worked before Terminal was opened
});

it("tells typing from what a terminal answers by itself", () => {
  for (const d of ["a", "\r", "\u0003", "\u001b[200~pasted\u001b[201~"]) expect(isTyping(d)).toBe(true);
  for (const d of ["", "\u001b[O", "\u001b[I", "\u001b[<0;3;4M", "\u001b[?1;2c"]) expect(isTyping(d)).toBe(false);
});

it("knows a folder in the workspace from one that only starts like it", () => {
  expect(inWorkspace("/w/app", "/w/app/")).toBe(true);
  expect(inWorkspace("/w/app/src", "/w/app")).toBe(true);
  expect(inWorkspace("/w/app2", "/w/app")).toBe(false);
  expect(inWorkspace("/w", "/w/app")).toBe(false);
  expect(inWorkspace("/w/app", null)).toBe(false);
  expect(inWorkspace("C:\\Work\\app", "c:\\work")).toBe(true);
});
