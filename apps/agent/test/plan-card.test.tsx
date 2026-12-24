// @vitest-environment happy-dom
// The plan's card: read it, change its steps, start it, and read what came of each step.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlanArtifact } from "../src/core/types";
import { PlanCard, type PlanActions } from "../src/ui/PlanCard";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => act(() => render(null, root)));
const plan = (o: Partial<PlanArtifact> = {}): PlanArtifact => ({ id: "p", title: "One tidy notebook", summary: "", status: "draft", createdAt: 1, steps: [
  { id: "s1", text: "Read every note", status: "pending", files: ["notes/a.md"], verification: "count them" }, { id: "s2", text: "Merge the doubles", status: "pending" }, { id: "s3", text: "Delete the empty ones", status: "pending" }], ...o });
const show = (p: PlanArtifact, actions?: PlanActions, o: { busy?: boolean; noAsk?: boolean } = {}) => act(() => render(<PlanCard plan={p} {...(actions ? { actions } : {})} {...o} />, root));
const all = (): PlanActions => ({ start: vi.fn(() => true), edit: vi.fn(() => true), revise: vi.fn(() => true), drop: vi.fn(() => true), finish: vi.fn(() => true) });
const btn = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(words));
const press = (words: string) => act(async () => { const b = btn(words); if (!b) throw new Error(`no button ${words}`); b.click(); });
const fields = () => [...root.querySelectorAll<HTMLTextAreaElement>("textarea")];
const type = (el: HTMLTextAreaElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });

describe("a plan that is not started", () => {
  it("has one main button, says nothing changes yet, and keeps what is technical folded", async () => {
    await show(plan({ risks: ["Deleted notes cannot be brought back."], before: ["Write a note (2)"] }), all());
    expect(root.querySelectorAll(".btn.primary, button.primary")).toHaveLength(1);
    expect(root.textContent).toContain("Nothing more changes until you start it.");
    expect(root.textContent).toContain("Already changed before this plan: Write a note (2).");
    expect(root.querySelector(".plan-risks")?.textContent).toContain("cannot be brought back");
    expect(root.querySelector<HTMLDetailsElement>(".plan-details")?.open).toBe(false);
    expect(root.textContent).not.toMatch(/draft|execut|approve/i);
  });
  it("rewords, removes and adds steps, and hands back the ids of those that stay", async () => {
    const a = all(), p = plan();
    await show(p, a);
    await press("Change steps");
    expect(document.activeElement).toBe(fields()[0]);
    await type(fields()[1]!, "Merge only exact doubles");
    await press("Remove step 3");
    await press("Add a step");
    await type(fields()[2]!, "Tell me what is left");
    await press("Save steps");
    expect(a.edit).toHaveBeenCalledWith(p, [{ id: "s1", text: "Read every note" }, { id: "s2", text: "Merge only exact doubles" }, { text: "Tell me what is left" }]);
    expect(a.start).not.toHaveBeenCalled();
  });
  it("goes on with Enter, and Escape leaves the steps as they were", async () => {
    const a = all();
    await show(plan(), a);
    await press("Change steps");
    await act(() => { fields()[2]!.focus(); fields()[2]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(fields()).toHaveLength(4);
    expect(document.activeElement).toBe(fields()[3]);
    await act(() => { fields()[3]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(fields()).toHaveLength(0);
    expect(document.activeElement).toBe(btn("Change steps"));
    expect(a.edit).not.toHaveBeenCalled();
  });
  it("offers not asking at each step only where Mini still asks", async () => {
    await show(plan(), all());
    await press("More for this plan");
    expect(btn("Start and don’t ask")).toBeDefined();
    expect(btn("Not now")).toBeDefined();
    await act(() => render(null, root));
    await show(plan(), all(), { noAsk: true });
    await press("More for this plan");
    expect(btn("Start and don’t ask")).toBeUndefined();
  });
});

describe("a plan that is over", () => {
  const checked = plan({ status: "completed", approvedAt: 2, check: { at: 3, by: "agent" }, steps: [
    { id: "s1", text: "Read every note", status: "done", outcome: "done", note: "Read 12." },
    { id: "s2", text: "Merge the doubles", status: "done", outcome: "done", doubt: "“Write a note” was not allowed." },
    { id: "s3", text: "Delete the empty ones", status: "blocked", outcome: "not_done", note: "Two are shared with others." }] });
  it("says what was not done and why, doubts what Mini's record does not show, and starts the rest", async () => {
    const a = all();
    await show(checked, a);
    expect(root.querySelector(".plan-head")?.textContent).toContain("2 of 3 steps done");
    expect(root.textContent).toContain("Not done. Two are shared with others.");
    expect(root.textContent).toContain("The agent says this is done, but “Write a note” was not allowed.");
    await press("Do what is left");
    expect(a.finish).toHaveBeenCalledWith(checked);
  });
  it("says so when the agent gave no account of its own", async () => {
    await show({ ...checked, check: { at: 3, by: "mini" } });
    expect(root.textContent).toContain("The agent did not check its own work");
    expect(btn("Do what is left")).toBeUndefined();
  });
  it("lets the person leave a plan that stopped half way", async () => {
    const a = all(), p = plan({ status: "executing", approvedAt: 2 });
    await show(p, a, { busy: true });
    expect(btn("Do not go on")).toBeUndefined();
    await show(p, a);
    await press("Do not go on");
    expect(a.drop).toHaveBeenCalledWith(p);
  });
});
