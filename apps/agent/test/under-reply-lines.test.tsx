// @vitest-environment happy-dom
// AGT-02 · what sits under a finished reply stays quiet: the thinking row says only how long it thought, answered
// requests fold into one disclosure when there are several (and every line stays inside it), and the sources are a plain
// label and links directly under the reply, above the footer.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Run, Source, Step } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { ResultView, RunBody } from "../src/ui/parts";

const step = (id: string, p: Partial<Step> = {}): Step => ({ id, kind: "tool", title: id, status: "ok", startedAt: 0, ...p });
const base = {
  id: "r1", conversationId: "c1", title: "Q3", prompt: "Compare", startedAt: 1000, endedAt: 9000, mode: "ask", research: false, maxSteps: 25, status: "done",
  tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", steps: [], segments: [],
} as unknown as Run;
const approved = (id: string, title: string, o: Partial<Step> = {}): Step => step(id, { request: `req_${id}`, title, ...o });
const withSteps = (steps: Step[], extra: Partial<Run> = {}): Run => ({
  ...base, steps, segments: [...steps.map((s) => ({ type: "step" as const, stepId: s.id })), { type: "text", text: "Done." }], ...extra,
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const show = async (run: Run) => {
  const c = { state: { runs: {}, sessions: {} }, subscribeRun: () => () => {} } as unknown as Controller;
  await act(async () => { render(<RunBody run={run} c={c} />, root); });
};
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim();

it("says only how long it thought on the thinking row, and keeps the length in the tooltip", async () => {
  const model = step("m1", { kind: "model", action: "model", startedAt: 0, endedAt: 8000 });
  const reasoning = "x".repeat(900);
  await show({ ...base, steps: [model], segments: [{ type: "thinking", text: reasoning }, { type: "text", text: "Done." }] } as Run);
  const summary = root.querySelector(".think summary");
  expect(text(summary)).toBe("Thought for 8s");
  expect(summary?.textContent).not.toMatch(/characters|short/i);
  expect(summary?.getAttribute("title")).toBe("0.9k characters");
  const body = root.querySelector<HTMLElement>(".think-body");
  expect(body?.textContent).toBe(reasoning);
  expect([body?.tabIndex, body?.getAttribute("role"), body?.getAttribute("aria-label")]).toEqual([0, "group", "Reasoning"]); // it scrolls
});

it("lets the keyboard into what a step was given and what it gave back, which scroll", async () => {
  for (const [value, label] of [["Row\n".repeat(80), undefined], [{ rows: Array.from({ length: 80 }, (_, i) => i) }, "Input"]] as const) {
    await act(async () => { render(<ResultView value={value} label={label} />, root); });
    const box = root.querySelector<HTMLElement>(".result");
    expect([box?.tabIndex, box?.getAttribute("role"), box?.getAttribute("aria-label")]).toEqual([0, "group", label ?? "Result"]);
  }
});

it("says a short summary in the tooltip, not on the line", async () => {
  await show({ ...base, segments: [{ type: "thinking", text: "Brief." }, { type: "text", text: "Done." }] } as Run);
  const summary = root.querySelector(".think summary");
  expect(text(summary)).toBe("Reasoning");
  expect(summary?.getAttribute("title")).toBe("Short summary");
});

it("leaves one answered request as the one quiet line it was, with Approved when nobody is named", async () => {
  await show(withSteps([approved("a", "Click on the page")]));
  expect([...root.querySelectorAll(".ask-answered")].map((e) => e.textContent)).toEqual(["Approved: Click on the page"]);
  expect(root.querySelector("details.ask-fold")).toBeNull();
});

it("keeps You allowed where the record says who decided", async () => {
  await show(withSteps([approved("a", "Create a note", { resolvedBy: "person" })]));
  expect(root.querySelector(".ask-answered")?.textContent).toBe("You allowed: Create a note");
});

it("folds several answered requests in a row into one disclosure that keeps every line", async () => {
  await show(withSteps([approved("a", "Click on the page"), approved("b", "Type in a field", { resolvedBy: "person" }), approved("c", "Press a key")]));
  const fold = root.querySelector<HTMLDetailsElement>("details.ask-fold");
  expect(text(fold?.querySelector("summary"))).toBe("Approved 3 actions");
  expect(fold?.open).toBe(false);
  // The permission trail stays reachable: every line is inside the disclosure, in order, with its tooltip.
  expect([...(fold?.querySelectorAll(".ask-fold-line") ?? [])].map((e) => e.textContent)).toEqual([
    "Approved: Click on the page", "You allowed: Type in a field", "Approved: Press a key",
  ]);
  expect([...(fold?.querySelectorAll(".ask-fold-line") ?? [])].map((e) => e.getAttribute("title"))).toEqual([
    "Approved: Click on the page", "You allowed: Type in a field", "Approved: Press a key",
  ]);
  // Nothing sits beside it: one quiet line for the block.
  expect(root.querySelectorAll(".ask-fold-line")).toHaveLength(3);
  expect([...root.children].filter((e) => e.classList.contains("ask-answered"))).toHaveLength(0);
  // It is a real disclosure: a summary a keyboard reaches, which opens the details.
  fold?.querySelector("summary")?.click();
  expect(fold?.querySelector("summary")?.tagName).toBe("SUMMARY");
});

it("does not call a mix of answers and refusals approvals", async () => {
  await show(withSteps([approved("a", "Click on the page"), approved("b", "Send a mail", { status: "denied", error: "The person denied it.", resolvedBy: "person" })]));
  const summary = text(root.querySelector("details.ask-fold summary"));
  expect(summary).toBe("2 requests answered");
  expect(text(root.querySelector("details.ask-fold"))).toContain("You declined: Send a mail");
});

const src = (n: number): Source[] => Array.from({ length: n }, (_, i) => ({ url: `https://site${i}.example/page`, title: `Page ${i}` }) as Source);

it("puts the sources directly under the reply, above the footer, as a plain label", async () => {
  await show({ ...base, segments: [{ type: "text", text: "Done." }], sources: src(1) } as Run);
  const box = root.querySelector('[aria-label="Sources"]');
  expect(text(box?.querySelector(".sources-label"))).toBe("Sources (1)");
  expect(box?.querySelector(".chip.sources-label, .chip .sources-label")).toBeNull();
  expect(box?.querySelectorAll("a.chip")).toHaveLength(1);
  const foot = root.querySelector(".run-foot");
  const follows = (a: Element | null | undefined, b: Element | null | undefined) => !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(follows(root.querySelector(".msg-agent"), box)).toBe(true);
  // The reply's own buttons lead the one line under it.
  expect(foot?.firstElementChild?.className).toBe("msg-actions");
  expect(follows(box, foot)).toBe(true);
});

it("says how many more sources there are past the eighth", async () => {
  await show({ ...base, segments: [{ type: "text", text: "Done." }], sources: src(11) } as Run);
  const box = root.querySelector('[aria-label="Sources"]');
  expect(text(box?.querySelector(".sources-label"))).toBe("Sources (11)");
  expect(box?.querySelectorAll("a.chip")).toHaveLength(8);
  expect(text(box?.querySelector(".sources-more"))).toBe("+3 more");
  render(null, root);
  await show({ ...base, segments: [{ type: "text", text: "Done." }], sources: src(8) } as Run);
  expect(root.querySelector(".sources-more")).toBeNull();
});
