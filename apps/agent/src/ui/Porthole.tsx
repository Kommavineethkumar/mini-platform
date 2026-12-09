// Labs: Porthole (app setting `labsPorthole`, off by default; Settings › Labs). A card over the message box for the open
// chat's run, a bot's included: a ring that fills with the plan, the run's title and a short status line; open, a small
// window onto the page or app it is acting in (with the site, a live dot and the step it is on), the plan as a checklist
// that fills in as steps finish, and Stop. Collapse keeps the head. The pure part is porthole.ts.
//
// What it may do: Stop calls the controller's `stop()`, the same as the composer's Stop, and nothing else. The live
// picture asks the Browser for a screenshot of the run's own tab (`browser.screenshot.v*`, a read-only action that runs
// without asking) with the run's id, at most once per new Browser step and never more than every few seconds, only while
// the card is open and the run is working; the first failure ends it for that run. Nothing here changes what the agent
// may do: the picture is the card's, never handed to the model.
import { Button, Icon, IconButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Run } from "../core/types";
import type { Controller, UiState } from "./controller";
import { imageFromOutput } from "./images";
import { elapsed } from "./shades";
import { PEEK_GAP_MS, PHASE_DOT, currentStep, isLive, lastPicture, phaseOf, placeOf, planLines, portholeOn, progressOf, shouldPeek, statusLine, type Phase } from "./porthole";

type MiniLike = {
  settings?: Record<string, unknown>;
  on?: (ev: string, fn: (v: unknown) => void) => unknown;
  invoke?: (action: string, input?: unknown, opts?: { waitMs?: number }) => Promise<{ status: string; output?: unknown }>;
};
const miniOf = (c: Controller): MiniLike | undefined => (c as Partial<Controller>).mini as MiniLike | undefined;

