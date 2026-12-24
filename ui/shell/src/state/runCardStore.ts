// The run on the phone (Labs: labs.runcard; docs/design/mini-vision/mobile.html#live-run), the Mac's runtime. The model is
// state/runCard.ts; the wire and the phone's card are apps/remote/src/runcard.ts and ui/RunCards.tsx.
//
// While the lab is on, the desktop shell keeps a card for each live Agent run the sidebar lists (the same runs Pointer tail and the
// sidebar's Stop work on) and publishes them in its Remote state (state/remoteSync.ts), so the paired phone pins them. It asks the
// Agent about each live run every POLL_MS through its read-only `agent.run.get.v1 {card: true}`, and only while a run is live; a
// card changes only when a step does. From the phone it takes two things, over the existing link (`focus_app core/runcard`, which
// the host marks as from a paired phone), and only for a run on a card now:
//   Stop    the run's sidebar row's own Stop (`sidebar.action {action: "stop"}`), exactly what the sidebar's Stop run does
//   Steer   one of the fixed chips' own words through the Agent's `agent.run.steer.v1`, run as the person like any action the
//           command bar runs, so the usual rules and approvals apply; if it needs an approval, the phone is told so
// The phone sends no words of its own, and nothing here approves anything. With the lab off nothing is asked or published.
import { computed, effect, signal } from "@preact/signals";
import type { InvokeResponse } from "@mini/types";
import {
  MAX_CARDS, cardsSignature, chipById, parseRunCardWire, plain,
  type Outcome, type RunCard, type RunCardDigest, type RunCardLast, type RunCardWire,
} from "../../../../apps/remote/src/runcard";
import { api } from "../api/client";
import { sidebarCommand } from "../frame/sidebar/commands";
import { audienceContext, lockedNow } from "./audience";
import { labRunCard } from "./labSignals";
import { CORE } from "./layout";
import { AGENT_APP, runsFrom, type TailRun } from "./pointerTail";
import { cardOf, parseAgentCard, steerOutcome, whereOf, type AgentCard, type AppNames } from "./runCard";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { appById, layout, relaySessionId } from "./store";

/** The Agent's read-only run action and its steer action (apps/agent/src/worker.ts). */
export const GET_ACTION = "agent.run.get.v1";
export const STEER_ACTION = "agent.run.steer.v1";
/** How often a live run is asked about. */
export const POLL_MS = 3000;
/** Presses remembered, so a retried or doubled command from the phone acts once. */
const SEEN_MAX = 64;

export interface RunCardDeps {
  get: (runId: string, conversation?: string) => Promise<InvokeResponse>;
  stop: (row: SbEntry) => Promise<unknown>;
  steer: (runId: string, text: string, id: string) => Promise<InvokeResponse>;
}
export const runCardDeps: RunCardDeps = {
  get: (runId, conversation) => api.invoke({
    action: GET_ACTION, input: { task: runId, card: true, ...(conversation ? { startingConversation: conversation } : {}) },
  }),
  stop: (row) => sidebarCommand(row, "action", { action: "stop" }),
  steer: (runId, text, id) => api.invoke({ action: STEER_ACTION, input: { task: runId, text, id } }),
};
let deps: RunCardDeps = runCardDeps;
/** Test hook: swap what the store calls. */
export function setRunCardDepsForTest(d: Partial<RunCardDeps> | null): void { deps = d ? { ...runCardDeps, ...d } : runCardDeps; }

// ---------------------------------------------------------------- state

/** The Agent's live runs, as the sidebar lists them (each with its row's Stop). */
export const liveRuns = computed<TailRun[]>(() => runsFrom(entries.value).filter((r) => r.appId === AGENT_APP).slice(0, MAX_CARDS));
/** What the Agent last said of each live run. */
const infos = signal<Readonly<Record<string, AgentCard | null>>>({});
/** Runs Stop was taken for from the phone. */
const stopping = signal<ReadonlySet<string>>(new Set());
/** What became of the phone's last Stop or Steer. */
export const runCardLast = signal<RunCardLast | null>(null);

const appNames = computed<AppNames[]>(() => [...appById.value.values()].map((a) => ({ id: a.id, name: a.manifest.name, actions: (a.manifest.actions ?? []).map((x) => x.id) })));
const openApps = computed(() => new Set(layout.value.items.filter((v) => v.appId !== CORE).map((v) => v.appId)));

const built = computed<RunCard[]>(() => {
  const hide = lockedNow.value && audienceContext.value.widgetsWhenLocked === "hide";
  const known = infos.value, halt = stopping.value, apps = appNames.value, open = openApps.value;
  return liveRuns.value.map((r) => {
    const info = known[r.runId] ?? null;
    return cardOf(r, info, whereOf(info?.lastAction, apps, open), { hide, stopping: halt.has(r.runId) });
  });
});

/** The cards as published: replaced only when a step, the state or the words change, never on every poll. */
export const runCards = signal<RunCard[]>([]);

/** What the Mac publishes to the paired phone while the lab is on (null with it off). */
export const runCardDigest = computed<RunCardDigest | null>(() => (labRunCard.value ? { v: 1, runs: runCards.value, last: runCardLast.value } : null));

// ---------------------------------------------------------------- asking the Agent

