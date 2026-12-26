// See and steer (H8): the bar that tells the person what the agent is doing on a tab and lets them pause it, take the page, hand it
// back, or stop it. It drives the tab's control state (Tab.control / Tab.paused), which the agent actions check before every
// step (agentGuard.ts). The page itself carries the agent's cursor, highlight and frame (overlay.ts).
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { signal } from "@preact/signals";
import { Button, Icon } from "@mini/kit";
import { accessGranted, accessRequests, answerAccess, grants, revokeAccess, type AccessRequest } from "../access";
import type { Tab } from "../core/types";
import { agentSteps, type AgentStep } from "../live";
import { mini } from "../mini";
import { pauseAgent, resume, stopAgent, takeOver } from "../agent";

/** How long after its last step the agent counts as "working" on one of the person's own tabs. */
const RECENT_MS = 15_000;
/** A step older than this is no longer what the agent is doing: it is deciding what comes next. */
const QUIET_MS = 6_000;

const stopping = signal<ReadonlySet<string>>(new Set());

const stop = async (id: string) => {
  if (stopping.peek().has(id)) return;
  stopping.value = new Set(stopping.peek()).add(id);
  try {
    await stopAgent(id);
    mini.ui.toast("The tab is yours now.");
  } catch {
    mini.ui.toastError("Browser couldn’t confirm Stop. Check who controls the tab before continuing.");
  } finally {
    const rest = new Set(stopping.peek());
    rest.delete(id);
    stopping.value = rest;
  }
};

/**
 * Keeps what changes with time alone true without a new step: every `ms` while the frame is on screen, re-render if
 * `shown()` (that part of the bar, as text) differs from the last render. A parked frame keeps no timer and checks on return.
 */
function useTimely(shown: () => string, ms: number) {
  const [, bump] = useState(0);
  const now = useRef(shown);
  now.current = shown;
  const drawn = useRef("");
  drawn.current = shown();
  useEffect(() => mini.activeInterval(() => { if (now.current() !== drawn.current) bump((n) => n + 1); }, ms), [ms]);
}

/** What the agent is doing right now, in a short line: its current step, or that it is deciding the next one. */
export function stepLine(step: AgentStep | undefined, now = Date.now(), idle = "Working…"): string {
  if (!step?.text) return idle;
  return now - step.at > QUIET_MS ? `Deciding what to do next · last: ${step.text}` : step.text;
}

/** The bar for an agent tab, in whichever hands the page is. */
export function ControlBar({ tab, pauseActions }: { tab: Tab; pauseActions?: RefObject<HTMLDivElement> }) {
  const step = agentSteps.value[tab.id];
  const driving = tab.control !== "person";
  const releasing = stopping.value.has(tab.id);
  const steer = (action: (id: string) => Promise<void>) => {
    // Stop owns this tab even if a competing click arrives before the buttons repaint.
    if (!stopping.peek().has(tab.id)) void action(tab.id);
  };
  const status = useRef<HTMLElement>(null);
  const focusAfterTakeover = useRef<{ from: HTMLButtonElement; visit: string }>();
  const { account, org, workspace, project } = mini.context ?? {};
  const visit = JSON.stringify([account, org, workspace, project, tab.id, tab.url, tab.openedAt, tab.profile]);
  const takeover = (from: EventTarget | null) => {
    if (stopping.peek().has(tab.id)) return;
    focusAfterTakeover.current = from instanceof HTMLButtonElement && from === document.activeElement ? { from, visit } : undefined;
    steer(takeOver);
  };
  // Sample ownership before repaint replaces the button, then respect any intervening focus change.
  const ownsTakeoverFocus = focusAfterTakeover.current?.from === document.activeElement;
  useLayoutEffect(() => {
    const review = focusAfterTakeover.current;
    if (!review) return;
    if (review.visit !== visit) { focusAfterTakeover.current = undefined; return; }
    if (driving || tab.paused) return;
    focusAfterTakeover.current = undefined;
    if (ownsTakeoverFocus && (document.activeElement === review.from || document.activeElement === document.body)) {
      status.current?.focus({ preventScroll: true });
    }
  });
  // Only the driving bar changes with time: the step line turns to "deciding" and a step's error goes after 30 s.
  const timed = () => {
    const s = agentSteps.value[tab.id];
    return driving ? `${stepLine(s, Date.now(), "Starting…")}\n${s?.error && Date.now() - s.at < 30_000 ? s.error : ""}` : "";
  };
  useTimely(timed, 2000);
  if (driving) {
    const err = step?.error && Date.now() - step.at < 30_000 ? step.error : null;
    const line = stepLine(step, Date.now(), "Starting…");
    return (
      <div class="agent-bar" data-mini-region="agent-bar" data-mini-region-label="Agent controls" data-state="driving" role="region" aria-label="Agent controls">
        <span class="ab-mark" aria-hidden="true"><span class="ab-pulse" /><Icon name="agent" size={13} /></span>
        <div class="ab-text">
          <b>The agent is using this tab</b>
          <span class="sub" title={step?.text} aria-live="polite">{line}</span>
        </div>
        {err && <span class="err" role="status" title={err}><Icon name="warn" size={12} />{err}</span>}
        <div class="ab-actions" ref={pauseActions}>
          <Button size="sm" kind="ghost" icon="pause" class="ab-pause" disabled={releasing} onClick={() => steer(pauseAgent)}>Pause</Button>
          <Button size="sm" icon="hand" disabled={releasing} onClick={e => takeover(e.currentTarget)}>Take over</Button>
          <Button size="sm" kind="ghost" icon="stop" class="ab-stop" disabled={releasing} onClick={() => void stop(tab.id)}>Stop</Button>
        </div>
      </div>
    );
  }
  const paused = !!tab.paused;
  return (
    <div class="agent-bar quiet" data-mini-region="agent-bar" data-mini-region-label="Agent controls" data-state={paused ? "paused" : "person"} role="region" aria-label="Agent controls">
      <span class="ab-mark" aria-hidden="true"><Icon name={paused ? "pause" : "hand"} size={13} /></span>
      <div class="ab-text">
        <b ref={status} tabIndex={paused ? undefined : -1}>{paused ? "The agent is paused" : "You have control of this tab"}</b>
        <span class="sub">{paused ? "It waits here until you resume it." : "The agent waits until you hand the tab back."}</span>
      </div>
      <div class="ab-actions">
        <Button size="sm" kind="primary" icon="play" disabled={releasing} onClick={() => steer(resume)}>{paused ? "Resume" : "Hand back"}</Button>
        {paused && <Button size="sm" icon="hand" disabled={releasing} onClick={e => takeover(e.currentTarget)}>Take over</Button>}
        <Button size="sm" kind="ghost" icon="stop" class="ab-stop" disabled={releasing} onClick={() => void stop(tab.id)}>Stop</Button>
      </div>
    </div>
  );
}

