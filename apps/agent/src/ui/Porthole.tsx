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
import { Button, frameHidden, Icon, IconButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Run } from "../core/types";
import type { Controller, UiState } from "./controller";
import { imageFromOutput } from "./images";
import { elapsed } from "./shadesModel";
import { PEEK_GAP_MS, PHASE_DOT, currentStep, isLive, phaseOf, picturesOf, placeOf, planLines, portholeOn, progressOf, shouldPeek, statusLine, wakeOf, type Phase, type PlanLine } from "./portholeModel";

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
  const spinning = live && !total && phase !== "paused";
  const label = total ? `${done} of ${total} steps done` : spinning ? "Working" : PHASE_DOT[phase].label;
  return (
    <span class={`ph-ring ${phase}${spinning ? " spin" : ""}`} role="img" aria-label={label}>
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
/** The live pictures one card keeps for a run, newest last. */
export const FRAMES_KEPT = 6;

export function usePeek(c: Controller, s: UiState, run: Run, open: boolean): { src: string; stepId: string }[] {
  const phase = phaseOf(run);
  const place = placeOf(run);
  const action = (s.actions ?? []).filter((a) => /^browser\.screenshot\.v\d+$/.test(a.id) && a.sideEffect === "none").sort((a, b) => b.id.localeCompare(a.id))[0]?.id;
  const mini = miniOf(c);
  const state = useRef<{ runId: string; stepId?: string; at?: number; failed: boolean; busy: boolean }>({ runId: run.id, failed: false, busy: false });
  if (state.current.runId !== run.id) state.current = { runId: run.id, failed: false, busy: false };
  const [pics, setPics] = useState<{ runId: string; frames: { src: string; stepId: string }[] }>({ runId: run.id, frames: [] });
  // The run's own tab only: a tab the run did not open stays out of the card.
  const ownTab = !!place?.tabId && place.tabId === run.tabId;
  const [tick, setTick] = useState(0);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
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
    const stepId = place.stepId;
    void mini.invoke(action, { tabId: place.tabId, runId }, { waitMs: 0 })
      .then((res) => {
        const img = res.status === "ok" ? imageFromOutput(res.output, true) : undefined;
        if (!img) { st.failed = true; return; }
        if (!mounted.current || state.current !== st) return;
        const frame = { src: `data:${img.mediaType};base64,${img.data}`, stepId };
        setPics((p) => ({ runId, frames: [...(p.runId === runId ? p.frames : []), frame].slice(-FRAMES_KEPT) }));
      })
      .catch(() => { st.failed = true; })
      .finally(() => {
        st.busy = false;
        // A step that changed while busy may have skipped the effect. Recheck
        // current eligibility through the same per-step, tab and spacing rules.
        if (mounted.current && state.current === st && !st.failed) setTick((n) => n + 1);
      });
  }, [open, phase, place?.stepId, place?.tabId, ownTab, action, run.id, tick]);
  return pics.runId === run.id ? pics.frames : [];
}

