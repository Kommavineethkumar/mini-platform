// @vitest-environment happy-dom
// The mark left after a permission (TRUST-SPEC.md 5.9, spec step 13). A step the host ran under a line in the Trust ledger
// had no card, so the thread marks it "Allowed by your yes" and a press opens that line in Settings. The line comes only from
// the call's own `action.invoke` row (`approvedBy: "rule:<id>"`, `trustLine: "req:<id>"`), matched on the host's invocation
// id; a step the person was asked about, a once-yes, a simulated call and a read get no mark.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityEvent } from "@mini/types";
import { runTurn } from "../src/core/loop";
import type { Run, Step } from "../src/core/types";
import { StepList, StepsBlock } from "../src/ui/parts";
import { forgetMarks, ledgerParams, lineOfRow, markWords, markable, marksFor } from "../src/ui/trustMark";
import { FakePlatform, action, done, opts, tool } from "./fake";

const step = (o: Partial<Step> = {}): Step => ({ id: "s1", kind: "tool", action: "mail.send.v1", title: "Send the note", status: "ok", startedAt: 1, invocation: "inv_1", ...o });
const row = (invocation: string, detail: Record<string, unknown>): ActivityEvent =>
  ({ id: `a_${invocation}`, at: 1, actor: { kind: "agent", id: "run_1" }, kind: "action.invoke", action: "mail.send.v1", summary: "", result: "ok", task: "run_1", detail: { invocation, ...detail } }) as never;

describe("which line a step ran under (pure)", () => {
  it("reads the line off the call's own row: a rule, or a task yes", () => {
    expect(lineOfRow(row("i", { approvedBy: "rule:r_1" }))).toEqual({ line: "rule:r_1", task: false });
    expect(lineOfRow(row("i", { approvedBy: null, trustLine: "req:q_1" }))).toEqual({ line: "req:q_1", task: true });
    // A once-yes's request id, an allowance and a row of another kind name no line.
    expect(lineOfRow(row("i", { approvedBy: "req_9" }))).toBeUndefined();
    expect(lineOfRow(row("i", { approvedBy: "allowance" }))).toBeUndefined();
    expect(lineOfRow({ kind: "request.decided", detail: { approvedBy: "rule:r_1" } })).toBeUndefined();
    expect(lineOfRow(row("i", { approvedBy: "rule:<script>" }))).toBeUndefined();
  });

  it("marks only calls the host ran that nobody was asked about", () => {
    expect(markable(step())).toBe(true);
    expect(markable(step({ request: "req_1" }))).toBe(false);
    expect(markable(step({ simulated: true }))).toBe(false);
    expect(markable(step({ status: "error" }))).toBe(false);
    expect(markable(step({ invocation: undefined }))).toBe(false);
    expect(markable(step({ kind: "model" }))).toBe(false);
  });

  it("matches steps to rows on the invocation id", () => {
    const steps = [step(), step({ id: "s2", invocation: "inv_2" }), step({ id: "s3", invocation: "inv_3", request: "req_3" }), step({ id: "s4", invocation: "inv_4" })];
    const rows = [row("inv_1", { approvedBy: "rule:r_1" }), row("inv_2", { trustLine: "req:q_2" }), row("inv_3", { trustLine: "req:req_3" }), row("inv_4", { approvedBy: null })];
    const m = marksFor(steps, rows);
    expect([...m.entries()]).toEqual([["s1", { line: "rule:r_1", task: false }], ["s2", { line: "req:q_2", task: true }]]);
  });

  it("says it plainly and leads to the line in the ledger", () => {
    expect(markWords({ line: "rule:r_1", task: false })).toBe("Allowed by your yes");
    expect(markWords({ line: "req:q_1", task: true })).toBe("Allowed by your yes for this task");
    expect(ledgerParams({ line: "rule:r_1", task: false })).toEqual({ section: "agent", row: "trust", line: "rule:r_1" });
  });
});

describe("the loop keeps the host's invocation id", () => {
  it("on a call that changed something, never on a read", async () => {
    const p = new FakePlatform({
      actions: [action("mail.send.v1", "external"), action("notes.search.v1", "none")],
      script: [[tool("t1", "mail__send__v1", { text: "hi" }), tool("t2", "notes__search__v1", { text: "q" }), done("tool_use")], [done()]],
      invoke: (a) => ({ status: "ok", output: {}, invocation: a === "mail.send.v1" ? "inv_send" : "inv_read" }),
    });
    const r = await runTurn(p, { text: "Send it", options: opts() });
    const byAction = Object.fromEntries(r.run.steps.filter((s) => s.kind === "tool").map((s) => [s.action, s.invocation]));
    expect(byAction).toEqual({ "mail.send.v1": "inv_send", "notes.search.v1": undefined });
  });
});

describe("the mark in the thread", () => {
  let root: HTMLElement;
  beforeEach(() => { forgetMarks(); root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

  it("shows under a covered step and opens the line in Settings", async () => {
    const openView = vi.fn();
    const c = { state: { runs: {} }, mini: { ui: { openView } } };
    const steps = [step(), step({ id: "s2", title: "Send another", invocation: "inv_2" })];
    await act(() => render(<StepList steps={steps} c={c as never} marks={new Map([["s1", { line: "rule:r_1", task: false }]])} />, root));
    const marks = root.querySelectorAll(".step-mark button");
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe("Allowed by your yes");
    expect(marks[0]?.getAttribute("aria-label")).toBe("Allowed by your yes. Open it in What you've allowed");
    await act(() => (marks[0] as HTMLButtonElement).click());
    expect(openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "agent", row: "trust", line: "rule:r_1" } });
  });

  it("reads the run's rows once and marks the steps in a thread's block", async () => {
    const list = vi.fn(async () => [row("inv_1", { approvedBy: "rule:r_1" }), row("inv_2", { approvedBy: "req_2" })]);
    const c = { state: { runs: {} }, mini: { ui: { openView() {} }, activity: { list } } };
    const steps = [step(), step({ id: "s2", title: "Asked about", invocation: "inv_2", request: "req_2" })];
    const run = { id: "run_1", steps } as unknown as Run;
    await act(() => render(<StepsBlock steps={steps} run={run} c={c as never} />, root));
    await flush();
    expect(list).toHaveBeenCalledWith({ actor: "agent:run_1", limit: 200 });
    expect([...root.querySelectorAll(".step-mark button")].map((b) => b.textContent)).toEqual(["Allowed by your yes"]);
    // The same steps again: nothing is read twice.
    await act(() => render(<StepsBlock steps={[...steps]} run={run} c={c as never} />, root));
    await flush();
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("reads nothing when no step could carry a mark", async () => {
    const list = vi.fn(async () => []);
    const c = { state: { runs: {} }, mini: { ui: { openView() {} }, activity: { list } } };
    const steps = [step({ invocation: undefined }), step({ id: "s2", request: "req_2" })];
    await act(() => render(<StepsBlock steps={steps} run={{ id: "run_2", steps } as unknown as Run} c={c as never} />, root));
    await flush();
    expect(list).not.toHaveBeenCalled();
    expect(root.querySelector(".step-mark")).toBeNull();
  });
});
