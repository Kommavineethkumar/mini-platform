// @vitest-environment happy-dom
// Labs: Where the time went (ui/timeSplitModel.ts, ui/TimeSplit.tsx). The split of a run's time by what it was doing, the
// sentence that says it, the strip that draws it, and the loop recording when a step waited on the person (Step.waits).
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { Run, Step, WaitResult } from "../src/core/types";
import { TimeSplitStrip, useTimeSplit } from "../src/ui/TimeSplit";
import { type TimeSplit, namedParts, splitTime, spoken, timeSplitOn, timeWords, waitNote } from "../src/ui/timeSplitModel";
import type { Controller } from "../src/ui/controller";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const S = 1000;
/** The split, or the test fails here. */
const split = (r: Run, now: number): TimeSplit => { const t = splitTime(r, now); if (!t) throw new Error("no split"); return t; };
let n = 0;
const step = (o: Partial<Step> & Pick<Step, "kind" | "startedAt">): Step => ({ id: `s${++n}`, title: `Step ${n}`, status: "ok", ...o });
const run = (o: Partial<Run> & { steps: Step[] }): Run => ({ id: "r", conversationId: "c", title: "T", prompt: "p", status: "done", startedAt: 0, mode: "full", research: false, maxSteps: 25, ...o }) as Run;

describe("splitTime", () => {
  it("splits a finished run into thinking, tools and between, adding up to its length", () => {
    const t = split(run({ endedAt: 100 * S, steps: [step({ kind: "model", startedAt: 0, endedAt: 30 * S }), step({ kind: "tool", startedAt: 30 * S, endedAt: 70 * S }), step({ kind: "model", startedAt: 80 * S, endedAt: 100 * S })] }), 0);
    expect(t.total).toBe(100 * S);
    expect(t.parts).toEqual({ thinking: 50 * S, tools: 40 * S, between: 10 * S, waiting: 0 });
    expect(t.segments.map((s) => s.kind)).toEqual(["thinking", "tools", "between", "thinking"]);
    expect(t.segments.reduce((a, s) => a + (s.to - s.from), 0)).toBe(t.total);
  });

  it("counts an action's wait for an answer as waiting, not as the action's own time", () => {
    const t = split(run({ endedAt: 60 * S, steps: [step({ kind: "tool", startedAt: 0, endedAt: 60 * S, waits: [{ from: 5 * S, to: 50 * S }] })] }), 0);
    expect(t.parts.waiting).toBe(45 * S);
    expect(t.parts.tools).toBe(15 * S);
    expect(t.segments.map((s) => s.kind)).toEqual(["tools", "waiting", "tools"]);
    expect(t.longestWait).toMatchObject({ ms: 45 * S, title: expect.stringMatching(/^Step/) });
  });

  it("counts a question the agent asked as waiting for its whole length", () => {
    const t = split(run({ endedAt: 40 * S, steps: [step({ kind: "tool", virtual: "ask", startedAt: 10 * S, endedAt: 40 * S })] }), 0);
    expect(t.parts).toMatchObject({ waiting: 30 * S, between: 10 * S, tools: 0 });
  });

  it("gives overlapping time once: waiting before tools before thinking", () => {
    const t = split(run({ endedAt: 20 * S, steps: [step({ kind: "model", startedAt: 0, endedAt: 20 * S }), step({ kind: "tool", startedAt: 5 * S, endedAt: 15 * S, waits: [{ from: 8 * S, to: 12 * S }] })] }), 0);
    expect(t.parts).toEqual({ thinking: 10 * S, tools: 6 * S, waiting: 4 * S, between: 0 });
  });

  it("keeps a live run's open wait growing to now, and says since when", () => {
    const r = run({ status: "waiting", endedAt: undefined, steps: [step({ kind: "tool", status: "waiting", startedAt: 0, waits: [{ from: 2 * S }] })] });
    const t1 = split(r, 10 * S), t2 = split(r, 50 * S);
    expect(t1.parts.waiting).toBe(8 * S);
    expect(t2.parts.waiting).toBe(48 * S);
    expect(t2.waitingSince).toBe(2 * S);
    expect(timeWords(t2, true, 50 * S)).toBe("Waiting for you for 48s. So far 50s: 48s waiting for you and 2s using tools.");
  });

  it("ends an open wait at its step's end when the run was stopped mid-wait", () => {
    const t = split(run({ status: "stopped", endedAt: 30 * S, steps: [step({ kind: "tool", status: "stopped", startedAt: 0, endedAt: 20 * S, waits: [{ from: 5 * S }] })] }), 99 * S);
    expect(t.parts).toEqual({ tools: 5 * S, waiting: 15 * S, between: 10 * S, thinking: 0 });
    expect(t.waitingSince).toBeUndefined();
  });

  it("ignores steps before the run started, bad waits and time past the run's end; nothing to show is null", () => {
    expect(splitTime(run({ endedAt: 0, steps: [] }), 0)).toBeNull();
    const t = split(run({ startedAt: 10 * S, endedAt: 20 * S, steps: [step({ kind: "tool", startedAt: 0, endedAt: 5 * S }), step({ kind: "tool", startedAt: 10 * S, endedAt: 30 * S, waits: [{ from: Number.NaN }, { from: 15 * S, to: 99 * S }] })] }), 0);
    expect(t.total).toBe(10 * S);
    expect(t.parts).toEqual({ tools: 5 * S, waiting: 5 * S, thinking: 0, between: 0 });
  });
});