/** The small window onto where the run is acting: its picture, or a sketch of the page or app when there is none. */
function Window({ run, place, src, pinned, onBack }: { run: Run; place: ReturnType<typeof placeOf>; src: string | undefined; pinned?: string; onBack: () => void }) {
  const phase = phaseOf(run);
  const dot = PHASE_DOT[phase];
  const step = currentStep(run);
  return (
    <figure class="ph-window">
      <div class={`ph-glass${src ? " pic" : ""}`}>
        {src ? (
          <img src={src} alt={pinned ? `An earlier page the agent was on: ${pinned}` : place?.title ? `The page the agent is on: ${place.title}` : "The page the agent is on"} />
        ) : (
          <div class="ph-sketch" aria-hidden="true">
            <Icon name={place?.icon ?? "agent"} size={22} />
            <span class="ph-sketch-t">{place?.title ?? place?.label ?? "Not in an app yet"}</span>
            {place?.url && <span class="ph-sketch-u">{place.url.replace(/^https?:\/\//, "").slice(0, 80)}</span>}
            <span class="ph-sketch-lines"><i /><i /><i /></span>
          </div>
        )}
        {pinned && <button type="button" class="ph-back" onClick={onBack}><Icon name="left" size={11} />Back to now</button>}
      </div>
      <figcaption class="ph-where">
        <span class="ph-place"><Icon name={place?.icon ?? "agent"} size={12} /><span title={place?.url}>{place?.label ?? "The agent"}</span></span>
        <span class={`ph-dot ${dot.tone}`}><i aria-hidden="true" />{dot.label}</span>
        {step && isLive(phase) && <span class="ph-step" title={step}>Step: {step}</span>}
      </figcaption>
    </figure>
  );
}

/**
 * The run's wake: each site or app it went through, in order. A stop where a picture was taken shows it small; pressing
 * it holds that picture in the window until "Back to now". The last stop is where the run is.
 */
function Wake({ run, frames, pinned, onPin }: { run: Run; frames: { src: string; stepId: string }[]; pinned?: string; onPin: (stepId: string | undefined) => void }) {
  const { stops, hidden } = wakeOf(run);
  if (stops.length < 2) return null;
  return (
    <ol class="ph-wake" aria-label="Where it has been">
      {hidden > 0 && <li class="ph-wake-more">+{hidden}</li>}
      {stops.map((st, i) => {
        const frame = [...frames].reverse().find((f) => st.stepIds.includes(f.stepId));
        const here = i === stops.length - 1;
        const held = !!frame && pinned === frame.stepId;
        const body = <>{frame ? <img src={frame.src} alt="" /> : <Icon name={st.icon} size={11} />}<span>{st.label}</span></>;
        return (
          <li key={st.key} class={`${here ? "here" : ""}${held ? " held" : ""}`}>
            {frame && !here ? (
              <button type="button" aria-pressed={held} title={`See ${st.label} as it was`} onClick={() => onPin(held ? undefined : frame.stepId)}>{body}</button>
            ) : <span class="ph-wake-stop" aria-current={here ? "location" : undefined}>{body}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** How long "Stopping…" holds Stop disabled before it can be pressed again. */
export const STOP_RETRY_MS = 8000;

/** The card, or `fallback` when there is no run to show. `c.stop()` is the only thing it does to the run. */
export function PortholeCard({ c, s, fallback }: { c: Controller; s: UiState; fallback?: ComponentChildren }) {
  // Keep the clock current on every paint, including a chat reached after an idle visit.
  const [, tick] = useState(0);
  const now = Date.now();
  const run = cardRun(s, now);
  const phase = run ? phaseOf(run) : undefined;
  const live = !!phase && isLive(phase);
  // Open by default while a run goes; an ended run's card starts folded. Folding is per run.
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [gone, setGone] = useState<string | undefined>(undefined);
  const [stopping, setStopping] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => tick((n) => n + 1), live ? 1000 : 30_000);
    return () => clearInterval(t);
  }, [run?.id, live]);
  // A Stop that did not end the run (it is still going after a while) can be pressed again.
  useEffect(() => {
    if (!stopping) return;
    const t = setTimeout(() => setStopping(undefined), STOP_RETRY_MS);
    return () => clearTimeout(t);
  }, [stopping]);
  const open = !!run && !(folded[run.id] ?? !live);
  const liveFrames = usePeek(c, s, run ?? EMPTY_RUN, open && !!run);
  const [pin, setPin] = useState<{ runId: string; stepId: string } | undefined>(undefined);
  const title = useRef<HTMLButtonElement>(null);
  const previousLive = useRef<{ runId: string; conversationId: string } | null>(null);
  const showing = !!run && gone !== run.id;
  const conversationId = s.conv?.id;
  const titleBefore = title.current;
  const doc = titleBefore?.ownerDocument;
  const active = doc?.hasFocus() ? doc.activeElement : null;
  const prior = previousLive.current;
  // The run finished while Stop owned focus. Keep focus on its retained card, not a replacement run.
  const retiredStop = showing && run && !live && prior && prior.runId === run.id &&
    prior.conversationId === conversationId && active?.matches("button.ph-stop") &&
    active.closest(".ph-card") === titleBefore?.closest(".ph-card") ? active : null;
  useLayoutEffect(() => {
    previousLive.current = showing && run && live && conversationId ? { runId: run.id, conversationId } : null;
    if (!retiredStop || retiredStop.isConnected || !titleBefore?.isConnected ||
        title.current !== titleBefore || !doc?.hasFocus() || frameHidden(doc)) return;
    if (doc.activeElement === doc.body) titleBefore.focus({ preventScroll: true });
  });
  if (!run || gone === run.id) return <>{fallback}</>;
  const p = progressOf(run);
  const plan = planLines(run);
  const place = placeOf(run);
  const frames = [...picturesOf(run), ...liveFrames].sort((a, b) => stepIndex(run, a.stepId) - stepIndex(run, b.stepId));
  const pinned = pin?.runId === run.id ? frames.find((f) => f.stepId === pin.stepId) : undefined;
  // The newest frame may belong to an earlier page or app. Only show it as current if it belongs to this step.
  const latest = frames[frames.length - 1];
  const current = latest && place?.app === "browser" && latest.stepId === place.stepId ? latest : undefined;
  const src = pinned?.src ?? current?.src;
  const pinnedLabel = pinned ? wakeOf(run, Number.POSITIVE_INFINITY).stops.find((st) => st.stepIds.includes(pinned.stepId))?.label : undefined;
  const status = stopping === run.id && live ? "Stopping…" : statusLine(run);
  const since = run.endedAt ?? now;
  const toggle = () => setFolded({ ...folded, [run.id]: open });
  return (
    <section class={`ph-card ${phase}${open ? " open" : ""}`} aria-label={`Run: ${run.title || "Agent task"}`} data-mini-region="agent/porthole" data-mini-region-label="Run card">
      <div class="ph-head">
        <Ring phase={phase ?? "done"} done={p.done} total={p.total} />
        <button ref={title} type="button" class="ph-title" aria-expanded={open} onClick={toggle}>
          <span class="ph-name" title={run.title}>{run.title || "Agent task"}</span>
          <span class="ph-status" role="status">{status}</span>
        </button>
        <span class="ph-time" title={`${live ? "Running for" : "Ran for"} ${elapsed(since - run.startedAt)}`}>{elapsed(since - run.startedAt)}</span>
        <IconButton icon={open ? "up" : "down"} label={open ? "Fold the card" : "Open the card"} expanded={open} onClick={toggle} />
        {!live && <IconButton icon="x" label="Close the card" onClick={() => setGone(run.id)} />}
      </div>
      {open && (
        <div class="ph-body">
          <Window run={run} place={place} src={src} pinned={pinned ? pinnedLabel ?? "an earlier page" : undefined} onBack={() => setPin(undefined)} />
          <Wake run={run} frames={frames} pinned={pinned?.stepId} onPin={(stepId) => setPin(stepId ? { runId: run.id, stepId } : undefined)} />
          {plan.lines.length > 0 && (
            <ol class="ph-plan" aria-label={plan.fromSteps ? "Steps so far" : "Plan"}>
              {plan.hidden > 0 && <li class="ph-more">{plan.hidden} earlier {plan.hidden === 1 ? "step" : "steps"}</li>}
              {plan.lines.map((l) => (
                <li key={l.key} class={l.state} data-state={l.state}>
                  <span class="ph-mark" aria-hidden="true">{l.state === "done" ? <Icon name="check" size={10} /> : l.state === "blocked" ? <Icon name="warn" size={10} /> : l.state === "now" ? <Icon name="agent" size={11} /> : l.state === "stopped" ? <Icon name="stop" size={10} /> : null}</span>
                  <span class="ph-t">{l.text}{l.note && <span class="ph-note">{l.note}</span>}</span>
                  <span class="visually-hidden">{PLAN_SPOKEN[l.state]}</span>
                </li>
              ))}
            </ol>
          )}
          {live && (
            <Button class="ph-stop" kind="danger" size="sm" icon="stop" disabled={stopping === run.id} label={`Stop: ${run.title || "the run"}`} onClick={() => {
              const current = c.state;
              if (!current.session.running || current.session.runId !== run.id || current.conv?.id !== s.conv?.id) return;
              setStopping(run.id);
              c.stop();
            }}>
              {stopping === run.id ? "Stopping…" : "Stop"}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

const stepIndex = (run: Run, id: string) => (run.steps ?? []).findIndex((st) => st.id === id);

const PLAN_SPOKEN: Record<PlanLine["state"], string> = { done: "done", now: "in progress", next: "to do", blocked: "blocked", stopped: "stopped" };

/** A stand-in for hooks while there is no run (hooks run in the same order every render). */
const EMPTY_RUN = { id: "", conversationId: "", title: "", prompt: "", status: "done", startedAt: 0, mode: "ask", research: false, maxSteps: 0, steps: [], segments: [], tokens: {}, grantsUsed: [], sources: [], origin: "ui" } as unknown as Run;
