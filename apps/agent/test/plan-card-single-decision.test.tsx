// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { PlanCard } from "../src/ui/PlanReviewCards";

it("takes only the first decision when normal and full-auto approvals arrive before repaint", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const approve = vi.fn();
  try {
    await act(() => render(<PlanCard plan={{ id: "plan_1", title: "Synthetic plan", summary: "", steps: [], status: "draft", createdAt: 1 }} onApprovePlan={approve} />, root));
    const buttons = [...root.querySelectorAll<HTMLButtonElement>("button")];
    const normal = buttons.find((b) => b.textContent?.includes("Approve & Execute"));
    const full = buttons.find((b) => b.textContent?.includes("Approve (Full auto)"));
    if (!normal || !full) throw new Error("Expected both approval choices");
    await act(() => { normal.click(); full.click(); });
    expect(approve.mock.calls).toEqual([[undefined]]);
    expect(root.textContent).not.toContain("without asking");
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
    await act(() => render(<PlanCard plan={{ id: "plan_1", title: "Synthetic plan", summary: "", steps: [], status: "draft", createdAt: 1 }} onRevisePlan={revise} />, root));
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
    await act(() => render(<PlanCard plan={{ id: "plan_1", title: "Synthetic plan", summary: "", steps: [], status: "draft", createdAt: 1 }} onRevisePlan={revise} />, root));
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
    await act(() => render(<div><PlanCard plan={plan} onRevisePlan={revise} />
      <PlanCard plan={{ ...plan, id: "second-plan", title: "Second synthetic plan" }} onRevisePlan={revise} /></div>, root));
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
    expect(document.activeElement).toBe(where === "revision editor" ? opened : other);
    await act(() => opened.click());
    expect(root.querySelector<HTMLInputElement>(".plan-revise input")?.value).toBe("Use the shorter heading");
    expect(revise).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["approval", "revision request"] as const)("reports unconfirmed %s only for the reviewed plan", async kind => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: (accepted: boolean) => void;
  let finishOld!: (accepted: boolean) => void;
  const held = new Promise<boolean>(resolve => { finish = resolve; });
  const retired = new Promise<boolean>(resolve => { finishOld = resolve; });
  const decide = vi.fn().mockReturnValueOnce(held).mockReturnValueOnce(retired);
  const original = { id: "same-plan", title: "Plan", summary: "Original summary", steps: [], createdAt: 1, status: "draft" } as const;
  const replacement = { ...original, summary: "Replacement summary" };
  const show = (plan: typeof original | typeof replacement) => act(() => render(<PlanCard
    plan={{ ...plan, steps: [] }} onApprovePlan={kind === "approval" ? decide : undefined}
    onRevisePlan={kind === "revision request" ? decide : undefined} />, root));
  const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent === text)!;
  const field = () => root.querySelector("input");
  const display = () => root.querySelector('[role="status"]')?.textContent;
  const press = () => button(kind === "approval" ? "Approve & Execute" : "Send feedback");
  const feedback = "Keep my exact revision wording.";
  try {
    await show(original);
    if (kind === "revision request") await act(() => {
      button("Revise…").click();
    });
    if (field()) await act(() => {
      field()!.value = feedback;
      field()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => { press().click(); press().click(); });
    expect(display()).toBe("Checking the plan…");
    await act(async () => { finish(false); await held; });
    expect(display()).toContain(`Mini couldn’t confirm this ${kind}.`);
    expect(root.textContent).not.toContain("Sent back for changes.");
    expect(root.textContent).not.toContain("Starting the plan");
    expect(decide.mock.calls).toEqual([[kind === "approval" ? undefined : feedback]]);
    if (kind === "revision request") expect(field()?.value).toBe(feedback);

    await act(() => { press().click(); });
    expect(decide).toHaveBeenCalledTimes(2);
    await show(replacement);
    await act(async () => { finishOld(false); await retired; });
    expect(display()).not.toContain("couldn’t confirm");
    expect(root.textContent).toContain("Replacement summary");
    expect(decide).toHaveBeenCalledTimes(2);
  } finally { finish(false); finishOld(false); await act(() => render(null, root)); root.remove(); }
});

it.each(["Revise toggle", "Escape"] as const)("keeps submitted feedback open across a pending %s dismissal", async method => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: (accepted: boolean) => void;
  const held = new Promise<boolean>(resolve => { finish = resolve; });
  const revise = vi.fn(() => held);
  const field = () => root.querySelector<HTMLInputElement>(".plan-revise input");
  const wording = "Keep my exact feedback until the check finishes.";
  try {
    await act(() => render(<PlanCard plan={{ id: "plan_1", title: "Synthetic plan", summary: "", steps: [], status: "draft", createdAt: 1 }} onRevisePlan={revise} />, root));
    const toggle = root.querySelector<HTMLButtonElement>(".plan-acts button")!;
    const dismiss = () => method === "Revise toggle" ? toggle.click()
      : field()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await act(() => toggle.click());
    await act(() => { dismiss(); });
    expect(field()).toBeNull();
    expect(revise).not.toHaveBeenCalled();
    await act(() => toggle.click());
    const input = field()!;
    await act(() => {
      input.value = wording;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => {
      input.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      dismiss();
    });
    expect(revise).toHaveBeenCalledExactlyOnceWith(wording);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Checking the plan…");
    expect(field()?.value).toBe(wording);
    await act(async () => { finish(false); await held; });
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Mini couldn’t confirm this revision request.");
    expect(field()?.value).toBe(wording);
    expect(field()?.disabled).toBe(false);
    await act(() => { dismiss(); });
    expect(field()).toBeNull();
    await act(() => toggle.click());
    expect(field()?.value).toBe(wording);
    expect(revise).toHaveBeenCalledTimes(1);
  } finally { finish(false); await act(() => render(null, root)); root.remove(); }
});

it("preserves the dispatch warning when an approval was already saved on that same plan", async () => {
  const root = document.createElement("div");
  let finish!: (accepted: boolean) => void;
  const held = new Promise<boolean>(resolve => { finish = resolve; });
  const approve = vi.fn().mockReturnValue(held);
  const show = (status: "draft" | "approved") => act(() => render(<PlanCard plan={{
    id: "same-plan", title: "Plan", summary: "Same content", steps: [], status, createdAt: 1,
    ...(status === "approved" ? { approvedAt: 10 } : {}),
  }} onApprovePlan={approve} />, root));
  try {
    await show("draft");
    await act(() => { [...root.querySelectorAll("button")].find(b => b.textContent === "Approve & Execute")?.click(); });
    await show("approved");
    await act(async () => { finish(false); await held; });
    expect(root.textContent).toContain("Approved");
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Mini couldn’t confirm this approval.");
    expect(root.textContent).not.toContain("Starting the plan");
    expect(approve).toHaveBeenCalledTimes(1);
  } finally { finish(false); await act(() => render(null, root)); }
});
