// Island state: one entry per app, the top-band island shows the winner by priority, latest wins on ties.
// Priority (S5): Needs you › Listening › Working › Done › Admin › Rest.
import type { ApprovalRequest } from "@mini/types";
import type { Asked } from "./askWords";
import { summaryShown } from "./summaryShown";

export type IslandKind = "needs" | "listening" | "working" | "done" | "admin" | "rest";
export const ISLAND_PRIORITY: Record<IslandKind, number> = { needs: 5, listening: 4, working: 3, done: 2, admin: 1, rest: 0 };
export const ISLAND_LABEL: Record<IslandKind, string> = { needs: "Needs you", listening: "Listening", working: "Working", done: "Done", admin: "Admin", rest: "Idle" };
/** "Done" is a moment, not a place: it fades after this long. */
export const DONE_TTL_MS = 10_000;

export interface IslandEntry {
  appId: string;
  kind: IslandKind;
  text: string;
  /** 0..1 */
  progress?: number;
  at: number;
  /** Optional "n of m" label. */
  label?: string;
  requestId?: string;
}

const ALIASES: Record<string, IslandKind> = {
  needs: "needs", needs_you: "needs", "needs-you": "needs", needsyou: "needs", attention: "needs", approval: "needs", waiting: "needs",
  listening: "listening", listen: "listening", voice: "listening",
  working: "working", running: "working", busy: "working", active: "working", progress: "working",
  done: "done", complete: "done", completed: "done", success: "done", ok: "done",
  admin: "admin",
  rest: "rest", idle: "rest", clear: "rest", none: "rest", "": "rest",
};

