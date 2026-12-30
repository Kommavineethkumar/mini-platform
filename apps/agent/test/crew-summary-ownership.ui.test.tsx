// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import type { FanoutChild, Run, Step } from "../src/core/types";
import { CrewCard } from "../src/ui/CrewCard";
import type { Controller } from "../src/ui/controller";

function completeCrew(id: string, motif: string): Step {
  const children: FanoutChild[] = ["draft", "review"].map((task) => ({
    id: `${id}-${task}`, subRunId: "", task: `${motif} ${task}`, status: "done",
    startedAt: 10, endedAt: 20, summary: `${motif} ${task} report`,
  }));
  return {
    id, title: `${motif} split`, kind: "tool", action: "delegate_parallel", virtual: "delegate",
    virtualKind: "fanout", status: "ok", startedAt: 10, endedAt: 20, children,
  };
}

async function cards(steps: Step[], segments: Run["segments"], verify: (root: HTMLElement) => void) {
  const run: Run = {
    id: "fictional-lead", conversationId: "fictional-chat", title: "Fixture lead",
    prompt: "Organize fictional drafts", status: "done", startedAt: 1, endedAt: 30,
    mode: "ask", research: false, maxSteps: 20, model: "fixture", steps, segments,
    tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui",
  };
  // Static records only; no Controller is started and there are no dispatch or storage methods.
  const c = {
    state: { runs: { [run.id]: run }, convs: [] }, mini: { settings: { labsCrew: true } },
  } as unknown as Controller;
  const root = document.createElement("div");
  document.body.append(root);
  try {
    await act(() => {
      render(steps.filter((s) => s.virtualKind === "fanout").map((s) => <CrewCard key={s.id} step={s} c={c} />), root);
    });
    verify(root);
  } finally {
    await act(() => { render(null, root); });
    root.remove();
  }
}

it("preserves a single Crew summary when an ordinary helper comes before it", async () => {
  const cedar = completeCrew("cedar", "Cedar");
  const helper: Step = { id: "helper", title: "Arrange draft labels", kind: "tool", action: "fixture.compose.labels", status: "ok", startedAt: 21, endedAt: 22 };
  await cards([cedar, helper], [
    { type: "step", stepId: cedar.id },
    { type: "step", stepId: helper.id },
    { type: "text", text: "Cedar group conclusion." },
  ], (root) => {
    expect(root.querySelectorAll(".crew")).toHaveLength(1);
    expect(root.querySelector(".crew-plan")?.textContent).toContain("Cedar draft");
    expect(root.querySelector(".crew-sbody")?.textContent).toBe("Cedar group conclusion.");
  });
});

it("does not show a later Crew's conclusion under an earlier Crew with no lead summary", async () => {
  const cedar = completeCrew("cedar", "Cedar");
  const maple = completeCrew("maple", "Maple");
  const laterSummary = "Maple group conclusion.";
  await cards([cedar, maple], [
    { type: "step", stepId: cedar.id },
    { type: "step", stepId: maple.id },
    { type: "text", text: laterSummary },
  ], (root) => {
    const [first, second] = [...root.querySelectorAll(".crew")];
    expect(root.querySelectorAll(".crew")).toHaveLength(2);
    expect(first?.querySelector(".crew-plan")?.textContent).toContain("Cedar draft");
    expect(first?.querySelector(".crew-members")?.textContent).toContain("Cedar review report");
    expect(second?.querySelector(".crew-plan")?.textContent).toContain("Maple draft");
    expect(second?.querySelector(".crew-sbody")?.textContent).toBe(laterSummary);
    expect(first?.querySelector(".crew-sbody")?.textContent).not.toContain(laterSummary);
  });
});

it("calls a helper by the name the agent gave it for the person, and by its task when it has none", async () => {
  const cedar = completeCrew("cedar", "Cedar");
  const [first] = cedar.children ?? [];
  if (first) first.title = "Draft labels";
  await cards([cedar], [{ type: "step", stepId: cedar.id }], (root) => {
    expect([...root.querySelectorAll(".crew-mtitle")].map((t) => t.textContent)).toEqual(["Draft labels", "Cedar review"]);
  });
});
