// Ambient rim (Labs, `labs.rim`; docs/design/mini-vision/command.html#ambient), the pure part: which pane on screen is busy, and with
// what. A soft light along the pane's edge says so at a glance, without reading anything: one colour and one pace per kind (working,
// waiting on you, listening), each with its own small glyph so it never rests on colour alone. The live store is rimStore.ts and the
// light itself frame/Rim.tsx.
//
// Display only. Everything here reads state the shell already has (island states, live activities, pending requests, the Browser's
// word that the Agent holds a tab, the microphone bridge and Voice's session) and decides nothing the Agent may do.
import type { Actor } from "@mini/types";

export type RimKind = "needs" | "listening" | "working";
/** Which light wins when a pane has several: something waiting on you, then listening, then working. */
export const RIM_RANK: Record<RimKind, number> = { needs: 3, listening: 2, working: 1 };
/** What the light says, in words: the pane's accessible name and the glyph's tooltip carry it. */
export const RIM_WORD: Record<RimKind, string> = { needs: "Waiting on you", listening: "Listening", working: "Working" };
/** The glyph each kind carries (kit icon names), so the kind never depends on colour alone. */
export const RIM_ICON: Record<RimKind, string> = { needs: "hand", listening: "mic", working: "agent" };

/** How strong the light is. Whisper is the default: the design warns that a rim can feel like a siren. */
export type RimStrength = "whisper" | "clear";
export const RIM_STRENGTHS: readonly RimStrength[] = ["whisper", "clear"];
export const RIM_STRENGTH_LABEL: Record<RimStrength, string> = { whisper: "Whisper", clear: "Clear" };
export const RIM_PREFS_KEY = "mini.rim.v1";
export interface RimPrefs { strength: RimStrength }
export const RIM_PREFS_DEFAULT: RimPrefs = { strength: "whisper" };

export function parseRimPrefs(v: unknown): RimPrefs {
  const s = v && typeof v === "object" ? (v as Record<string, unknown>).strength : undefined;
  return { strength: s === "clear" || s === "whisper" ? s : RIM_PREFS_DEFAULT.strength };
}

/** A view on screen: a pane column or the dock. */
export interface RimPane { id: string; appId: string }
/** An app's island state (`notify/island`), as the shell keeps it per app. */
export interface RimAppState { appId: string; kind: string }
/** A live activity (`notify/activity`); ended ones are only showing their last words and do not light anything. */
export interface RimActivity { appId: string; kind: string; endedAt?: number }
/** A pending approval request or question. */
export interface RimRequest { appId?: string; actor: Actor; status?: string }

export interface RimInputs {
  panes: readonly RimPane[];
  /** The focused view, to pick between two panes of one app when only one of them should light. */
  focusedId?: string | null;
  appStates?: readonly RimAppState[];
  activities?: readonly RimActivity[];
  requests?: readonly RimRequest[];
  /** Views whose Browser tab the Agent holds right now (`toolbar.state.agent`): the Agent's hands are in that pane. */
  agentHolds?: ReadonlySet<string>;
  /** The app the shell's microphone records for now (the microphone bridge), if any. */
  micApp?: string | null;
  /** The view Voice's words go to while it listens (an Agent pane on screen), if any. */
  voiceTarget?: string | null;
}

/** Island words that light a pane. `done`, `admin` and `rest` do not: they are moments or chores, not something happening here. */
const ISLAND_KIND: Record<string, RimKind | undefined> = { needs: "needs", listening: "listening", working: "working" };
/** Activity kinds that light a pane. A timer, music or a call is not the pane being busy, so they stay dark. */
const ACTIVITY_KIND: Record<string, RimKind | undefined> = { agent: "working", progress: "working", download: "working", recording: "listening" };

const put = (out: Map<string, RimKind>, id: string, k: RimKind) => {
  const had = out.get(id);
  if (!had || RIM_RANK[k] > RIM_RANK[had]) out.set(id, k);
};

/** Of several panes, the one a single event belongs to: the one the Agent holds, then the focused one, then the first. */
function pickOne(panes: readonly RimPane[], holds: ReadonlySet<string>, focusedId: string | null | undefined): RimPane | undefined {
  return panes.find((p) => holds.has(p.id)) ?? panes.find((p) => p.id === focusedId) ?? panes[0];
}

/** Where a request belongs on screen: the app it is about, else the app (or the Agent) that asked. Null when neither is on screen. */
export function requestPane(r: RimRequest, panes: readonly RimPane[], holds: ReadonlySet<string> = new Set(), focusedId: string | null = null): string | null {
  const asker = r.actor.kind === "app" || r.actor.kind === "agent" ? r.actor.appId : undefined;
  for (const appId of [r.appId, asker]) {
    if (!appId) continue;
    const mine = panes.filter((p) => p.appId === appId);
    // The Agent asking about the Browser: the tab its hands are in is where the question is.
    const p = pickOne(mine, r.actor.kind === "agent" ? holds : new Set(), focusedId);
    if (p) return p.id;
  }
  return null;
}

/** The light for each pane on screen, by view id. Panes with nothing happening are left out. */
export function rimByPane(i: RimInputs): Map<string, RimKind> {
  const out = new Map<string, RimKind>();
  const panes = i.panes;
  if (!panes.length) return out;
  const holds = i.agentHolds ?? new Set<string>();
  const byApp = (appId: string, k: RimKind) => { for (const p of panes) if (p.appId === appId) put(out, p.id, k); };

  // The app says what it is doing: every pane of that app shows it (the shell cannot tell which of two panes of one app it means).
  for (const s of i.appStates ?? []) { const k = ISLAND_KIND[s.kind]; if (k) byApp(s.appId, k); }
  for (const a of i.activities ?? []) { if (a.endedAt) continue; const k = ACTIVITY_KIND[a.kind]; if (k) byApp(a.appId, k); }
  // The Agent's hands: the pane whose tab it holds is being worked in.
  for (const p of panes) if (holds.has(p.id)) put(out, p.id, "working");
  // Something waits on you: one pane per request, where it was asked from.
  for (const r of i.requests ?? []) {
    if (r.status && r.status !== "pending") continue;
    const id = requestPane(r, panes, holds, i.focusedId ?? null);
    if (id) put(out, id, "needs");
  }
  // Listening: the app the microphone records for, and the Agent pane Voice is speaking to.
  if (i.micApp) byApp(i.micApp, "listening");
  if (i.voiceTarget && panes.some((p) => p.id === i.voiceTarget)) put(out, i.voiceTarget, "listening");
  return out;
}

/** Who may be looking, as the shell's shared privacy step knows it. */
export interface RimViewer {
  locked: boolean;
  presenting: boolean;
  /** Glance-safe's audience ("you" with that lab off). */
  audience: "you" | "beside" | "sharing" | "away";
  /** Voice has taken over the whole stage: there are no panes to light. */
  stage?: boolean;
}

/**
 * How the light shows for this viewer, or null for not at all. It only ever gets quieter: Presenting, sharing, away and a locked Mini
 * put it out (a shared screen should not show where something waits), and someone beside you gets a whisper whatever you chose.
 */
export function rimFor(v: RimViewer, chosen: RimStrength): RimStrength | null {
  if (v.locked || v.presenting || v.stage || v.audience === "sharing" || v.audience === "away") return null;
  return v.audience === "beside" ? "whisper" : chosen;
}