describe("the words", () => {
  it("names each real share, biggest first, and leaves small gaps out", () => {
    const t = split(run({ endedAt: 252 * S, steps: [step({ kind: "model", startedAt: 0, endedAt: 110 * S }), step({ kind: "tool", startedAt: 110 * S, endedAt: 250 * S, waits: [{ from: 160 * S, to: 250 * S }] })] }), 0);
    expect(namedParts(t).map((p) => p.kind)).toEqual(["thinking", "waiting", "tools"]);
    expect(timeWords(t, false, 0)).toBe("Took 4m 12s: 1m 50s thinking, 1m 30s waiting for you and 50s using tools.");
    expect(waitNote(t, false)).toBeNull();
  });

  it("names the step that kept it waiting longest when waiting was the largest share", () => {
    const t = split(run({ endedAt: 100 * S, steps: [step({ kind: "tool", title: "Send the mail", startedAt: 0, endedAt: 100 * S, waits: [{ from: 10 * S, to: 90 * S }] })] }), 0);
    expect(waitNote(t, false)).toBe('Most of the wait was on "Send the mail" (1m 20s).');
    expect(waitNote(t, false, "Send the •••• mail")).toBe('Most of the wait was on "Send the •••• mail" (1m 20s).');
    expect(waitNote(t, true)).toBeNull();
  });

  it.each([
    { lengths: [6, 5, 5], total: 16 },
    { lengths: [6, 6], total: 12 },
  ])("does not call a largest non-majority wait ‘most’ ($lengths)", ({ lengths, total }) => {
    let elapsed = 0;
    const steps = lengths.map((seconds, index) => {
      const startedAt = elapsed;
      elapsed += seconds * S;
      return step({
        kind: "tool", virtual: "ask", title: index === 0 ? "Review wording" : "Other review", startedAt, endedAt: elapsed,
      });
    });
    const t = split(run({ endedAt: elapsed, steps }), elapsed);
    expect(t.parts.waiting).toBe(total * S);
    expect(waitNote(t, false, "Review wording")).toBe('The longest total wait was on "Review wording" (6s).');
  });

  it("says durations plainly", () => {
    expect([spoken(400), spoken(5 * S), spoken(60 * S), spoken(61 * S), spoken(3600 * S), spoken(3720 * S)]).toEqual(["under a second", "5s", "1m", "1m 1s", "1h", "1h 2m"]);
  });

  it("is on only for true", () => {
    expect([timeSplitOn({ labsTimeSplit: true }), timeSplitOn({ labsTimeSplit: "true" }), timeSplitOn(undefined)]).toEqual([true, false, false]);
  });
});

