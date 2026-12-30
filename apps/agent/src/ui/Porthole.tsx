// The live preview: where the agent is working, shown in the chat with the run it belongs to (Chat.tsx and Panel.tsx put
// it at the end of the thread). There is no card until the run is in an app, so a plain answer never shows one. For a
// Browser tab of the run's own it holds a live picture of the page; for any other app it is one line with the app and the
// step. When the person scrolls it out of view while the run goes on, a small copy floats at the thread's edge: beside
// the column when the window has room there, else a one-line pill over its foot. Pressing it goes back to the card.
//
// Without Labs › Porthole (app setting `labsPorthole`, off by default) it is there for the run's own Browser tab only and
// goes when the run ends. With the lab on it follows the run through every app, keeps the places it has been with their
// pictures, and stays a while, folded, after the end. The pure part is portholeModel.ts.
//
// What it may do: Show brings the run's Browser tab up beside the chat, and nothing here acts on the run (Stop is the
// composer's). The live picture asks the Browser for a screenshot of the run's own tab (`browser.screenshot.v*`, a
// read-only action that runs without asking) with the run's id, at most once per new Browser step and never more than
// every few seconds, only while the card is open and the run is working; the first failure ends it for that run. The
// picture is the card's, never handed to the model.
import { Button, Icon, IconButton } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Run } from "../core/types";
import { openView } from "./common";
import type { Controller, UiState } from "./controller";
import { imageFromOutput } from "./images";
import { glide } from "./motion";
import { FLOAT_EDGE, PEEK_GAP_MS, PHASE_DOT, floatRoom, hostOf, isLive, phaseOf, picturesOf, placeOf, portholeOn, shouldPeek, statusLine, wakeOf, type Place } from "./portholeModel";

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

/** The open chat's live run while it acts in a Browser tab of its own, or undefined. Sub-runs are left to their parent. */
export function browserRun(s: UiState): Run | undefined {
  const id = s.session.runId;
  const run = id ? s.runs?.[id] : undefined;
  if (!run || run.parentRunId || !isLive(phaseOf(run))) return undefined;
  const place = placeOf(run);
  return place?.app === "browser" && place.tabId ? run : undefined;
}

/** The run to preview: never one that has not been in an app, so there is no empty card to show. */
export function previewRun(s: UiState, lab: boolean, now = Date.now()): Run | undefined {
  const run = lab ? cardRun(s, now) : browserRun(s);
  return run && placeOf(run) ? run : undefined;
}

/** The live pictures one card keeps for a run, newest last. */
export const FRAMES_KEPT = 6;

/**
 * Live pictures of the run's own Browser tab, asked for under the rules in portholeModel.ts (`shouldPeek`). `able` while
 * one can still come: the tab is the run's own, the Browser offers pictures, and no try has failed.
 */
export function usePeek(c: Controller, s: UiState, run: Run, open: boolean): { frames: { src: string; stepId: string }[]; able: boolean } {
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
        if (!img) { st.failed = true; setTick((n) => n + 1); return; }
        if (state.current.runId !== runId) return;
        const frame = { src: `data:${img.mediaType};base64,${img.data}`, stepId };
        setPics((p) => ({ runId, frames: [...(p.runId === runId ? p.frames : []), frame].slice(-FRAMES_KEPT) }));
      })
      .catch(() => { st.failed = true; setTick((n) => n + 1); })
      .finally(() => { st.busy = false; });
  }, [open, phase, place?.stepId, place?.tabId, ownTab, action, run.id, tick]);
  return { frames: pics.runId === run.id ? pics.frames : [], able: ownTab && !!action && typeof mini?.invoke === "function" && !state.current.failed && isLive(phase) };
}

/**
 * The run's wake: each site or app it went through, in order. A stop where a picture was taken shows it small; pressing
 * it holds that picture in the window until "Back to now". The last stop is where the run is.
 */