export function normalizeIslandState(s: unknown): IslandKind {
  const k = String(s ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  return ALIASES[k] ?? "working";
}

/** progress may be a fraction (0..1), a percent (>1) or `{done,total}`. */
export function progressOf(p: unknown): { frac: number; label?: string } | undefined {
  if (typeof p === "number" && Number.isFinite(p)) return { frac: Math.max(0, Math.min(1, p > 1 ? p / 100 : p)) };
  if (p && typeof p === "object") {
    const { done, total } = p as { done?: unknown; total?: unknown };
    if (typeof done === "number" && typeof total === "number" && total > 0) return { frac: Math.max(0, Math.min(1, done / total)), label: `${done} of ${total}` };
  }
  return undefined;
}

export type IslandMap = Record<string, IslandEntry>;

/** Apply an `island` event/message. A "rest" state removes the app's entry. */
export function applyIsland(map: IslandMap, ev: { appId: string; state?: unknown; text?: unknown; progress?: unknown }, at = Date.now()): IslandMap {
  const kind = normalizeIslandState(ev.state);
  if (kind === "rest") {
    if (!(ev.appId in map)) return map;
    const { [ev.appId]: _gone, ...rest } = map;
    return rest;
  }
  const pr = progressOf(ev.progress);
  return { ...map, [ev.appId]: { appId: ev.appId, kind, text: String(ev.text ?? "").slice(0, 160), progress: pr?.frac, label: pr?.label, at } };
}

export function pruneIsland(map: IslandMap, keepApp: (id: string) => boolean): IslandMap {
  const keys = Object.keys(map);
  const kept = keys.filter((k) => keepApp(k));
  if (kept.length === keys.length) return map;
  return Object.fromEntries(kept.map((k) => [k, map[k]!]));
}

/** Expired "done" entries are dropped. */
export function sweepIsland(map: IslandMap, now = Date.now(), ttl = DONE_TTL_MS): IslandMap {
  const dead = Object.values(map).filter((e) => e.kind === "done" && now - e.at > ttl).map((e) => e.appId);
  if (!dead.length) return map;
  const next = { ...map };
  for (const k of dead) delete next[k];
  return next;
}

/** Pending requests become one synthetic "Needs you" entry (one request: its summary; several: a count). */
export function requestEntry(reqs: (Pick<ApprovalRequest, "id" | "summary" | "createdAt"> & Asked)[], dismissed: ReadonlySet<string> = new Set()): IslandEntry | null {
  const live = reqs.filter((r) => !dismissed.has(r.id));
  if (!live.length) return null;
  const latest = live.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
  return {
    appId: "core.requests",
    kind: "needs",
    text: live.length === 1 ? summaryShown(latest) : `${live.length} requests need you`,
    at: latest.createdAt,
    requestId: live.length === 1 ? latest.id : undefined,
  };
}

/** The entry the island shows: highest priority, then most recent. Expired "done" entries do not count. */
export function pickIsland(entries: IslandEntry[], now = Date.now()): IslandEntry | null {
  let best: IslandEntry | null = null;
  for (const e of entries) {
    if (e.kind === "rest") continue;
    if (e.kind === "done" && now - e.at > DONE_TTL_MS) continue;
    if (!best || ISLAND_PRIORITY[e.kind] > ISLAND_PRIORITY[best.kind] || (ISLAND_PRIORITY[e.kind] === ISLAND_PRIORITY[best.kind] && e.at > best.at)) best = e;
  }
  return best;
}

export function sortEntries(entries: IslandEntry[]): IslandEntry[] {
  return [...entries].sort((a, b) => ISLAND_PRIORITY[b.kind] - ISLAND_PRIORITY[a.kind] || b.at - a.at);
}

// ---------------------------------------------------------------- island takeover (CONTRACT § 5, "Island takeover")
// An app view in the `topbar-island` slot (today: Voice Island) can take over the whole top band (`bar`) or the whole
// content area (`stage`). This is the pure part: what the app may ask for, and what the shell does for each change.

/** The Island app (owns the whole top-band island) and the Voice app (provides the voice session). */
export const ISLAND_ID = "dev.mini.island";
export const VOICE_ID = "dev.mini.voice";
/** The retired app that did both; still understood while it is installed and the Island app is not. */
export const VOICE_ISLAND_ID = "dev.mini.voice-island";
export type TakeoverMode = "rest" | "bar" | "stage";
export const TAKEOVER_MODES: readonly TakeoverMode[] = ["rest", "bar", "stage"];
export const isTakeoverMode = (v: unknown): v is TakeoverMode => typeof v === "string" && (TAKEOVER_MODES as readonly string[]).includes(v);

/** The top band's height (px). Must match `--band-h` in styles.css, the one CSS source. */
export const BAND_H = 48;
/** px at the bar's left that the window's traffic lights cover (desktop, when the sidebar does not sit under them). */
export const TRAFFIC_LIGHTS_W = 80;
/** The shell's own "Mic in use" chip sits this far from the bar's right edge; the app keeps `[right, right + width]` free. */
export const MIC_CHIP = { right: 206, width: 100 } as const;

export const FOLD_MS = 540;
export const ENTER_MS = 300;
export const LEAVE_MS = 260;
export const REDUCED_MS = 160;

/** An app → shell `island.mode` message, validated. `id` is echoed in the answer. Anything else is dropped. */
export function parseModeRequest(d: unknown): { mode: TakeoverMode; id?: string } | null {
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  const m = d as Record<string, unknown>;
  if (m.mini !== 1 || m.type !== "island.mode" || !isTakeoverMode(m.mode)) return null;
  if (m.id !== undefined && (typeof m.id !== "string" || m.id.length === 0 || m.id.length > 200)) return null;
  return { mode: m.mode, id: m.id as string | undefined };
}

export type ModeKind = "enter" | "leave" | "unfold" | "fold";
export interface ModePlan {
  kind: ModeKind;
  durationMs: number;
  /** Where the iframe's box is while the change runs, and once it has settled. */
  during: "band" | "stage";
  after: "band" | "stage" | "none";
  /** Stage amount at the end: 0 = the bar strip, 1 = the whole stage. */
  amount: number;
}

/** What the shell does to go from one mode to another. Null when there is nothing to do. */
export function planMode(from: TakeoverMode, to: TakeoverMode, reduceMotion: boolean): ModePlan | null {
  if (from === to) return null;
  const ms = (n: number) => (reduceMotion ? REDUCED_MS : n);
  if (to === "rest") return { kind: "leave", durationMs: ms(LEAVE_MS), during: from === "stage" ? "stage" : "band", after: "none", amount: from === "stage" ? 1 : 0 };
  if (from === "rest") return to === "bar"
    ? { kind: "enter", durationMs: ms(ENTER_MS), during: "band", after: "band", amount: 0 }
    : { kind: "enter", durationMs: ms(ENTER_MS), during: "stage", after: "stage", amount: 1 };
  return to === "stage"
    ? { kind: "unfold", durationMs: ms(FOLD_MS), during: "stage", after: "stage", amount: 1 }
    : { kind: "fold", durationMs: ms(FOLD_MS), during: "stage", after: "band", amount: 0 };
}

/** The topband (title, layout buttons …) is covered and must not be reachable by keyboard while the app owns it. */
export const takesOverBand = (mode: TakeoverMode) => mode !== "rest";

/** `firstParty` is the host's word, from where the install came from (never from the manifest's publisher): only a first-party app may take over the top band. A host that does not send it is an older host, which only installs first-party ids. */
export interface TakeoverApp { id: string; enabled: boolean; firstParty?: boolean; manifest: { entry?: { ui?: string }; views?: { id: string; slots?: string[] }[] } }
/** The Voice Island app, when it is installed, enabled and has a `topbar-island` view. */
export function voiceIslandApp<T extends TakeoverApp>(apps: readonly T[]): T | null {
  return apps.find((a) => a.id === VOICE_ISLAND_ID && a.enabled && a.firstParty !== false && a.manifest.entry?.ui && a.manifest.views?.some((v) => v.slots?.includes("topbar-island"))) ?? null;
}

const hasSlotView = (a: TakeoverApp, id: string) => !!a.manifest.entry?.ui && !!a.manifest.views?.some((v) => v.id === id && v.slots?.includes("topbar-island"));
/** The Island app, when it is installed, enabled and has its `bar` view. */
export function islandApp<T extends TakeoverApp>(apps: readonly T[]): T | null {
  return apps.find((a) => a.id === ISLAND_ID && a.enabled && a.firstParty !== false && hasSlotView(a, "bar")) ?? null;
}
/** The Voice app, when it is installed, enabled and has its `session` view (the part that holds the microphone and the session). */
export function voiceSessionApp<T extends TakeoverApp>(apps: readonly T[]): T | null {
  return apps.find((a) => a.id === VOICE_ID && a.enabled && a.firstParty !== false && hasSlotView(a, "session")) ?? null;
}
/** Who shows the island in the band: the Island app, else the retired Voice Island app (unless the new Voice is there, which it would only get in the way of). */
export function takeoverApp<T extends TakeoverApp>(apps: readonly T[]): T | null {
  return islandApp(apps) ?? (voiceSessionApp(apps) ? null : voiceIslandApp(apps));
}
/** The app that answers Voice commands (start, press, release, end, mute): Voice, else the retired Voice Island app, else nobody. */
export function voiceCommandApp<T extends TakeoverApp>(apps: readonly T[]): T | null {
  return voiceSessionApp(apps) ?? voiceIslandApp(apps);
}
