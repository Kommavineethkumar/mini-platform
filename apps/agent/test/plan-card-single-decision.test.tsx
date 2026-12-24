// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { PlanArtifact } from "../src/core/types";
import { PlanCard } from "../src/ui/PlanReviewCards";

it("takes only the first decision when both ways to start arrive before repaint", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const approve = vi.fn();
  try {
    await act(() => render(<PlanCard plan={{ id: "plan_1", title: "Synthetic plan", summary: "", steps: [], status: "draft", createdAt: 1 }} actions={{ start: (_plan, mode) => approve(mode) }} />, root));
    const normal = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Start");
    await act(() => root.querySelector<HTMLButtonElement>('[aria-label="More for this plan"]')?.click());
    const full = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.includes("don’t ask at each step"));
    if (!normal || !full) throw new Error("Expected both approval choices");
    await act(() => { normal.click(); full.click(); });
    expect(approve.mock.calls).toEqual([[undefined]]);
    
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps composing revision feedback private and sends the latest finished field once", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const revise = vi.fn();
  try {
    await act(() => render(<PlanCard plan={{ id: "plan_1", title: "Synthetic plan", summary: "", steps: [], status: "draft", createdAt: 1 }} actions={{ revise: (_plan, words) => revise(words) }} />, root));
    const toggle = root.querySelector<HTMLButtonElement>(".plan-acts button");
    if (!toggle) throw new Error("Expected the Revise button");
    await act(() => toggle.click());
    const field = root.querySelector<HTMLInputElement>(".plan-revise input");
    const form = field?.form;
    if (!field || !form) throw new Error("Expected the revision form");
    const type = (value: string) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => type("Earlier words"));
    await act(() => {
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      type("Composing");
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }));
      submit();
    });
    expect(revise).not.toHaveBeenCalled();
    expect(form.isConnected).toBe(true);
    await act(() => {
      field.dispatchEvent(new Event("compositionend", { bubbles: true }));
      type("Keep permissions unchanged");
      submit();
      submit();
    });
    expect(revise.mock.calls).toEqual([["Keep permissions unchanged"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not send revision feedback from the form dismissed by Escape", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const revise = vi.fn();
  try {
    await act(() => render(<PlanCard plan={{ id: "plan_1", title: "Synthetic plan", summary: "", steps: [], status: "draft", createdAt: 1 }} actions={{ revise: (_plan, words) => revise(words) }} />, root));
    const toggle = root.querySelector<HTMLButtonElement>(".plan-acts button");
    if (!toggle) throw new Error("Expected the Revise button");
    await act(() => toggle.click());
    const field = root.querySelector<HTMLInputElement>(".plan-revise input");
    const form = field?.form;
    if (!field || !form) throw new Error("Expected the revision form");
    await act(() => {
      field.value = "Keep permissions unchanged";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(revise).not.toHaveBeenCalled();
    expect(form.isConnected).toBe(false);
    await act(() => toggle.click());
    const reopened = root.querySelector<HTMLFormElement>(".plan-revise");
    if (!reopened) throw new Error("Expected the reopened revision form");
    await act(() => { reopened.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(revise.mock.calls).toEqual([["Keep permissions unchanged"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["revision editor", "another plan"] as const)("keeps keyboard focus in the right place when Escape closes feedback from %s", async (where) => {
  const root = document.createElement("div");
  document.body.append(root);
  const revise = vi.fn();
  const plan = { id: "first-plan", title: "First synthetic plan", summary: "", steps: [], status: "draft" as const, createdAt: 1 };
  try {
    await act(() => render(<div><PlanCard plan={plan} actions={{ revise: (_plan, words) => revise(words) }} />
      <PlanCard plan={{ ...plan, id: "second-plan", title: "Second synthetic plan" }} actions={{ revise: (_plan, words) => revise(words) }} /></div>, root));
    const [other, opened] = root.querySelectorAll<HTMLButtonElement>(".plan-acts button");
    if (!other || !opened) throw new Error("Expected two distinct revision buttons");
    opened.focus();
    await act(() => opened.click());
    const field = root.querySelector<HTMLInputElement>(".plan-revise input");
    if (!field) throw new Error("Expected the exact revision editor");
    expect(document.activeElement).toBe(field);
    await act(() => {
      field.value = "Use the shorter heading";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });

    if (where === "another plan") other.focus();
    await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });

    expect(root.querySelector(".plan-revise")).toBeNull();
    expect(revise).not.toHaveBeenCalled();
    const again = root.querySelectorAll<HTMLButtonElement>(".plan-acts button")[1]!;
    expect(document.activeElement).toBe(where === "revision editor" ? again : other);
    await act(() => again.click());
    expect(root.querySelector<HTMLInputElement>(".plan-revise input")?.value).toBe("Use the shorter heading");
    expect(revise).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["start", "message"] as const)("reports unconfirmed %s only for the reviewed plan", async kind => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: (accepted: boolean) => void;
  let finishOld!: (accepted: boolean) => void;
  const held = new Promise<boolean>(resolve => { finish = resolve; });
  const retired = new Promise<boolean>(resolve => { finishOld = resolve; });
  const decide = vi.fn().mockReturnValueOnce(held).mockReturnValueOnce(retired);
  const original = { id: "same-plan", title: "Plan", summary: "Original summary", steps: [], createdAt: 1, status: "draft" } as const;
  const replacement = { ...original, summary: "Replacement summary" };
  const show = (plan: typeof original | typeof replacement) => act(() => render(<PlanCard
    plan={{ ...plan, steps: [] }} actions={kind === "start" ? { start: (_plan, mode) => decide(mode) } : { revise: (_plan, words) => decide(words) }} />, root));
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent === text)!;
  const field = () => root.querySelector("input");
  const display = () => root.querySelector('[role="status"]')?.textContent;
  const press = () => button(kind === "start" ? "Start" : "Send");
  const feedback = "Keep my exact revision wording.";
  try {
    await show(original);
    if (kind === "message") await act(() => {
      button("Ask for changes").click();
    });
    if (field()) await act(() => {
      field()!.value = feedback;
      field()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { press().click(); press().click(); });
    expect(display()).toBe("One moment…");
    await act(async () => { finish(false); await held; });
    expect(display()).toContain(`Mini couldn’t confirm this ${kind}.`);
    expect(root.textContent).not.toContain("A new plan is on its way");
    expect(root.textContent).not.toContain("Started.");
    expect(decide.mock.calls).toEqual([[kind === "start" ? undefined : feedback]]);
    if (kind === "message") expect(field()?.value).toBe(feedback);

    await act(() => { press().click(); });
    expect(decide).toHaveBeenCalledTimes(2);
    await show(replacement);
    await act(async () => { finishOld(false); await retired; });
    expect(display()).not.toContain("couldn’t confirm");
    expect(root.textContent).toContain("Replacement summary");
    expect(decide).toHaveBeenCalledTimes(2);
  } finally { finish(false); finishOld(false); await act(() => render(null, root)); root.remove(); }
});

it("preserves the dispatch warning when an approval was already saved on that same plan", async () => {
  const root = document.createElement("div");
  let finish!: (accepted: boolean) => void;
  const held = new Promise<boolean>(resolve => { finish = resolve; });
  const approve = vi.fn().mockReturnValue(held);
  const show = (status: "draft" | "approved") => act(() => render(<PlanCard plan={{
    id: "same-plan", title: "Plan", summary: "Same content", steps: [], status, createdAt: 1,
    ...(status === "approved" ? { approvedAt: 10 } : {}),
  }} actions={{ start: (_plan, mode) => approve(mode) }} />, root));
  try {
    await show("draft");
    await act(() => { [...root.querySelectorAll("button")].find(b => b.textContent === "Start")?.click(); });
    await show("approved");
    await act(async () => { finish(false); await held; });
    expect(root.querySelector(".plan-head")?.textContent).toContain("Stopped");
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Mini couldn’t confirm this start.");
    expect(root.textContent).not.toContain("Started.");
    expect(approve).toHaveBeenCalledTimes(1);
  } finally { finish(false); await act(() => render(null, root)); }
});

it.each(["approved", "executing"] as const)("keeps unsent feedback copyable when the same plan advances to %s", async status => {
  const root = document.body.appendChild(document.createElement("div"));
  const revise = vi.fn(), approve = vi.fn();
  const plan = { id: "reviewed", title: "Release plan", summary: "Original exact revision", steps: [], status: "draft" as const, createdAt: 1 };
  const word = "  Add a manual check for the last rollout step.  ";
  const show = (next: PlanArtifact) => act(() => render(<PlanCard plan={next} actions={{ start: (_plan, mode) => approve(mode), revise: (_plan, words) => revise(words) }} />, root));
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent === label);
  const recovery = () => root.querySelector<HTMLInputElement>('[aria-label="Unsent words about the plan"]');
  try {
    await show(plan);
    await act(() => button("Ask for changes")?.click());
    const editor = root.querySelector<HTMLInputElement>(".plan-revise input");
    if (!editor) throw new Error("Revision editor missing");
    await act(() => {
      editor.value = word;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await show({ ...plan, status, approvedAt: 2 });
    expect(recovery()?.value).toBe(word);
    expect(recovery()?.readOnly).toBe(true);
    expect(root.querySelector("form.plan-revise")).toBeNull();
    expect(button("Send")).toBeUndefined();
    expect(button("Start")).toBeUndefined();
    expect(revise).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();

    await show({ ...plan, summary: "Different content, same plan ID" });
    expect(recovery()).toBeNull();
    await act(() => button("Ask for changes")?.click());
    expect(root.querySelector<HTMLInputElement>(".plan-revise input")?.value).toBe("");
    expect(revise).not.toHaveBeenCalled();
  } finally { await act(() => render(null, root)); root.remove(); }
});

it("does not label attempted feedback unsent when the exact plan advances during an unconfirmed reply", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: (accepted: boolean) => void;
  const held = new Promise<boolean>(resolve => { finish = resolve; });
  const revise = vi.fn((_words: string) => held);
  const plan = { id: "reviewed", title: "Release plan", summary: "Original exact revision", steps: [], status: "draft" as const, createdAt: 1 };
  const show = (next: PlanArtifact) => act(() => render(<PlanCard plan={next} actions={{ revise: (_plan, words) => revise(words) }} />, root));
  const recovery = () => root.querySelector('[aria-label="Unsent words about the plan"]');
  const word = "Ask the reviewer about the fallback.";
  try {
    await show(plan);
    await act(() => root.querySelector<HTMLButtonElement>(".plan-acts button")?.click());
    const editor = root.querySelector<HTMLInputElement>(".plan-revise input");
    if (!editor?.form) throw new Error("Revision editor missing");
    const form = editor.form;
    await act(() => {
      editor.value = word;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(revise.mock.calls).toEqual([[word]]);
    await show({ ...plan, status: "approved", approvedAt: 2 });
    expect(recovery()).toBeNull();
    await act(async () => { finish(false); await held; });
    expect(recovery()).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Mini couldn’t confirm this message.");
    expect(revise).toHaveBeenCalledTimes(1);
  } finally { finish(false); await act(() => render(null, root)); root.remove(); }
});
