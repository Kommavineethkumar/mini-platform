// A long job that gets on with its checklist goes past its step limit by itself, when the person turned that on.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { readSettings } from "../src/core/settings";
import { withSetup } from "../src/core/setups";
import type { CompleteRequest, RunOptions } from "../src/core/types";
import { nextLimit } from "../src/core/unresolved";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

/** A job of `parts` parts, each read in two steps and then ticked off; `ticks` false: the model never ticks one. */
async function job(parts: number, o: Partial<RunOptions> = {}, ticks = true) {
  const p = new FakePlatform({ actions: [action("files.read.v1")], invoke: (_a, _i, n) => ({ status: "ok", output: `page ${n}` }) });
  let read = 0, ticked = -1, id = 0;
  const seen: CompleteRequest[] = [];
  p.complete = async function* (req: CompleteRequest) {
    seen.push(JSON.parse(JSON.stringify(req)) as CompleteRequest);
    if (!req.tools?.length || (req.tail ?? "").includes("no tool will run any more")) { yield text("This is where it stands."); yield done(); return; }
    const over = Math.floor(read / 2);
    if (ticked < 0 || (ticks && over > ticked)) {
      ticked = over;
      yield tool(`t${id++}`, "todo", { items: Array.from({ length: parts }, (_, i) => ({ id: `p${i}`, text: `Part ${i + 1}`, status: i < over ? "done" : "pending" })) });
      yield done("tool_use");
      return;
    }
    if (over < parts) { yield tool(`r${id++}`, "files__read__v1", { path: `page-${read++}` }); yield done("tool_use"); return; }
    yield text("All parts are read."); yield done();
  };
  const r = await runTurn(p, { text: "Read every part", options: opts({ maxSteps: 10, ...o }) });
  return { r, seen, reads: p.invocations.length, notices: r.run.segments.flatMap((s) => (s.type === "notice" ? [s.text] : [])) };
}

describe("a job longer than the step limit", () => {
  it("stops at the limit unless the person turned it on", async () => {
    const { r, reads } = await job(12);
    expect(r.run).toMatchObject({ status: "stopped", reason: "max_steps", maxSteps: 10 });
    expect(reads).toBeLessThan(12);
    expect(readSettings({}).goOn).toBe(false);
    expect(readSettings({ goOn: true }).goOn).toBe(true);
  });
  it("goes on while its checklist gets done, and says so each time", async () => {
    const { r, reads, notices } = await job(10, { goOn: true });
    expect(r.run).toMatchObject({ status: "done", reason: "end_turn" });
    expect(r.text).toContain("All parts are read.");
    expect(reads).toBe(20);
    expect(notices.filter((n) => n.includes("so the agent goes on"))[0]).toMatch(/^10 steps used\. \d+ of 10 are done, so the agent goes on\.$/);
    expect(r.run.maxSteps).toBeGreaterThan(10);
  });
  it("still ends at four times the limit", async () => {
    const { r } = await job(60, { goOn: true });
    expect(r.run).toMatchObject({ status: "stopped", reason: "max_steps", maxSteps: 40 });
    expect(r.run.steps.filter((s) => s.kind === "tool" && s.countsTowardLimit !== false && !s.blocked)).toHaveLength(40);
  });
  it("stops when nothing on the checklist got done, or there is none", async () => {
    expect((await job(12, { goOn: true }, false)).r.run).toMatchObject({ status: "stopped", reason: "max_steps", maxSteps: 10 });
    expect(nextLimit(10, 10, undefined, 0)).toBeUndefined();
    expect(nextLimit(10, 10, [{ id: "a", text: "A", status: "done" }], 0)).toBeUndefined();
  });
  it("keeps to the person's spending limit all the while", async () => {
    const { r } = await job(10, { goOn: true, tokenBudget: 200 });
    expect(r.run.status).toBe("stopped");
    expect(r.run.reason).not.toBe("max_steps");
  });
  it("keeps to a limit that a setup sets", () => {
    const o = opts({ goOn: true });
    expect(withSetup(o, { id: "s", name: "Short", maxSteps: 5 } as never)).toMatchObject({ maxSteps: 5, goOn: undefined });
    expect(withSetup(o, undefined).goOn).toBe(true);
  });
});