function Wake({ run, frames, pinned, onPin }: { run: Run; frames: { src: string; stepId: string }[]; pinned?: string; onPin: (stepId: string | undefined) => void }) {
  const { stops, hidden } = wakeOf(run);
  if (stops.length < 2) return null;
  return (
    <ol class="rp-wake" aria-label="Where it has been">
      {hidden > 0 && <li class="rp-wake-more">+{hidden}</li>}
      {stops.map((st, i) => {
        const frame = [...frames].reverse().find((f) => st.stepIds.includes(f.stepId));
        const here = i === stops.length - 1;
        const held = !!frame && pinned === frame.stepId;
        const body = <>{frame ? <img src={frame.src} alt="" /> : <Icon name={st.icon} size={12} />}<span>{st.label}</span></>;
        return (
          <li key={st.key} class={`${here ? "here" : ""}${held ? " held" : ""}`}>
            {frame && !here ? (
              <button type="button" aria-pressed={held} title={`See ${st.label} as it was`} onClick={() => onPin(held ? undefined : frame.stepId)}>{body}</button>
            ) : <span class="rp-wake-stop" aria-current={here ? "location" : undefined}>{body}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** Under this column width the pill and "Jump to latest" do not fit on one line, so the pill sits above it. */
const NARROW = 560;

/** Whether the card is out of the thread's view, and how much room there is beside the column for its floating copy. */
function useAway(card: RefObject<HTMLElement>, scroller: () => HTMLElement | null, on: boolean): { away: boolean; room: number; narrow: boolean } {
  const [at, setAt] = useState({ away: false, room: 0, narrow: false });
  useEffect(() => {
    const el = card.current, box = scroller();
    if (!on || !el || !box || typeof IntersectionObserver !== "function") { setAt({ away: false, room: 0, narrow: false }); return; }
    let away = false;
    const put = () => {
      const col = el.getBoundingClientRect(), view = box.getBoundingClientRect();
      const room = Math.max(0, Math.floor(view.left + box.clientWidth - col.right));
      const narrow = col.width < NARROW;
      setAt((was) => (was.away === away && was.room === room && was.narrow === narrow ? was : { away, room, narrow }));
    };
    const seen = new IntersectionObserver((all) => { away = !all[all.length - 1]?.isIntersecting; put(); }, { root: box, rootMargin: `0px 0px -${FLOAT_EDGE}px 0px` });
    seen.observe(el);
    const sized = typeof ResizeObserver === "function" ? new ResizeObserver(put) : undefined;
    sized?.observe(box);
    return () => { seen.disconnect(); sized?.disconnect(); };
  }, [on, scroller]);
  return at;
}

const placeTitle = (place: Place, run: Run): string => place.title || place.label || run.title || "Agent task";

/** The preview, or nothing while the run is in no app. `scroller` is the thread's own scroll box. */
export function RunPreview({ c, s, scroller }: { c: Controller; s: UiState; scroller: () => HTMLElement | null }) {
  const lab = usePorthole(c);
  const [, tick] = useState(0);
  // A chat may have been open for much longer than this last run. Read the clock on its first archived paint too.
  const run = previewRun(s, lab, Date.now());
  // An ended run's card goes by itself after a while.
  const ended = !!run && !isLive(phaseOf(run));
  useEffect(() => {
    if (!ended) return;
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [run?.id, ended]);
  const [gone, setGone] = useState<string | undefined>(undefined);
  if (!run || gone === run.id) return null;
  return <PreviewCard key={run.id} c={c} s={s} run={run} lab={lab} scroller={scroller} onClose={() => setGone(run.id)} />;
}

function PreviewCard({ c, s, run, lab, scroller, onClose }: { c: Controller; s: UiState; run: Run; lab: boolean; scroller: () => HTMLElement | null; onClose: () => void }) {
  const card = useRef<HTMLElement>(null);
  const phase = phaseOf(run);
  const live = isLive(phase);
  // Open while the run goes, folded once it has ended, unless the person chose.
  const [folded, setFolded] = useState<boolean | undefined>(undefined);
  const open = !(folded ?? !live);
  const [pin, setPin] = useState<string | undefined>(undefined);
  const [unfloated, setUnfloated] = useState(false);
  const peek = usePeek(c, s, run, open);
  const { away, room, narrow } = useAway(card, scroller, live && !unfloated);
  const place = placeOf(run);
  if (!place) return null;

  const frames = [...(lab ? picturesOf(run) : []), ...peek.frames].sort((a, b) => stepIndex(run, a.stepId) - stepIndex(run, b.stepId));
  const pinned = pin ? frames.find((f) => f.stepId === pin) : undefined;
  // The newest frame may belong to an earlier page or app. Only show it as current if it belongs to this step.
  const latest = frames[frames.length - 1];
  const inBrowser = place.app === "browser";
  const current = latest && inBrowser && latest.stepId === place.stepId ? latest : undefined;
  const src = pinned?.src ?? current?.src;
  const pinnedLabel = pinned ? wakeOf(run, Number.POSITIVE_INFINITY).stops.find((st) => st.stepIds.includes(pinned.stepId))?.label ?? "Browser" : undefined;
  // A window only for a picture, or for one on its way: an app with no picture to give stays one line.
  const glass = !!src || (inBrowser && live && (peek.able || !!latest));

  const canOpen = glass || frames.length > 0 || (lab && wakeOf(run).stops.length > 1);

  const dot = PHASE_DOT[phase];
  // The status already names the step it is on; the checklist item is what that step is for.
  const item = live ? run.todo?.find((x) => x.status === "in_progress")?.text : undefined;
  const title = placeTitle(place, run);
  const host = hostOf(place.url);
  const status = statusLine(run);
  const doing = [host && host !== title ? host : undefined, status, item && item !== status && item !== title ? item : undefined].filter(Boolean).join(" · ");
  const canShow = inBrowser && !!place.tabId;
  const show = () => openView(c, { app: "dev.mini.browser", view: "main", slot: "pane", params: { tabId: place.tabId } });
  const back = () => {
    const el = card.current;
    if (typeof el?.scrollIntoView === "function") el.scrollIntoView({ block: "end", behavior: glide() });
  };
  const side = floatRoom(room);
  return (
    <>
      <section ref={card} class={`rp-card ${phase}`} aria-live="off" aria-label={live ? "Where the agent is working" : "Where the agent worked"} data-mini-region="agent/porthole" data-mini-region-label="Live preview">
        <div class="rp-head">
          <span class="rp-icon"><Icon name={place.icon} size={14} /></span>
          <span class="rp-text">
            <span class="rp-title" title={place.url ?? title}>{title}</span>
            <span class="rp-doing" role="status" title={doing}>{doing}</span>
          </span>
          <span class={`rp-dot ${dot.tone}`}><i aria-hidden="true" />{run.status === "interrupted" ? "Interrupted" : dot.label}</span>
          {canShow && live && <Button size="sm" kind="ghost" icon="popout" label={`Show ${title} in Browser`} onClick={show}>Show</Button>}
          {canOpen && <IconButton icon={open ? "up" : "down"} label={open ? "Fold the preview" : "Open the preview"} expanded={open} onClick={() => setFolded(open)} />}
          {!live && <IconButton icon="x" label="Close the preview" onClick={onClose} />}
        </div>
        {open && glass && (
          <div class={`rp-glass${src ? " pic" : ""}`}>
            {src
              ? <img key={src} src={src} alt={pinned ? `An earlier page the agent was on: ${pinnedLabel}` : place.title ? `The page the agent is on: ${place.title}` : "The page the agent is on"} />
              : <span class="rp-wait"><Icon name="globe" size={16} /><span>Getting a picture of this page…</span></span>}
            {pinned && <button type="button" class="rp-back" onClick={() => setPin(undefined)}><Icon name="left" size={12} />Back to now</button>}
            {pinned && <span class="rp-held">Earlier: {pinnedLabel}</span>}
          </div>
        )}
        {lab && open && <Wake run={run} frames={frames} pinned={pinned?.stepId} onPin={setPin} />}
      </section>
      <div class="rp-dock" aria-live="off">
        {away && live && !unfloated && (
          <div class={`rp-float${side ? " side" : narrow ? " up" : ""}`} style={side ? { width: side } : undefined}>
            <button type="button" class="rp-float-go" onClick={back} aria-label={`Go to where the agent is working: ${title}, ${status}`}>
              {side > 0 && current && <img src={current.src} alt="" />}
              <span class="rp-float-line">
                <span class="rp-icon"><Icon name={place.icon} size={14} /></span>
                <span class="rp-text"><span class="rp-title">{title}</span><span class="rp-doing">{status}</span></span>
              </span>
            </button>
            <IconButton icon="x" size={12} label="Stop floating the preview for this task" onClick={() => setUnfloated(true)} />
          </div>
        )}
      </div>
    </>
  );
}

const stepIndex = (run: Run, id: string) => (run.steps ?? []).findIndex((st) => st.id === id);
