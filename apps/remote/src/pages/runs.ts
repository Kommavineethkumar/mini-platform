// Presses a person's own button: its steps, one after the other, each through the command Remote's other buttons use. A step that asks
// (a form, "Run it?", an approval in Needs you) asks as it does when pressed on its own, and the ones after it wait. The first step that
// does not go well ends the run with a plain reason; it can be tried again from there. Leaving the page does not end a run, closing Remote does.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { answerOf, type Answer } from "../answer";
import { displayedActionContext } from "../client";
import type { FormValues } from "../model";
import type { RemoteCommandResult } from "../protocol";
import type { RemoteCtl } from "../ui/state";
import { stepAsks, stepConfirm, stepInput, stepNow, stepTitle, type PageButton, type Step } from "./model";

export type StepState = "wait" | "run" | "ask" | "allow" | "done" | "failed" | "skipped";
export interface RunStep { title: string; appName: string; state: StepState }
export interface Run {
  /** One for each press. */
  id: number;
  button: PageButton;
  steps: RunStep[];
  /** `ask`: a form or a question is open. `allow`: it waits in Needs you. `again`: answered elsewhere, so the person says whether to go on. */
  state: "run" | "ask" | "allow" | "again" | "done" | "failed" | "stopped";
  /** What went wrong, or what it waits for. */
  say?: string;
  answer?: Answer;
}
export const isLive = (r: Run | undefined): boolean => !!r && ["run", "ask", "allow", "again"].includes(r.state);

/** How long a run that went well stays on its button, and one of several steps in its list. */
export const DONE_MS = 2600;
export const DONE_LIST_MS = 5000;
/** A request the computer has made reaches this Remote within this time. */
const SEEN_MS = 8000;

export interface Runs {
  /** The last run of each button, by its id, until it is put away. */
  of(buttonId: string): Run | undefined;
  all: Run[];
  /** `aloud`: nothing on screen lists the steps, so a failure is said as a notice. */
  press(b: PageButton, opts?: { aloud?: boolean }): void;
  stop(buttonId: string): void;
  /** Go on after a request that was answered elsewhere. */
  goOn(buttonId: string): void;
  /** From the step that did not go well. */
  again(buttonId: string): void;
  close(buttonId: string): void;
}

interface Live { stopped: boolean; go: boolean; aloud: boolean; typed: Map<number, { input: Record<string, unknown>; values: FormValues }> }
const contextOf = (c: RemoteCtl) => JSON.stringify(displayedActionContext(c.snapshot));

