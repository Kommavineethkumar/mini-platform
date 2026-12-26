// @vitest-environment happy-dom
// Labs: While you were away (ui/awayRecapModel.ts, ui/AwayRecap.tsx). What a run did while its view was hidden: the
// snapshot taken when it went away, the recap read against it, the card that shows it and the switch that turns it on.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run, Step, TodoItem } from "../src/core/types";
import { AwayCard, AwayRecapCard, SETTLE_MS, useAwayRecap } from "../src/ui/AwayRecap";
import { AWAY_MIN_MS, type AwayRecap, awayRecap, awayRecapOn, awaySnapshot, awayWords, stepWord } from "../src/ui/awayRecapModel";
import type { Controller } from "../src/ui/controller";

let n = 0;
const tool = (o: Partial<Step> = {}): Step => ({ id: `s${++n}`, kind: "tool", action: "notes.read.v1", title: `Step ${n}`, status: "ok", startedAt: n, endedAt: n, ...o });
const todo = (status: TodoItem["status"]): TodoItem => ({ text: "x", status });
const run = (steps: Step[], o: Partial<Run> = {}): Run => ({ id: "r", conversationId: "c", title: "T", prompt: "p", status: "running", startedAt: 0, mode: "full", research: false, maxSteps: 25, steps, ...o }) as Run;
/** The recap, or the test fails here. */
const recap = (r: AwayRecap | null): AwayRecap => { if (!r) throw new Error("no recap"); return r; };

describe("awayRecap", () => {
  it("says nothing when the view was away only briefly", () => {
    const before = run([tool()]);
    const snap = awaySnapshot(before, 1000);
    expect(awayRecap(snap, run([...before.steps, tool()], { status: "done" }), 1000 + AWAY_MIN_MS - 1)).toBeNull();
  });

  it("says nothing when the run did not move", () => {
    const before = run([tool()]);
    expect(awayRecap(awaySnapshot(before, 0), before, 60_000)).toBeNull();
  });

  it("names where the run stands and the steps it took meanwhile", () => {
    const first = tool();
    const snap = awaySnapshot(run([first]), 0);
    const after = run([first, tool({ title: "Read the notes" }), tool({ title: "Wrote the summary" })], { status: "done" });
    const r = recap(awayRecap(snap, after, 6 * 60_000 + 12_000));
    expect(r.away).toBe("6m 12s");
    expect(r.head).toBe("The run finished.");
    expect(r.rows.map((x) => x.title)).toEqual(["Read the notes", "Wrote the summary"]);
    expect(r.more).toBe(0);
    expect(r.waiting).toBe(false);
  });

  it("names at most four steps and counts the rest", () => {
    const snap = awaySnapshot(run([]), 0);
    const r = recap(awayRecap(snap, run([tool(), tool(), tool(), tool(), tool(), tool()]), 60_000));
    expect(r.rows).toHaveLength(4);
    expect(r.more).toBe(2);
    expect(r.head).toBe("The run kept working.");
  });

  it("leaves model steps out: only the actions the run took are steps", () => {
    const snap = awaySnapshot(run([]), 0);
    const model: Step = { id: "m", kind: "model", title: "Model", status: "ok", startedAt: 1 };
    const r = recap(awayRecap(snap, run([model, tool()]), 60_000));
    expect(r.rows).toHaveLength(1);
  });

  it("says when the run waits for you, and when it got its answer", () => {
    const snap = awaySnapshot(run([tool()]), 0);
    const waiting = recap(awayRecap(snap, run([tool({ status: "waiting", title: "Send the mail" })], { status: "waiting" }), 60_000));
    expect(waiting.head).toBe("The run is waiting for you.");
    expect(waiting.waiting).toBe(true);
    expect(stepWord(waiting.rows[0]?.status ?? "")).toBe("waiting for you");
    const answered = recap(awayRecap(awaySnapshot(run([], { status: "waiting" }), 0), run([tool()]), 60_000));
    expect(answered.head).toBe("The run got its answer and kept going.");
  });

  it("counts checklist items done, files written and money spent", () => {
    const before = run([], { todo: [todo("done"), todo("pending")], files: [], cost: { usd: 0.1, unpriced: false } });
    const after = run([], { todo: [todo("done"), todo("done")], files: [{ action: "notes.write.v1", app: "notes", existed: false, at: 1 }], cost: { usd: 0.35, unpriced: false } });
    const r = recap(awayRecap(awaySnapshot(before, 0), after, 60_000));
    expect(r.extras).toEqual(["1 checklist item done", "1 file written", "$0.25 spent"]);
    expect(awayWords(r)).toBe("While you were away (1m): The run kept working. 1 checklist item done, 1 file written, $0.25 spent.");
  });

  it("leaves money out when the run's cost is not priced", () => {
    const before = run([], { cost: { usd: 0.1, unpriced: true } });
    const r = recap(awayRecap(awaySnapshot(before, 0), run([tool()], { cost: { usd: 0.4, unpriced: true } }), 60_000));
    expect(r.extras).toEqual([]);
  });

  it("masks a card number in a step's title", () => {
    const snap = awaySnapshot(run([]), 0);
    const r = recap(awayRecap(snap, run([tool({ title: "Pay with 4111 1111 1111 1111" })]), 60_000));
    expect(r.rows[0]?.title).not.toContain("4111 1111 1111 1111");
  });

  it("says when a run stopped at its step limit", () => {
    const snap = awaySnapshot(run([]), 0);
    expect(recap(awayRecap(snap, run([tool()], { status: "done", reason: "max_steps" }), 60_000)).head).toBe("The run stopped at its step limit.");
  });
});

