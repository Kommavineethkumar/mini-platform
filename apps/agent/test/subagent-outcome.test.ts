// A sub-agent's report starts with how the child really ended, so a failure never reads like a finished job.
import { describe, expect, it } from "vitest";
import { RunGuard } from "../src/core/guard";
import type { TurnResult } from "../src/core/loop";
import { MAX_REPORT_CHARS, READ_ONLY_CHILD, resultsDigest, runChildTurn, type ChildRunHost, type SubAgentSpec } from "../src/core/subagents";
import type { Run, Step } from "../src/core/types";
import { changesMade, changesMadeSentence } from "../src/core/unresolved";
import { FakePlatform, opts } from "./fake";

const spec: SubAgentSpec = { virtual: "delegate", action: "agent.delegate.v1", title: "t", text: "do it", stepInput: {}, mode: "ask", maxSteps: 5, model: {}, research: false, tokenBudget: 0, tag: "subagent_report", intro: "i", failure: "f" };

async function child(run: Partial<Run>, reportText: string, hook?: { decision: "deny"; reason?: string }, modes: { child?: SubAgentSpec["mode"]; parent?: SubAgentSpec["mode"] } = {}) {
  const result = { run: { id: "r1", steps: [], status: "done", ...run } as Run, text: reportText } as TurnResult;
  const host: ChildRunHost = {
    platform: new FakePlatform(),
    runTurn: async () => result,
    options: opts(hook ? { hooks: { onEvent: async () => hook } } : {}),
    parentRunId: "p1",
    guard: new RunGuard(modes.parent ?? "ask"),
  };
  return (await runChildTurn(host, { ...spec, mode: modes.child ?? spec.mode }, "s1")).text;
}

describe("a read-only sub-agent under a parent that can do more", () => {
  it("says the child's limits are not the parent's, on the line after the status", async () => {
    const t = await child({ status: "done", reason: "end_turn" }, "I have no way to share notes.", undefined, { child: "read" });
    expect(t.split("\n").slice(0, 2)).toEqual(["Status: finished.", READ_ONLY_CHILD]);
    expect(t).toContain("I have no way to share notes.");
  });
  it("says nothing when the parent can only read too, or the child had the parent's tools", async () => {
    expect(await child({ status: "done" }, "x", undefined, { child: "read", parent: "read" })).not.toContain(READ_ONLY_CHILD);
    expect(await child({ status: "done" }, "x")).not.toContain(READ_ONLY_CHILD);
  });
});

describe("sub-agent report status", () => {
  it("says a normal finish plainly and keeps the report", async () => {
    const t = await child({ status: "done", reason: "end_turn" }, "All done.");
    expect(t.split("\n")[0]).toMatch(/^Status: finished/i);
    expect(t).toContain("All done.");
  });
  it("says a failure and its reason first", async () => {
    const t = await child({ status: "error", reason: "error", error: "model exploded" }, "Partial work.");
    expect(t.split("\n")[0]).toMatch(/failed.*model exploded/i);
  });
  it("says a limit stop first", async () => {
    const t = await child({ status: "stopped", reason: "max_steps" }, "Half way.");
    expect(t.split("\n")[0]).toMatch(/stopped early.*max_steps/i);
  });
  it("says finished for a done run whatever word its stop carries", async () => {
    const t = await child({ status: "done", reason: "quiet_check" }, "Nothing to report.");
    expect(t.split("\n")[0]).toBe("Status: finished.");
  });
  it("names the changes a finished child did not make", async () => {
    const t = await child({ status: "done", reason: "end_turn", unresolved: ["Send mail (denied)"] }, "I sent it.");
    expect(t.split("\n")[0]).toBe("Status: finished. These actions did not happen: Send mail (denied).");
  });
  it("says a person stop first", async () => {
    const t = await child({ status: "stopped", reason: "stopped" }, "");
    expect(t.split("\n")[0]).toMatch(/stopped early/i);
  });
  it("says a hook-blocked report first", async () => {
    const t = await child({ status: "done", reason: "end_turn" }, "secret", { decision: "deny", reason: "no" });
    expect(t.split("\n")[0]).toMatch(/blocked/i);
    expect(t).not.toContain("secret");
  });
  it("survives the cut at MAX_REPORT_CHARS", async () => {
    const t = await child({ status: "error", error: "boom" }, "x".repeat(MAX_REPORT_CHARS * 2));
    expect(t.slice(0, MAX_REPORT_CHARS)).toMatch(/^Status: failed/);
  });
});

