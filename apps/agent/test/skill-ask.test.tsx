// @vitest-environment happy-dom
// A skill that asks for values (`{{client}}`) before it starts: `Controller.deliver` and the composer's `SkillAskCard`.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlanArtifact } from "../src/core/types";
import { SkillAskCard } from "../src/ui/Composer";
import { PlanCard } from "../src/ui/PlanReviewCards";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const ask = { name: "note", inputs: [{ name: "client", label: "Client" }, { name: "month", label: "Month" }] };
const button = (words: string) => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent === words);
  if (!b) throw new Error(`No button "${words}"`);
  return b;
};
const fill = (el: HTMLInputElement | undefined, value: string) => {
  if (!el) throw new Error("No box to fill");
  el.value = value;
};

describe("the card for a skill's values", () => {
  it("starts only when every box is filled, and says which one is not", async () => {
    const onStart = vi.fn();
    await act(() => render(<SkillAskCard ask={ask} onStart={onStart} onCancel={() => {}} />, root));
    const [client, month] = [...root.querySelectorAll("input")];
    expect(document.activeElement).toBe(client);
    fill(client, " Acme ");
    await act(() => button("Start").click());
    expect(onStart).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Fill this in to start.");
    expect(document.activeElement).toBe(month);
    fill(month, "May");
    await act(() => button("Start").click());
    expect(onStart).toHaveBeenCalledWith({ client: "Acme", month: "May" });
  });

  it("goes away on Escape without sending", async () => {
    const onCancel = vi.fn();
    await act(() => render(<SkillAskCard ask={ask} onStart={() => {}} onCancel={onCancel} />, root));
    root.querySelector("input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onCancel).toHaveBeenCalledOnce();
  });
});

describe("a skill's steps in the chat", () => {
  const plan: PlanArtifact = { id: "p", title: "/note", summary: "", skill: "note", status: "executing", createdAt: 1, steps: [
    { id: "s1", text: "Write.", status: "done" }, { id: "s2", text: "Check with me.", status: "in_progress", stop: true }, { id: "s3", text: "Send.", status: "pending" },
  ] };
  it("marks the stop and never says a plan was approved", async () => {
    await act(() => render(<PlanCard plan={plan} busy />, root));
    expect(root.textContent).toContain("Working");
    expect(root.textContent).toContain("Checks with you");
    await act(() => render(<PlanCard plan={plan} />, root));
    expect(root.textContent).toContain("Stopped");
    expect(root.textContent).not.toMatch(/Approve|Executing/);
  });
});