describe("AwayCard", () => {
  let host: HTMLElement;
  beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); });
  afterEach(() => { render(null, host); host.remove(); });

  it("draws the time away, where the run stands, its steps and the rest, and Got it puts it away", () => {
    const done = vi.fn();
    const r: AwayRecap = { away: "4m", head: "The run finished.", rows: [{ id: "a", title: "Read the notes", status: "ok" }, { id: "b", title: "Send the mail", status: "denied" }], more: 3, extras: ["1 file written"], waiting: false };
    act(() => { render(<AwayCard recap={r} onDone={done} />, host); });
    const card = host.querySelector(".away");
    expect(card?.getAttribute("aria-label")).toBe("While you were away (4m): The run finished. 5 new steps, 1 file written.");
    expect(host.querySelector(".away-for")?.textContent).toBe("4m");
    expect([...host.querySelectorAll(".away-title")].map((e) => e.textContent)).toEqual(["Read the notes", "Send the mail"]);
    expect(host.querySelector('[data-status="denied"] .away-st')?.textContent).toBe("declined");
    expect(host.querySelector(".away-more")?.textContent).toBe("and 3 more steps");
    expect(host.querySelector(".away-extras")?.textContent).toBe("1 file written");
    act(() => { host.querySelector<HTMLButtonElement>(".away-foot button")?.click(); });
    expect(done).toHaveBeenCalledOnce();
  });
});

describe("AwayRecapCard", () => {
  let host: HTMLElement;
  let active: ((on: boolean) => void) | undefined;
  let clock = 0;
  const c = () => ({ mini: { settings: {}, onActive: (fn: (on: boolean) => void) => { active = fn; return () => { active = undefined; }; } } }) as unknown as Controller;
  beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); clock = 0; vi.useFakeTimers(); });
  afterEach(() => { render(null, host); host.remove(); vi.useRealTimers(); });

  it("shows nothing until the view goes away from a live run and comes back to one that moved", () => {
    const ctl = c();
    const first = tool();
    const now = () => clock;
    act(() => { render(<AwayRecapCard c={ctl} run={run([first])} now={now} />, host); });
    expect(host.querySelector(".away")).toBeNull();
    act(() => { active?.(false); });
    clock = 90_000;
    act(() => { active?.(true); });
    // Back, and the catch-up read brings the steps taken meanwhile.
    act(() => { render(<AwayRecapCard c={ctl} run={run([first, tool({ title: "Wrote the summary" })], { status: "done" })} now={now} />, host); });
    expect(host.querySelector(".away-now")?.textContent).toBe("The run finished.");
    expect(host.querySelector(".away-for")?.textContent).toBe("1m 30s");
    act(() => { host.querySelector<HTMLButtonElement>(".away-foot button")?.click(); });
    expect(host.querySelector(".away")).toBeNull();
  });

  it("holds still once settled, so steps taken while you watch are not counted as away", () => {
    const ctl = c();
    const first = tool();
    const now = () => clock;
    act(() => { render(<AwayRecapCard c={ctl} run={run([first])} now={now} />, host); });
    act(() => { active?.(false); });
    clock = 60_000;
    act(() => { active?.(true); });
    const second = tool();
    act(() => { render(<AwayRecapCard c={ctl} run={run([first, second])} now={now} />, host); });
    act(() => { vi.advanceTimersByTime(SETTLE_MS); });
    act(() => { render(<AwayRecapCard c={ctl} run={run([first, second, tool(), tool()])} now={now} />, host); });
    expect(host.querySelectorAll(".away-title")).toHaveLength(1);
  });

  it("takes no snapshot when the view goes away from a finished run", () => {
    const ctl = c();
    const now = () => clock;
    act(() => { render(<AwayRecapCard c={ctl} run={run([tool()], { status: "done" })} now={now} />, host); });
    act(() => { active?.(false); });
    clock = 60_000;
    act(() => { active?.(true); });
    act(() => { render(<AwayRecapCard c={ctl} run={run([tool()], { status: "done" })} now={now} />, host); });
    expect(host.querySelector(".away")).toBeNull();
  });
});

describe("the switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(awayRecapOn(undefined)).toBe(false);
    expect(awayRecapOn({ labsAwayRecap: "true" })).toBe(false);
    expect(awayRecapOn({ labsAwayRecap: true })).toBe(true);
  });

  it("follows the setting live", () => {
    const fns: ((v: unknown) => void)[] = [];
    const c = { mini: { settings: {}, on: (_: string, fn: (v: unknown) => void) => { fns.push(fn); return () => {}; } } } as unknown as Controller;
    let seen: boolean | undefined;
    const Probe = () => { seen = useAwayRecap(c); return null; };
    const host = document.createElement("div");
    act(() => { render(<Probe />, host); });
    expect(seen).toBe(false);
    act(() => { for (const fn of fns) fn({ labsAwayRecap: true }); });
    expect(seen).toBe(true);
    render(null, host);
  });
});
