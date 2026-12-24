// Which apps a run read and changed, from the steps it keeps (core/apps-used.ts), and what a limit on an app does to the
// agent's tools and instructions. That the limit holds is the host's to prove (crates/mini-host/src/app_limits_tests.rs).
import { describe, expect, it } from "vitest";
import { appsLine, appsUsed, limitsNote, useWords } from "../src/core/apps-used";
import { virtualActionId } from "../src/core/gate";
import { systemPrompt } from "../src/core/prompt";
import { filterActions } from "../src/core/tools";
import type { ActionInfo, Run, Step } from "../src/core/types";

let n = 0;
const step = (action: string, p: Partial<Step> = {}): Step => ({ id: `s${++n}`, kind: "tool", title: action, status: "ok", startedAt: 0, action, risk: "read", ...p });
const change = (action: string, p: Partial<Step> = {}) => step(action, { risk: "write_local", ...p });
const act = (id: string, appName: string, title: string, sideEffect: ActionInfo["sideEffect"] = "none", p: Partial<ActionInfo> = {}): ActionInfo =>
  ({ id, appId: `dev.mini.${id.split(".")[0]}`, appName, title, sideEffect, input: {}, handler: "worker", ...p }) as ActionInfo;
const ACTIONS = [
  act("notes.search.v1", "Notes", "Search notes"), act("notes.append.v1", "Notes", "Add to a note", "local"),
  act("teamboard.task.create.v1", "Board", "Create a task", "local"), act("schedule.events.list.v1", "Schedule", "List events"),
];
const line = (steps: Step[], runs: Record<string, Pick<Run, "id" | "steps">> = {}) => appsLine(appsUsed({ id: "r", steps }, runs, ACTIONS));

describe("the line under a run", () => {
  it("names what was read and what was changed, each app once, by its own name", () => {
    expect(line([step("notes.search.v1"), step("schedule.events.list.v1"), step("notes.search.v1"), change("teamboard.task.create.v1")])).toBe("Read Notes and Schedule · Changed Board");
    expect(line([step("notes.search.v1"), change("notes.append.v1")])).toBe("Changed Notes");
    expect(line([step("notes.search.v1")])).toBe("Read Notes");
  });

  it("counts the rest once there are more than three", () => {
    expect(line(["bills", "trips", "habits"].map((a) => step(`${a}.list.v1`)))).toBe("Read Bills, Trips and Habits");
    expect(line(["bills", "trips", "habits", "chores", "people"].map((a) => step(`${a}.list.v1`)))).toBe("Read Bills, Trips and 3 more");
  });

  it("says nothing for a run that used no app: its own checklist, memory, questions and helpers are not apps", () => {
    expect(line([])).toBe("");
    expect(line([step("todo_write", { virtual: undefined }), step("agent.memory.remember.v1", { risk: "write_local" }), step("ask.v1", { virtual: "ask" }), step("m", { kind: "model" })])).toBe("");
  });

  it("names every app that one search, or one look at what is coming up, read", () => {
    const search = step(virtualActionId("search_apps"), { output: { found: ["Notes"], none: ["Schedule"], failed: ["Board"], closed: ["Bills"], things: [] } });
    expect(line([search, change("notes.append.v1")])).toBe("Read Schedule · Changed Notes");
    expect(line([step("agent.coming.list.v1", { output: { read: ["Schedule", "Notes"], days: [] } })])).toBe("Read Schedule and Notes");
    expect(line([step("agent.coming.list.v1", { output: "cut short" })])).toBe("");
  });

  it("claims a change only when the app confirmed it, and it was not put back", () => {
    expect(line([change("notes.append.v1", { takenBack: true }), change("teamboard.task.create.v1")])).toBe("Changed Board");
    expect(line([change("notes.append.v1", { status: "error" })])).toBe("");
    expect(line([change("notes.append.v1", { status: "stopped" })])).toBe("May have changed Notes");
    expect(line([change("notes.append.v1", { unsettled: true })])).toBe("May have changed Notes");
    expect(line([change("notes.append.v1", { status: "running" })])).toBe("");
    expect(line([change("notes.append.v1", { simulated: true })])).toBe("Would change Notes");
    expect(line([step("notes.search.v1"), change("teamboard.task.create.v1", { status: "denied" })])).toBe("Read Notes · Not allowed: Board");
  });

  it("counts what helpers did, and theirs in turn, and says when a helper's record is missing", () => {
    const runs = { a: { id: "a", steps: [step("notes.search.v1"), step("d", { virtual: "delegate", subRunId: "b" })] }, b: { id: "b", steps: [change("teamboard.task.create.v1")] } };
    const lead = [step("d", { virtual: "delegate", children: [{ subRunId: "a" }] as never })];
    expect(line(lead, runs)).toBe("Read Notes · Changed Board");
    expect(appsUsed({ steps: lead }, runs, ACTIONS).partial).toBe(false);
    expect(appsUsed({ steps: lead }, {}, ACTIONS).partial).toBe(true);
    expect(appsUsed({ steps: [step("local_agent.edit", { kind: "agent" })] }, {}, ACTIONS)).toEqual({ apps: [], partial: true });
  });

  it("names an app that was removed since, and each connected tool by itself", () => {
    expect(line([step("cookbook.dishes.search.v1"), step("mcp.linear.list_issues"), change("mcp.google-drive.create")])).toBe("Read Cookbook and Linear · Changed Google drive");
  });

  it("opens into what was done in each app, changed apps first", () => {
    const { apps } = appsUsed({ steps: [step("notes.search.v1"), step("notes.search.v1"), change("teamboard.task.create.v1"), change("notes.append.v1", { status: "denied" })] }, {}, ACTIONS);
    expect(apps.map((u) => [u.name, ...useWords(u)])).toEqual([["Board", "Changed: Create a task"], ["Notes", "Read: Search notes (2 times)", "Not allowed: Add to a note"]]);
  });
});

describe("a limit on an app", () => {
  const limited = (use: "read" | "off") => ACTIONS.map((a) => (a.appName === "Notes" ? { ...a, agentUse: use } : a));
  const ids = (actions: ActionInfo[]) => filterActions(actions, { mode: "full" }).map((a) => a.id);

  it("takes the tools it closes off the agent's list and leaves the rest", () => {
    expect(ids(limited("read"))).toEqual(["notes.search.v1", "teamboard.task.create.v1", "schedule.events.list.v1"]);
    expect(ids(limited("off"))).toEqual(["teamboard.task.create.v1", "schedule.events.list.v1"]);
    // A bot whose own list names the closed action gets it no more than another run does.
    expect(filterActions(limited("read"), { mode: "full", allowedActions: ["notes.*"] }).map((a) => a.id)).not.toContain("notes.append.v1");
  });

  it("tells the agent which apps are limited, and nothing when none is", () => {
    expect(limitsNote(ACTIONS)).toBe("");
    const note = limitsNote([...limited("read"), act("vault.list.v1", "Vault", "List", "none", { agentUse: "off" })]);
    expect(note).toContain("Not at all: Vault. Only read: Notes.");
    const prompt = (limits?: string) => systemPrompt({ mode: "ask" } as never, ACTIONS, 0, { limits } as never);
    expect(prompt(note)).toContain(note);
    expect(prompt("")).toBe(prompt());
  });
});