/** One of the person's own tabs while the agent works in it (they said yes for this run): a way to take that back. */
export function PersonalTabBar({ tab }: { tab: Tab }) {
  const step = agentSteps.value[tab.id];
  if (tab.agent || !step) return null;
  return <ActivePersonalTabBar tab={tab} step={step} />;
}

function ActivePersonalTabBar({ tab, step }: { tab: Tab; step: { text: string; at: number } }) {
  void grants.value;
  const working = () => { const s = agentSteps.value[tab.id]; return !tab.agent && !!s && Date.now() - s.at <= RECENT_MS && accessGranted(); };
  useTimely(() => String(working()), 3000);
  if (!working()) return null;
  return (
    <div class="agent-bar" data-mini-region="agent-bar" data-mini-region-label="Agent controls" data-state="driving" role="region" aria-label="Agent controls">
      <span class="ab-mark" aria-hidden="true"><span class="ab-pulse" /><Icon name="agent" size={13} /></span>
      <div class="ab-text">
        <b>The agent is using this tab</b>
        <span class="sub" title={step.text}>{step.text || "You said it could use your tabs for this task."}</span>
      </div>
      <div class="ab-actions">
        <Button size="sm" onClick={() => { revokeAccess(); mini.ui.toast("The agent can't use your tabs now."); }}>Take back access</Button>
        <Button size="sm" kind="ghost" icon="stop" class="ab-stop" disabled={stopping.value.has(tab.id)} onClick={() => void stop(tab.id)}>Stop</Button>
      </div>
    </div>
  );
}

/** The question "may the agent use your tab?", asked once per run before the first time (B21b). */
export function AccessBar({ request, extra }: { request: AccessRequest; extra: number }) {
  return (
    <div class="prompt-bar" role="alertdialog" aria-label="The agent asks to use your tab">
      <span class="prompt-ic" style={{ color: "var(--agent)" }}><Icon name="agent" size={15} /></span>
      <span class="prompt-t">The agent wants to use your tab <b>{request.title.slice(0, 60) || request.host}</b>{request.host && request.title ? <span class="muted"> · {request.host}</span> : null}. It can read and act on your open tabs until this task ends.{extra > 0 && <span class="muted"> · {extra} more waiting</span>}</span>
      <Button size="sm" onClick={() => answerAccess(request.id, false)}>Don't allow</Button>
      <Button size="sm" kind="primary" onClick={() => answerAccess(request.id, true)}>Allow for this task</Button>
    </div>
  );
}

export const pendingAccess = () => accessRequests.value;