let polling = false;
/** Ask the Agent about each live run once; keep an answer only when it changed. */
export async function pollRunCards(): Promise<void> {
  if (polling || !labRunCard.peek()) return;
  polling = true;
  try {
    const rows = liveRuns.peek();
    const got = await Promise.all(rows.map(async ({ runId: id, entry }) => {
      try {
        const res = await deps.get(id, entry.parentId);
        // Honest temporary absence of a starting row is not its progress or a new retry path.
        // The existing card and cadence are just as they were when the startup read missed.
        if (res.status === "ok" && (res.output as { available?: unknown } | null)?.available === false)
          return [id, infos.peek()[id] ?? null] as const;
        return [id, res.status === "ok" ? parseAgentCard(res.output) : null] as const;
      } catch { return [id, infos.peek()[id] ?? null] as const; }
    }));
    const live = new Set(liveRuns.peek().map((r) => r.runId));
    const next: Record<string, AgentCard | null> = {};
    for (const [id, info] of got) if (live.has(id)) next[id] = info;
    // An answer that lands after the lab went off is dropped, so an old card cannot come back when it is turned on again.
    if (!labRunCard.peek()) return;
    if (JSON.stringify(next) !== JSON.stringify(infos.peek())) infos.value = next;
  } finally {
    polling = false;
  }
}

// ---------------------------------------------------------------- from the phone

const seen: string[] = [];
function tell(w: RunCardWire, state: Outcome, say: string): void {
  // A press answered after the lab went off is not kept: with the lab off nothing is, and it would show again when turned back on.
  if (!labRunCard.peek()) return;
  runCardLast.value = { cmd: w.cmd, run: w.run, state, say: plain(say, 160) };
}

/**
 * A Stop or Steer from the paired phone (`focus_app core/runcard` params, which the host marked as from a paired phone). Ignored
 * with the lab off, for any shape but the wire's, for a press already taken, and for a run that is on no card now.
 */
export async function takeRunCardFromPhone(params: unknown): Promise<void> {
  if (!labRunCard.peek()) return;
  const w = parseRunCardWire(params);
  if (!w || seen.includes(w.cmd)) return;
  seen.push(w.cmd);
  if (seen.length > SEEN_MAX) seen.shift();
  const run = liveRuns.peek().find((r) => r.runId === w.run);
  if (!run) { tell(w, "ended", "That run has already ended, so nothing was sent."); return; }
  if (w.kind === "stop") {
    if (stopping.peek().has(run.runId)) { tell(w, "stopping", "Stopping. Edits so far stay on your computer."); return; }
    stopping.value = new Set([...stopping.peek(), run.runId]);
    tell(w, "stopping", "Stopping. Edits so far stay on your computer.");
    try { await deps.stop(run.entry); }
    catch (e) {
      const s = new Set(stopping.peek()); s.delete(run.runId); stopping.value = s;
      tell(w, "failed", (e as { message?: string } | null)?.message || "Your computer could not stop the run. Open Mini to stop it.");
    }
    return;
  }
  const chip = chipById(w.chip);
  if (!chip) return;
  if (stopping.peek().has(run.runId)) { tell(w, "ended", "That run is stopping, so nothing was sent."); return; }
  try {
    // The press's own id, so a retried command (or a second Mini window hearing the same one) delivers once.
    const res = await deps.steer(run.runId, chip.text, `phone-${w.cmd}`);
    const o = steerOutcome(res);
    tell(w, o.state, o.say);
  } catch (e) {
    tell(w, "failed", (e as { message?: string } | null)?.message || "Your computer could not send that. Open Mini to steer.");
  }
}

// ---------------------------------------------------------------- wiring

let wired = false;
const unwire: Array<() => void> = [];
/** Keep the cards while the lab is on in the desktop shell; ask about live runs only while there are some. Idempotent. */
export function wireRunCard(): void {
  if (wired) return;
  wired = true;
  // Only a change of steps, state or words replaces the published cards.
  unwire.push(effect(() => {
    const next = labRunCard.value ? built.value : [];
    if (cardsSignature(next) !== cardsSignature(runCards.peek())) runCards.value = next;
  }));
  // Forget what belongs to runs that ended.
  unwire.push(effect(() => {
    const live = new Set(liveRuns.value.map((r) => r.runId));
    const halt = stopping.peek();
    if ([...halt].some((id) => !live.has(id))) stopping.value = new Set([...halt].filter((id) => live.has(id)));
    const known = infos.peek();
    if (Object.keys(known).some((id) => !live.has(id))) infos.value = Object.fromEntries(Object.entries(known).filter(([id]) => live.has(id)));
  }));
  // Ask the Agent, only with the lab on, in the desktop shell (not a Relay session), and only while a run is live.
  unwire.push(effect(() => {
    const ids = liveRuns.value.map((r) => r.runId).join("\u001f");
    if (!labRunCard.value || relaySessionId.value !== null || !ids) return;
    void pollRunCards();
    const t = setInterval(() => { void pollRunCards(); }, POLL_MS);
    return () => clearInterval(t);
  }));
  // With the lab off, nothing is kept.
  unwire.push(effect(() => {
    if (labRunCard.value) return;
    runCardLast.value = null;
    infos.value = {};
    stopping.value = new Set();
  }));
}

/** Test hook. */
export function __resetRunCardForTests(): void {
  for (const off of unwire.splice(0)) off();
  wired = false;
  polling = false;
  seen.length = 0;
  infos.value = {};
  stopping.value = new Set();
  runCardLast.value = null;
  runCards.value = [];
  deps = runCardDeps;
}
