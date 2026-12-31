// @vitest-environment happy-dom
// A failed or cut-short answer in the thread (src/ui/runFailure.ts, parts.tsx): plain words, the one button that helps, and
// the service's own message one press away.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { troubleOf } from "../src/core/backup-model";
import type { Run } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { RunBody } from "../src/ui/parts";
import { noAnswer, runFailure, runFailureWords } from "../src/ui/runFailure";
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
  /** As the host hands a refusal over: the service's sentence, or what it sent in its place, with the status beside it. */
  const refused = (error: string, status?: number) => runFailure(run({ error, attempts: [{ attempt: 1, startedAt: 1, trouble: troubleOf(Object.assign(new Error(error), { code: "upstream_error", detail: { status, attempts: 1 } })) }] } as Partial<Run>));
  it.each([
    [401, "No auth credentials found", "did not let your account or key do this", "settings"],
    [401, "the provider returned an error without a message", "did not let your account or key do this", "settings"],
    [402, "This request requires more credits, or fewer max_tokens.", "no credit left", "settings"],
    [403, "<html><head><title>403 Forbidden</title></head></html>", "network may be in the way", "settings"],
    [403, "Country, region, or territory not supported", "not offered in the country", "model"],
    [404, "404 page not found", "did not find the AI service at the address", "settings"],
    [404, 'model "qwen9" not found, try pulling it first', "not available to your account", "model"],
    [413, "<html>\r\n<head><title>413 Request Entity Too Large</title></head></html>", "Take out a file or picture", "retry"],
    [413, "Request exceeds the maximum size", "Take out a file or picture", "retry"],
    [429, "Request too large for gpt-5 in organization org-1 on tokens per min (TPM): Limit 30000, Requested 50000.", "more than your account with the AI service may send", "model"],
    [500, "the provider returned an error without a message", "busy right now", "retry"],
    [504, "<html><head><title>504 Gateway Time-out</title></head></html>", "busy right now", "retry"],
    [400, "the provider returned an error without a message", "without saying why", "retry"],
    [400, "registry.ollama.ai/library/gemma:2b does not support tools", "can only chat", "model"],
    [400, "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).", "too long", "retry"],
    [undefined, "the connection to the provider was lost: peer closed connection without sending TLS close_notify", "connection to the AI service was lost", "retry"],
    [undefined, "could not reach the ollama provider `ollama`: io: Connection refused (os error 111)", "Check that Ollama is running", "retry"],
  ])("%s %s", (status, error, words, help) => {
    expect(refused(error, status)?.text).toContain(words);
    expect(refused(error, status)?.help).toBe(help);
  });
  it("says that a fault of Mini's own is not the person's message, without a programmer's words", () => {
    for (const error of ["Cannot read properties of undefined (reading 'x')", "e.map is not a function", "[object Object]"]) expect(runFailure({ error })?.text).toBe("Something in Mini did not work. It was not your message. Try again.");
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

describe("a run that ended without a word", () => {
  const step = (over: object = {}) => [{ id: "s1", kind: "tool", action: "files.read.v1", title: "Read a file", status: "ok", startedAt: 1, endedAt: 2, ...over }] as unknown as Run["steps"];
  const line = () => host.querySelector(".run-stopped")?.textContent;
  it("says so, on screen and aloud, instead of showing nothing", async () => {
    const r = run({ status: "done", reason: "end_turn", segments: [{ type: "thinking", text: "hmm" }] } as Partial<Run>);
    await show(r);
    expect(line()).toBe("The model did not write an answer. Try again, or choose another model.");
    expect(runSaid({ runs: { r1: r } } as never, r)?.text).toBe(line());
  });
  it("does not suggest trying again once steps were taken: they would be taken twice", async () => {
    await show(run({ status: "done", reason: "end_turn", steps: step(), segments: [{ type: "step", stepId: "s1" }] } as Partial<Run>));
    expect(line()).toBe("The model ended without writing an answer. Ask it what it found or did.");
  });
  it("keeps quiet about an answer, a card, and a scheduled run", () => {
    const ended = (over: object) => noAnswer(run({ status: "done", reason: "end_turn", ...over } as Partial<Run>));
    expect(ended({ segments: [{ type: "text", text: "Yes." }] })).toBeUndefined();
    expect(ended({ steps: step({ surface: {} }) })).toBeUndefined();
    expect(ended({ triggerSource: "schedule" })).toBeUndefined();
    expect(ended({ status: "running" })).toBeUndefined();
  });
});
