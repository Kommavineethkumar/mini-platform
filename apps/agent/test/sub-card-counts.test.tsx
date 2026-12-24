// @vitest-environment happy-dom
// A sub-agent's card and a fan-out's block say each count once: the head counts a fan-out's sub-tasks and the row under
// it names it without the count; a failure is said once, without a "Failed:" lead; a card's step held by a request card
// is never counted as an earlier step; nested rows sit in the card's column, quieter than the card's head.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Run, Step } from "../src/core/types";
import { failReason } from "../src/ui/agents/family";
import { fanHeadTally, fanRowTitle, StepsBlock, SubagentCard } from "../src/ui/parts";

const css = readFileSync(resolve(__dirname, "../src/ui/agent.css"), "utf8");
const step = (o: Partial<Step> = {}): Step => ({ id: "s1", kind: "tool", action: "notes.search.v1", title: "Search the notes", status: "ok", startedAt: 1, ...o });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("fan-out counts", () => {
  it("drops the task count from the row's title", () => {
    expect(fanRowTitle("Parallel helpers · 4 tasks")).toBe("Parallel helpers");
    expect(fanRowTitle("Parallel helpers · 1 task")).toBe("Parallel helpers");
    expect(fanRowTitle("Research in parallel")).toBe("Research in parallel");
  });

  it("tallies only what the count does not say", () => {
    expect(fanHeadTally([{ status: "running" }, { status: "done" }])).toBe("");
    expect(fanHeadTally([{ status: "running" }, { status: "error" }])).toBe("1 failed");
    expect(fanHeadTally([{ status: "done" }, { status: "done" }])).toBe("");
    expect(fanHeadTally([{ status: "done" }, { status: "error" }])).toBe("1 done · 1 failed");
  });

  it("counts the sub-tasks in the head once", async () => {
    const kids = ["a", "b", "c", "d"].map((id, i) => ({ id, subRunId: "", task: `Task ${id}`, status: (i === 3 ? "error" : "done") as Run["status"], startedAt: 1, endedAt: 2 }));
    const fan = step({ id: "f", title: "Parallel sub-agents · 4 tasks", action: "agent.delegate_parallel.v1", virtual: "delegate", virtualKind: "fanout", children: kids });
    const run = { id: "run_1", status: "done", steps: [fan] } as unknown as Run;
    await act(() => render(<StepsBlock steps={[fan]} run={run} c={{ state: { runs: {} }, mini: { ui: { openView() {} } } } as never} />, root));
    const text = root.textContent ?? "";
    expect(text.match(/4 (helpers|tasks)/g)?.length).toBe(1);
    expect(text).toContain("3 done · 1 failed");
  });

  it("names each helper by what it does, with its whole task a hover away", async () => {
    const kids = [{ id: "a", subRunId: "", title: "Check the prices", task: "Open the price list and compare it with last month's", status: "running" as const, startedAt: 1 }, { id: "b", subRunId: "", task: "Read the notes", status: "waiting" as const, startedAt: 1 }];
    const fan = step({ id: "f", title: "Side by side · 2 helpers", status: "running", virtual: "delegate", virtualKind: "fanout", children: kids });
    const run = { id: "run_1", status: "running", steps: [fan] } as unknown as Run;
    await act(() => render(<StepsBlock steps={[fan]} run={run} c={{ state: { runs: {} }, mini: { ui: { openView() {} } } } as never} />, root));
    const text = root.textContent ?? "";
    expect(root.querySelector(".steps-label")?.textContent).toBe("2 helpers");
    expect(text).toContain("Side by side");
    const names = [...root.querySelectorAll<HTMLElement>(".fan-name")];
    expect(names.map((n) => n.textContent)).toEqual(["Check the prices", "Helper"]);
    expect(names[0].title).toContain("compare it with last month's");
    expect([...root.querySelectorAll(".fan-task")].map((n) => n.textContent)).toEqual(["Read the notes"]);
  });
});

describe("a failure said once", () => {
  it("leaves out a Failed: lead", () => {
    expect(failReason("Failed: tool timed out")).toBe("Tool timed out");
    expect(failReason("no network")).toBe("No network");
    expect(failReason(undefined)).toBe("");
  });
});

describe("a sub-agent's card", () => {
  const sub = (steps: Step[], status: Run["status"] = "running") => ({ id: "sub_1", title: "Worker", status, steps, startedAt: 1 }) as unknown as Run;
  const card = (s: Run) => render(<SubagentCard step={step({ id: "d", virtual: "delegate", subRunId: "sub_1", status: "running", title: "Look things up" })} sub={s} />, root);

  it("shows its step count, and no earlier-step line for the step a request card holds", async () => {
    const steps = [step({ id: "a" }), step({ id: "b" }), step({ id: "c" }), step({ id: "w", status: "waiting", request: { kind: "approval" } as never })];
    await act(() => card(sub(steps, "waiting")));
    expect(root.querySelector(".sub-count")?.textContent).toBe("4 steps");
    expect(root.querySelector(".sub-earlier")).toBeNull();
  });

  it("counts earlier steps beyond the last three", async () => {
    const steps = ["a", "b", "c", "d", "e"].map((id) => step({ id }));
    await act(() => card(sub(steps)));
    expect(root.querySelector(".sub-earlier")?.textContent).toBe("2 earlier steps");
  });
});

describe("the stylesheet", () => {
  it("sets a sub-card's nested rows in its column, in meta size and muted", () => {
    const rule = css.match(/\.sub-card \.sub-steps \.step \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("font-size: var(--fs-meta)");
    expect(rule).toContain("color: var(--muted)");
    expect(rule).toContain("padding-inline: 0");
  });

  it("keeps a held step's title in ink", () => {
    expect(css).toMatch(/\.step\[data-held\] \.t \{ color: inherit; \}/);
  });

  it("lines up a compact approval card's values on one column", () => {
    expect(css).toMatch(/\.req\.mini-approval\[data-variant="compact"\] \.mini-approval-cells \{[^}]*grid-template-columns: max-content minmax\(0, 1fr\)/);
    expect(css).toMatch(/\.req\.mini-approval\[data-variant="compact"\] \.mini-approval-cell \{[^}]*grid-template-columns: subgrid/);
  });
});
