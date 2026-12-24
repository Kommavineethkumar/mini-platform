// @vitest-environment happy-dom
// A failed or cut-short answer in the thread (src/ui/runFailure.ts, parts.tsx): plain words, the one button that helps, and
// the service's own message one press away.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Run } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { RunBody } from "../src/ui/parts";
import { runFailureWords } from "../src/ui/runFailure";
import { runSaid } from "../src/ui/runSaid";

let host: HTMLElement;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
afterEach(() => { render(null, host); host.remove(); });

const run = (over: Partial<Run>): Run => ({
  id: "r1", conversationId: "c1", title: "Bills", prompt: "Sum up my bills", status: "error", mode: "ask", origin: "ui", research: false, maxSteps: 20,
  startedAt: 1, endedAt: 2, steps: [], segments: [], grantsUsed: [], sources: [], ...over,
} as unknown as Run);
const show = async (r: Run) => {
  const calls: string[] = [];
  const c = {
    state: { runs: { r1: r }, conv: { id: "c1", title: "Bills", lastRunId: "r1", lastStatus: r.status, items: [], history: [] }, sessions: {}, actions: [] },
    mini: { settings: {}, ui: { openView: (v: { view: string; params?: { section?: string } }) => { calls.push(`${v.view}:${v.params?.section}`); } }, on: () => () => undefined },
    retryRun: async () => { calls.push("retry"); return true; }, continueRun: async () => { calls.push("continue"); return true; }, set: () => undefined,
  } as unknown as Controller;
  await act(() => render(<RunBody run={r} c={c} />, host));
  return calls;
};
const buttons = () => [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());
const press = (t: string) => act(() => { const b = [...host.querySelectorAll("button")].find((x) => x.textContent?.trim() === t); if (!b) throw new Error(`no ${t}`); b.click(); });

describe("why an answer failed, in plain words", () => {
  it.each([
    ["Incorrect API key provided: sk-abc***.", "did not accept your key", "settings"],
    ["invalid x-api-key", "did not accept your key", "settings"],
    ["You exceeded your current quota, please check your plan and billing details.", "no credit left", "settings"],
    ["Your credit balance is too low to access the API.", "no credit left", "settings"],
    ["You exceeded your current quota, please check your plan and billing details. Please retry in 32.1s.", "too many requests", "retry"],
    ["Rate limit reached for requests per min.", "too many requests", "retry"],
    ["The server is overloaded. Please try again later.", "busy right now", "retry"],
    ["error sending request for url (http://127.0.0.1:9/v1)", "could not reach the AI service", "retry"],
    ["This model's maximum context length is 8192 tokens.", "too long", "retry"],
    ["The model stream timed out: nothing arrived for 90s", "stopped answering", "retry"],
  ])("%s", (error, words, help) => {
    expect(runFailureWords(error)?.text).toContain(words);
    expect(runFailureWords(error)?.help).toBe(help);
  });
  it("leaves a failure it does not know as it came", () => {
    for (const e of ["the model went away", "", undefined]) expect(runFailureWords(e)).toBeUndefined();
  });
  it("offers the way to the key first, keeps Retry, and keeps the exact message one press away", async () => {
    const calls = await show(run({ error: "Incorrect API key provided: sk-abc***." }));
    expect(host.querySelector(".run-error-words")?.textContent).toMatch(/^The AI service did not accept your key\./);
    expect(host.querySelector("details.run-error-exact")?.textContent).toContain("Incorrect API key provided");
    await press("Open AI settings");
    await press("Retry");
    expect(calls).toEqual(["settings:models", "retry"]);
  });
  it("offers Retry alone when only time helps", async () => {
    await show(run({ error: "The server is overloaded." }));
    expect(buttons()).toContain("Retry");
    expect(buttons()).not.toContain("Open AI settings");
  });
  it("is read aloud in the same words", () => {
    const r = run({ error: "The server is overloaded." });
    expect(runSaid({ runs: { r1: r } } as never, r)?.text).toMatch(/^The agent could not answer\. The AI service is busy right now\./);
  });
});

it("an answer cut off at its length limit offers Continue first, and still Retry", async () => {
  const calls = await show(run({ status: "stopped", reason: "output_limit", segments: [{ type: "text", text: "Half an ans" }] } as Partial<Run>));
  const first = host.querySelector(".halted-acts > .btn");
  expect(first?.textContent?.trim()).toBe("Continue");
  expect(buttons()).toContain("Retry");
  await press("Continue");
  expect(calls).toEqual(["continue"]);
});