export function useRuns(ctl: RemoteCtl): Runs {
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const now = useRef(ctl);
  now.current = ctl;
  const kept = useRef(runs);
  kept.current = runs;
  const live = useRef(new Map<number, Live>());
  const nextId = useRef(1);
  // What was typed into a form whose step did not run, for the next try.
  const typedAt = useRef(new Map<string, Live["typed"]>());
  const waiting = useRef(new Set<() => void>());
  const gone = useRef(false);
  // What a run waits for (a form that closes, a request that is answered) shows in the next drawing of Remote.
  useEffect(() => { for (const f of [...waiting.current]) f(); });
  useEffect(() => () => { gone.current = true; for (const l of live.current.values()) l.stopped = true; for (const f of [...waiting.current]) f(); }, []);

  const until = useCallback((ok: (c: RemoteCtl) => boolean, ms?: number) => new Promise<void>((done) => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const look = () => { if (gone.current || ok(now.current)) end(); };
    const end = () => { waiting.current.delete(look); if (t) clearTimeout(t); done(); };
    waiting.current.add(look);
    if (ms) t = setTimeout(end, ms);
    look();
  }), []);
  const wake = () => { for (const f of [...waiting.current]) f(); };

  const paint = useCallback((run: Run) => { if (!gone.current) setRuns((m) => (m[run.button.id] && m[run.button.id].id !== run.id ? m : { ...m, [run.button.id]: run })); }, []);
  const close = useCallback((buttonId: string, id?: number) => setRuns((m) => {
    if (!m[buttonId] || (id !== undefined && m[buttonId].id !== id)) return m;
    const { [buttonId]: _gone, ...rest } = m;
    return rest;
  }), []);

  const go = useCallback(async (start: Run, from: number, me: Live) => {
    const { button } = start;
    let run = start;
    const show = (to: Partial<Run>, at?: number, state?: StepState) => {
      const steps = at === undefined || !state ? run.steps : run.steps.map((s, i) => (i === at ? { ...s, state } : s));
      run = { ...run, steps, ...to };
      paint(run);
    };
    const end = (state: "failed" | "stopped", at: number, say: string) => {
      live.current.delete(run.id);
      typedAt.current.set(button.id, me.typed);
      run = { ...run, state, say, steps: run.steps.map((s, i) => (i === at ? { ...s, state: state === "failed" ? "failed" : "skipped" } : i > at && s.state === "wait" ? { ...s, state: "skipped" } : s)) };
      paint(run);
      // A question that was closed is no news for long: the button goes back to what it was.
      if (state === "stopped" && run.steps.length === 1) setTimeout(() => { if (!gone.current) close(button.id, run.id); }, DONE_MS);
      if (me.aloud && !gone.current) now.current.say(say, state === "failed" ? "err" : "info");
    };
    const context = contextOf(now.current);
    const key = (i: number) => `page:${button.id}:${i}`;

    for (let i = from; i < button.steps.length; i++) {
      const step = button.steps[i];
      if (me.stopped) return end("stopped", i, i ? "Stopped. The steps before this one were done." : "Stopped before the first step.");
      if (contextOf(now.current) !== context) return end("failed", i, "Mini on your computer changed to another workspace or project. Nothing after that was run.");
      show({ state: "run", say: undefined }, i, "run");
      const at = stepNow(step, now.current.snapshot.apps);
      if (!at.ok) return end("failed", i, at.why);

      let result: RemoteCommandResult, sent: Record<string, unknown> = {};
      if (step.kind === "open") {
        const relay = now.current.target.source === "relay" && !!now.current.snapshot.relayShell;
        result = await now.current.send({ op: "focus_app", appId: step.appId, openIfClosed: true, ...(relay ? { target: "relay" as const } : {}) }, key(i), true);
      } else {
        const action = at.action!, before = me.typed.get(i);
        const input = stepInput(step, action), asks = stepAsks(step, action), confirm = stepConfirm(at.app, action);
        if (asks.length || confirm) {
          // Another form is open: this one waits for its turn, so neither is lost.
          await until((c) => !c.sheet || me.stopped);
          if (me.stopped) { i--; continue; }
          show({ state: "ask" }, i, "ask");
          let gave: { result: RemoteCommandResult; input: Record<string, unknown> } | null = null, pressed = false, seen = false;
          now.current.setSheet({
            appId: at.app.id, actionId: action.id, title: button.steps.length > 1 ? `${button.label}: ${action.title}` : action.title, action, preset: input, only: asks, confirm, key: key(i),
            ...(before ? { again: { values: before.values, say: run.say ?? "It did not run." } } : {}),
            step: {
              sent: () => { pressed = true; show({ state: "run" }, i, "run"); },
              ended: (r, inputSent, values) => { gave = { result: r, input: inputSent }; me.typed.set(i, { input: inputSent, values }); wake(); },
            },
          });
          await until((c) => { if (c.sheet?.key === key(i)) seen = true; return gave !== null || (!pressed && ((seen && c.sheet?.key !== key(i)) || me.stopped || contextOf(c) !== context)); });
          const came = gave as { result: RemoteCommandResult; input: Record<string, unknown> } | null;
          if (!came) {
            if (now.current.sheet?.key === key(i)) now.current.setSheet(null);
            return end("stopped", i, me.stopped ? "Stopped." : button.steps.length > 1 ? "You closed the question, so this step and the ones after it were not run." : "Nothing was run.");
          }
          ({ result, input: sent } = came);
        } else {
          sent = input;
          result = await now.current.send({ op: "invoke_action", action: action.id, input }, key(i), true);
        }

        // It waits for a yes. The yes lets this one input through once, so the same step is sent again after it.
        while (result.ok && result.status === "pending") {
          const id = result.request ?? "";
          show({ state: "allow", say: "Waiting for you to allow this. It is in Needs you." }, i, "allow");
          let seen = false;
          const listed = (c: RemoteCtl) => c.snapshot.requests.some((r) => r.id === id);
          await until((c) => { seen ||= listed(c); return seen || !!c.decided(id) || me.stopped; }, SEEN_MS);
          await until((c) => !!c.decided(id) || !listed(c) || me.stopped);
          if (me.stopped) return end("stopped", i, "Stopped. What waits in Needs you is still there to answer.");
          const said = now.current.decided(id);
          if (said === "deny") return end("failed", i, "You did not allow this step.");
          if (!said) {
            me.go = false;
            show({ state: "again", say: "The request was answered somewhere else. Go on to try this step again." }, i, "allow");
            await until(() => me.go || me.stopped);
            if (me.stopped) return end("stopped", i, "Stopped at a step that waited for a yes.");
          }
          show({ state: "run", say: undefined }, i, "run");
          result = await now.current.send({ op: "invoke_action", action: action.id, input: sent }, key(i), true);
        }
        if (result.ok && action.sideEffect === "none") { const answer = answerOf(result.output); if (answer) run = { ...run, answer }; }
      }
      if (!result.ok) return end("failed", i, result.error?.message ?? "That did not work.");
      me.typed.delete(i);
      show({}, i, "done");
    }
    live.current.delete(run.id);
    show({ state: "done", say: undefined });
    if (!run.answer) setTimeout(() => { if (!gone.current) close(button.id, run.id); }, button.steps.length > 1 ? DONE_LIST_MS : DONE_MS);
  }, [until, paint, close]);

  const begin = useCallback((b: PageButton, from: number, aloud: boolean, typed?: Live["typed"]) => {
    if (isLive(kept.current[b.id])) return;
    const run: Run = { id: nextId.current++, button: b, state: "run", steps: b.steps.map((s: Step, i) => ({ title: stepTitle(s), appName: s.appName, state: i < from ? "done" : "wait" })) };
    const me: Live = { stopped: false, go: false, aloud, typed: typed ?? new Map() };
    live.current.set(run.id, me);
    // At once, so a second quick press of the same button does not start it twice.
    kept.current = { ...kept.current, [b.id]: run };
    setRuns((m) => ({ ...m, [b.id]: run }));
    now.current.haptic();
    void go(run, from, me);
  }, [go]);

  return useMemo<Runs>(() => ({
    of: (id) => runs[id],
    all: Object.values(runs).sort((a, b) => b.id - a.id),
    press: (b, o) => begin(b, 0, !!o?.aloud),
    stop: (id) => { const l = live.current.get(runs[id]?.id ?? -1); if (l) { l.stopped = true; wake(); } },
    goOn: (id) => { const l = live.current.get(runs[id]?.id ?? -1); if (l) { l.go = true; wake(); } },
    again: (id) => { const r = runs[id]; if (r && !isLive(r)) begin(r.button, Math.max(0, r.steps.findIndex((s) => s.state !== "done")), false, typedAt.current.get(id)); },
    close: (id) => close(id),
  }), [runs, begin, close]);
}