/** The lab's switch, followed live (a fake controller in a test, or an older SDK, reads as off). */
export function usePorthole(c: Controller): boolean {
  const mini = miniOf(c);
  const [on, setOn] = useState(() => portholeOn(mini?.settings));
  useEffect(() => {
    if (typeof mini?.on !== "function") return;
    const off = mini.on("settings", (v) => setOn(portholeOn(v as Record<string, unknown>)));
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [mini]);
  return on;
}

/** How long an ended run's card stays (collapsed) before it goes; a new run replaces it sooner. */
export const ENDED_KEEP_MS = 10 * 60_000;

/** The run the card is about: the open chat's live run, else its last one if it ended a short while ago. */
export function cardRun(s: UiState, now = Date.now()): Run | undefined {
  const live = s.session.running && s.session.runId ? s.runs[s.session.runId] : undefined;
  if (live) return live.parentRunId ? undefined : live;
  const lastId = s.conv?.lastRunId;
  const last = lastId ? s.runs[lastId] : undefined;
  if (!last || last.parentRunId || isLive(phaseOf(last))) return undefined;
  return last.endedAt !== undefined && now - last.endedAt <= ENDED_KEEP_MS ? last : undefined;
}

/** The ring in the head: an arc that fills with the plan, a turning arc while a run without a plan works, a mark once done. */
function Ring({ phase, done, total }: { phase: Phase; done: number; total: number }) {
  const r = 8, len = 2 * Math.PI * r;
  const frac = total ? done / total : 0;
  const live = isLive(phase);
  const label = total ? `${done} of ${total} steps done` : live ? "Working" : PHASE_DOT[phase].label;
  return (
    <span class={`ph-ring ${phase}${live && !total ? " spin" : ""}`} role="img" aria-label={label}>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r={r} class="ph-ring-track" />
        {live && <circle cx="10" cy="10" r={r} class="ph-ring-arc" stroke-dasharray={`${total ? Math.max(len * frac, 2) : len * 0.28} ${len}`} transform="rotate(-90 10 10)" />}
      </svg>
      {phase === "done" && <Icon name="check" size={11} />}
      {phase === "stopped" && <Icon name="stop" size={10} />}
      {phase === "failed" && <Icon name="warn" size={10} />}
    </span>
  );
}

/** A live picture of the run's own Browser tab, asked for under the rules in porthole.ts (`shouldPeek`). */
function usePeek(c: Controller, s: UiState, run: Run, open: boolean): string | undefined {
  const phase = phaseOf(run);
  const place = placeOf(run);
  const action = (s.actions ?? []).filter((a) => /^browser\.screenshot\.v\d+$/.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0]?.id;
  const mini = miniOf(c);
  const state = useRef<{ runId: string; stepId?: string; at?: number; failed: boolean; busy: boolean }>({ runId: run.id, failed: false, busy: false });
  if (state.current.runId !== run.id) state.current = { runId: run.id, failed: false, busy: false };
  const [pic, setPic] = useState<{ runId: string; src: string } | undefined>(undefined);
  // The run's own tab only: a tab the run did not open stays out of the card.
  const ownTab = !!place?.tabId && place.tabId === run.tabId;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const st = state.current;
    if (st.busy || !action || typeof mini?.invoke !== "function") return;
    const now = Date.now();
    if (!shouldPeek({ open, phase, place: ownTab ? place : undefined, lastStepId: st.stepId, lastAt: st.at, now, failed: st.failed, available: true })) {
      // A new step that came too soon after the last picture: look again once the gap has passed.
      if (open && phase === "working" && ownTab && place && st.stepId !== place.stepId && st.at !== undefined && !st.failed) {
        const t = setTimeout(() => setTick((n) => n + 1), Math.max(0, PEEK_GAP_MS - (now - st.at)));
        return () => clearTimeout(t);
      }
      return;
    }
    if (!place) return;
    st.busy = true;
    st.stepId = place.stepId;
    st.at = now;
    const runId = run.id;
    void mini.invoke(action, { tabId: place.tabId, runId }, { waitMs: 0 })
      .then((res) => {
        const img = res.status === "ok" ? imageFromOutput(res.output, true) : undefined;
        if (!img) { st.failed = true; return; }
        if (state.current.runId === runId) setPic({ runId, src: `data:${img.mediaType};base64,${img.data}` });
      })
      .catch(() => { st.failed = true; })
      .finally(() => { st.busy = false; });
  }, [open, phase, place?.stepId, place?.tabId, ownTab, action, run.id, tick]);
  return pic?.runId === run.id ? pic.src : undefined;
}

