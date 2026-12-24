// @vitest-environment happy-dom
// The AI model does not answer: Builder says so while it waits, does not start a second round once Mini has given up, and then
// says how often it was asked and what to do, with the person's words a press away.
import { MiniApiError, type ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "../src/core/app/engine";
import { noAnswerWords, QUIET_LINE, QUIET_MS, triesMade } from "../src/core/app/noAnswer";
import { draftOf } from "../src/core/blueprints";
import { BuildStage, StageBusy } from "../src/ui/BuildProgress";
import { Thread } from "../src/ui/Thread";

const busy = (detail: Record<string, unknown> = { attempts: 4, status: 503 }) => new MiniApiError("upstream_error", "The model is busy.", 502, detail);
const request = (model: Parameters<typeof runTurn>[0]["model"], more: object = {}) =>
  ({ draft: draftOf("focus"), ask: "A tally counter", model, signal: new AbortController().signal, emit: () => {}, plan: true, ...more });

describe("why the model gave no answer", () => {
  it("says how many times it was asked, its own words, and what to do", () => {
    expect(noAnswerWords(busy())).toBe("Your AI model didn't answer. Mini asked it 4 times. It said: “The model is busy.” Wait a minute and try again, or choose another model in Settings.");
    expect(noAnswerWords(busy({ attempts: 2, retryAfterMs: 5 * 60_000 }))).toContain("Wait 5 minutes and try again");
    expect(noAnswerWords(busy({ attempts: 2, retryAfterMs: 3 * 3_600_000 }))).toContain("Wait about 3 hours and try again");
  });
  it("leaves any other error in its own words, and never says nothing", () => {
    expect(noAnswerWords(busy({ attempts: 1 }))).toBe("The model is busy.");
    expect(noAnswerWords(new Error(""))).toBe("Your AI model didn't answer. Try again in a moment.");
    expect(triesMade("x")).toBeUndefined();
  });
});

describe("the turn while nothing comes back", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it("tells when a request has been quiet for a while, and ends after one round of tries", async () => {
    const told: boolean[] = [];
    let calls = 0;
    // biome-ignore lint/correctness/useYield: it never gets as far as a word
    const model = async function* (): AsyncIterable<ModelChunk> {
      calls++;
      await new Promise((r) => setTimeout(r, 23_000));
      throw busy();
    };
    const done = runTurn(request(model, { onQuiet: (q: boolean) => told.push(q) })).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(QUIET_MS - 1);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(told).toEqual([true]);
    await vi.advanceTimersByTimeAsync(23_000);
    expect(triesMade(await done)).toBe(4);
    expect(told).toEqual([true, false]);
    expect(calls).toBe(1);
  });
  it("says nothing when the first word comes in time", async () => {
    const told: boolean[] = [];
    // biome-ignore lint/correctness/useYield: only the wait matters
    const model = async function* (): AsyncIterable<ModelChunk> {
      await new Promise((r) => setTimeout(r, 1000));
      throw new Error("No.");
    };
    const done = runTurn(request(model, { onQuiet: (q: boolean) => told.push(q) })).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(30_000);
    await done;
    expect(told).toEqual([]);
  });
});

describe("what a person sees while it waits", () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
  afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const thread = (quiet: boolean) => act(async () => {
    render(h(Thread, { turns: [], head: -1, running: { ask: "Add a map", progress: "Reading your request…", quiet }, onSend: () => {}, onStop: () => {}, onFix: () => {}, onAllow: () => {}, onNotNow: () => {} } as never), root);
  });
  it("adds the line under the step, only while it is quiet", async () => {
    await thread(false);
    expect(root.textContent).not.toContain(QUIET_LINE);
    await thread(true);
    expect(root.querySelector(".bd-turn-quiet[role=status]")?.textContent).toBe(QUIET_LINE);
  });
  it("says it over the app and on the first build's stage too, for a window that has no chat in sight", async () => {
    await act(async () => { render(h("div", null, h(StageBusy, { quiet: true }), h(BuildStage, { quiet: true })), root); });
    expect(root.querySelector(".bd-stage-busy")?.textContent).toBe(`Reading your request. ${QUIET_LINE}`);
    expect(root.querySelector(".bd-build-quiet")?.textContent).toBe(QUIET_LINE);
  });
});