describe("the strip", () => {
  let host: HTMLElement | undefined;
  afterEach(() => { if (host) { render(null, host); host.remove(); host = undefined; } });
  const mount = (vnode: Parameters<typeof render>[0]) => { host = document.createElement("div"); document.body.append(host); const el = host; act(() => render(vnode, el)); return el; };

  it("draws a segment for each stretch, a key and the sentence, with the strip hidden from screen readers", () => {
    const r = run({ endedAt: 100 * S, steps: [step({ kind: "model", startedAt: 0, endedAt: 50 * S }), step({ kind: "tool", startedAt: 50 * S, endedAt: 100 * S, waits: [{ from: 60 * S, to: 90 * S }] })] });
    const el = mount(<TimeSplitStrip run={r} now={0} />);
    const segs = [...el.querySelectorAll(".ts-seg")];
    expect(segs.map((s) => s.className)).toEqual(["ts-seg ts-thinking", "ts-seg ts-tools", "ts-seg ts-waiting", "ts-seg ts-tools"]);
    expect((segs[0] as HTMLElement).style.flexGrow).toBe(String(50 * S));
    expect(segs[2]?.getAttribute("title")).toBe("Waiting for you, 30s");
    expect(el.querySelector(".ts-strip")?.getAttribute("aria-hidden")).toBe("true");
    expect(el.querySelectorAll(".ts-key li")).toHaveLength(3);
    expect(el.querySelector(".ts-words")?.textContent).toBe("Took 1m 40s: 50s thinking, 30s waiting for you and 20s using tools.");
  });

  it("marks a run that waits on you now", () => {
    const r = run({ status: "waiting", steps: [step({ kind: "tool", status: "waiting", startedAt: 0, waits: [{ from: 0 }] })] });
    const el = mount(<TimeSplitStrip run={r} now={7 * S} />);
    expect(el.querySelector(".ts")?.hasAttribute("data-waiting")).toBe(true);
    expect(el.querySelector(".ts-words")?.textContent).toMatch(/^Waiting for you for 7s\./);
  });

  it("draws nothing for a run with no time", () => {
    const el = mount(<TimeSplitStrip run={run({ endedAt: 0, steps: [] })} now={0} />);
    expect(el.innerHTML).toBe("");
  });

  it("follows the Labs switch live", () => {
    const fns: ((v: unknown) => void)[] = [];
    const c = { mini: { settings: {}, on: (_: string, fn: (v: unknown) => void) => { fns.push(fn); return () => {}; } } } as unknown as Controller;
    let seen: boolean[] = [];
    function Probe() { seen.push(useTimeSplit(c)); return null; }
    mount(<Probe />);
    expect(seen.at(-1)).toBe(false);
    act(() => { for (const f of fns) f({ labsTimeSplit: true }); });
    expect(seen.at(-1)).toBe(true);
    seen = [];
  });
});

describe("the loop records waits", () => {
  it("keeps one wait from when the request went pending to when it was answered, across a long-poll round", async () => {
    const p = new FakePlatform({ actions: [action("notes.delete.v1", "destructive")], script: [[tool("x", "notes__delete__v1", {}), done("tool_use")], [text("done"), done()]] });
    p.invokeImpl = async () => ({ status: "pending", invocation: "i", request: "req_1", expiresAt: 9e12 });
    let rounds = 0;
    p.waitRequest = async (): Promise<WaitResult> => (++rounds < 3 ? { status: "pending" } : { status: "allowed", result: { status: "ok", invocation: "i", output: { ok: true } } });
    const out = await runTurn(p, { conversationId: "c1", text: "delete it", options: opts() });
    const s = out.run.steps.find((x) => x.kind === "tool");
    const w = s?.waits?.[0];
    expect(rounds).toBe(3);
    expect(s?.waits).toHaveLength(1);
    expect(w?.to).toBeGreaterThan(w?.from ?? Number.POSITIVE_INFINITY);
    expect(w?.from).toBeGreaterThanOrEqual(s?.startedAt ?? Number.POSITIVE_INFINITY);
  });

  it("records no wait for an action that ran without asking", async () => {
    const p = new FakePlatform({ actions: [action("notes.list.v1", "none")], script: [[tool("x", "notes__list__v1", {}), done("tool_use")], [text("done"), done()]] });
    const out = await runTurn(p, { conversationId: "c2", text: "list", options: opts() });
    expect(out.run.steps.find((x) => x.kind === "tool")?.waits).toBeUndefined();
  });
});