/** The small window onto where the run is acting: its picture, or a sketch of the page or app when there is none. */
function Window({ run, src }: { run: Run; src: string | undefined }) {
  const place = placeOf(run);
  const phase = phaseOf(run);
  const dot = PHASE_DOT[phase];
  const step = currentStep(run);
  return (
    <figure class="ph-window">
      <div class={`ph-glass${src ? " pic" : ""}`}>
        {src ? (
          <img src={src} alt={place?.title ? `The page the agent is on: ${place.title}` : "The page the agent is on"} />
        ) : (
          <div class="ph-sketch" aria-hidden="true">
            <Icon name={place?.icon ?? "agent"} size={22} />
            <span class="ph-sketch-t">{place?.title ?? place?.label ?? "Not in an app yet"}</span>
            {place?.url && <span class="ph-sketch-u">{place.url.replace(/^https?:\/\//, "").slice(0, 80)}</span>}
            <span class="ph-sketch-lines"><i /><i /><i /></span>
          </div>
        )}
      </div>
      <figcaption class="ph-where">
        <span class="ph-place"><Icon name={place?.icon ?? "agent"} size={12} /><span title={place?.url}>{place?.label ?? "The agent"}</span></span>
        <span class={`ph-dot ${dot.tone}`}><i aria-hidden="true" />{dot.label}</span>
        {step && isLive(phase) && <span class="ph-step" title={step}>Step: {step}</span>}
      </figcaption>
    </figure>
  );
}

/** The card, or `fallback` when there is no run to show. `c.stop()` is the only thing it does to the run. */
export function PortholeCard({ c, s, fallback }: { c: Controller; s: UiState; fallback?: ComponentChildren }) {
  const [now, setNow] = useState(() => Date.now());
  const run = cardRun(s, now);
  const phase = run ? phaseOf(run) : undefined;
  const live = !!phase && isLive(phase);
  // Open by default while a run goes; an ended run's card starts folded. Folding is per run.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [gone, setGone] = useState<string | undefined>(undefined);
  const [stopping, setStopping] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => setNow(Date.now()), live ? 1000 : 30_000);
    return () => clearInterval(t);
  }, [run?.id, live]);
  const open = !!run && !(folded[run.id] ?? !live);
  const peek = usePeek(c, s, run ?? EMPTY_RUN, open && !!run);
  if (!run || gone === run.id) return <>{fallback}</>;
  const p = progressOf(run);
  const plan = planLines(run);
  const src = peek ?? lastPicture(run)?.src;
  const status = stopping === run.id && live ? "Stopping…" : statusLine(run);
  const since = run.endedAt ?? now;
  const toggle = () => setFolded({ ...folded, [run.id]: open });
  return (
    <section class={`ph-card ${phase}${open ? " open" : ""}`} aria-label={`Run: ${run.title || "Agent task"}`} data-mini-region="agent/porthole" data-mini-region-label="Run card">
      <div class="ph-head">
        <Ring phase={phase ?? "done"} done={p.done} total={p.total} />
        <button type="button" class="ph-title" aria-expanded={open} onClick={toggle}>
          <span class="ph-name" title={run.title}>{run.title || "Agent task"}</span>
          <span class="ph-status" role="status">{status}</span>
        </button>
        <span class="ph-time" title={`${live ? "Running for" : "Ran for"} ${elapsed(since - run.startedAt)}`}>{elapsed(since - run.startedAt)}</span>
        <IconButton icon={open ? "up" : "down"} label={open ? "Fold the card" : "Open the card"} expanded={open} onClick={toggle} />
        {!live && <IconButton icon="x" label="Close the card" onClick={() => setGone(run.id)} />}
      </div>
      {open && (
        <div class="ph-body">
          <Window run={run} src={src} />
          {plan.lines.length > 0 && (
            <ol class="ph-plan" aria-label={plan.fromSteps ? "Steps so far" : "Plan"}>
              {plan.hidden > 0 && <li class="ph-more">{plan.hidden} earlier {plan.hidden === 1 ? "step" : "steps"}</li>}
              {plan.lines.map((l) => (
                <li key={l.key} class={l.state} data-state={l.state}>
                  <span class="ph-mark" aria-hidden="true">{l.state === "done" ? <Icon name="check" size={10} /> : l.state === "blocked" ? <Icon name="warn" size={10} /> : l.state === "now" ? <Icon name="agent" size={11} /> : null}</span>
                  <span class="ph-t">{l.text}{l.note && <span class="ph-note">{l.note}</span>}</span>
                  <span class="visually-hidden">{PLAN_SPOKEN[l.state]}</span>
                </li>
              ))}
            </ol>
          )}
          {live && (
            <Button class="ph-stop" kind="danger" size="sm" icon="stop" disabled={stopping === run.id} label={`Stop: ${run.title || "the run"}`} onClick={() => { setStopping(run.id); c.stop(); }}>
              {stopping === run.id ? "Stopping…" : "Stop"}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

const PLAN_SPOKEN: Record<string, string> = { done: "done", now: "in progress", next: "to do", blocked: "blocked" };

/** A stand-in for hooks while there is no run (hooks run in the same order every render). */
const EMPTY_RUN = { id: "", conversationId: "", title: "", prompt: "", status: "done", startedAt: 0, mode: "ask", research: false, maxSteps: 0, steps: [], segments: [], tokens: {}, grantsUsed: [], sources: [], origin: "ui" } as unknown as Run;