const step = (patch: Partial<Step>): Step => ({ id: "s", kind: "tool", action: "files.write.v1", title: "Write a file", status: "ok", risk: "write_local", startedAt: 1, ...patch }) as Step;

describe("sub-agent report: changes already made", () => {
  it("names a change the child made on the first line, so the parent does not make it again", async () => {
    const t = await child({ status: "done", reason: "end_turn", steps: [step({})] }, "Saved.");
    expect(t.split("\n")[0]).toBe("Status: finished. Already done by the sub-agent, do not repeat: Write a file.");
  });
  it("names them when the child stopped early too", async () => {
    const t = await child({ status: "stopped", reason: "max_steps", steps: [step({}), step({ id: "s2" })] }, "");
    expect(t.split("\n")[0]).toMatch(/^Status: stopped early \(max_steps\).*do not repeat: Write a file \(2\)\.$/);
  });
  it("says nothing extra for a child that only read", async () => {
    const t = await child({ status: "done", reason: "end_turn", steps: [step({ action: "files.read.v1", title: "Read a file", risk: "read" })] }, "Read it.");
    expect(t.split("\n")[0]).toBe("Status: finished.");
  });
});

describe("changesMade", () => {
  it("counts only changes that went through", () => {
    const steps = [
      step({}),
      step({ status: "denied" }),
      step({ status: "error" }),
      step({ unsettled: true }),
      step({ simulated: true }),
      step({ virtual: "delegate" }),
      step({ risk: undefined }),
      step({ kind: "model" }),
      step({ title: "Send mail", risk: "send_publish" }),
    ];
    expect(changesMade(steps)).toEqual(["Write a file", "Send mail"]);
  });
  it("cuts a long list and says how many are left", () => {
    const steps = Array.from({ length: 7 }, (_, i) => step({ title: `Change ${i}` }));
    expect(changesMadeSentence(steps)).toBe("Already done by the sub-agent, do not repeat: Change 0, Change 1, Change 2, Change 3, Change 4 and 2 more.");
    expect(changesMadeSentence([])).toBe("");
  });
});

describe("what a cut-short sub-agent had learned", () => {
  const read = (path: string, patch: Partial<Step>): Step => ({ id: path, kind: "tool", action: "files.read.v1", title: "Read a file", input: { path }, status: "ok", startedAt: 0, ...patch }) as Step;
  const steps = [
    read("notes/", { status: "error", error: "No such file: notes/. Files here: reports/a.txt." }),
    read("reports/a.txt", { output: { content: "Total orders: 42." } }),
    read("notes/", { status: "error", error: "No such file: notes/. Files here: reports/a.txt." }),
  ];

  it("lists each distinct call once with what came back, when the child stopped at a limit", async () => {
    const t = await child({ status: "stopped", reason: "max_steps", steps }, "Let me look.");
    expect(t).toContain("Do not repeat them");
    expect(t).toContain("Total orders: 42.");
    expect(t.match(/No such file: notes/g)).toHaveLength(1);
    expect(t.indexOf("Total orders")).toBeLessThan(t.indexOf("Let me look."));
  });

  it("adds nothing to a finished child's own report", async () => {
    expect(await child({ status: "done", reason: "end_turn", steps }, "The total is 42.")).not.toContain("Do not repeat them");
  });

  it("stays out of a report a hook blocked", async () => {
    const t = await child({ status: "stopped", reason: "max_steps", steps }, "secret", { decision: "deny", reason: "no" });
    expect(t).not.toContain("Total orders");
  });

  it("drops a failure the child later got past, and keeps only the latest rows", () => {
    const retried = [read("a", { status: "error", error: "busy" }), read("a", { output: "fine" })];
    expect(resultsDigest({ status: "stopped", steps: retried })).not.toContain("busy");
    const many = Array.from({ length: 9 }, (_, i) => read(`f${i}`, { output: `v${i}` }));
    const d = resultsDigest({ status: "stopped", steps: many });
    expect(d).toContain("and 3 earlier");
    expect(d).toContain("v8");
    expect(d).not.toContain("v0");
    expect(resultsDigest({ status: "stopped", steps: [] })).toBe("");
  });
});
