// Stain (Labs, off by default; round one hundred and ten, round one hundred and seven's gap). The What Stain kept sheet's
// Opens (./stainPlaces.ts) name the notes and files the Agent put a page's value into, as the Agent kept them when it wrote.
// A file the person renamed in Files since then was still named, and opened, at its old path, so the Editor or Files opened
// whatever was there now. Mini's window already hears the person's renames (Files' `files.moved {from, to}` after its own
// Rename dialog, and the answer to a `files.rename.v1` the bar ran; ../frame/kinMoves.ts), but Kin passes them to the Editor
// and drops them once it has. So, while Stain is on, the window keeps its own short record of them here: two workspace paths,
// the workspace and when, in this window's local storage (`STAIN_MOVES_KEY`), for as long as the Agent keeps a value (7 days),
// at most `STAIN_MOVES_MAX` per workspace. The sheet follows a file's place through them, oldest first, and shows and opens the
// new path (`followPlaces`). A rename the Agent's own run made, the Agent follows itself (apps/agent/src/core/stain-carry.ts
// `renameSpots`). Nothing is read, written or opened by this; with Stain off nothing is kept, and what was kept is removed.
import { movedPath } from "./bridgeMsg";
import type { StainPlace } from "./stainPlaces";
import { stainLabOn } from "./stainKeptAsk";

/** This window's local storage key: `{v: 1, moves: [{workspace, from, to, at}]}`, paths only. */
export const STAIN_MOVES_KEY = "mini.stain.moves.v1";
/** Renames kept per workspace (the oldest goes first). */
export const STAIN_MOVES_MAX = 100;
/** Workspaces whose renames are kept at once (the one with the oldest rename goes first). */
export const STAIN_MOVES_WORKSPACES = 20;
/** How long a rename is kept: as long as the Agent keeps a value it wrote into Mini (its `CARRY_KEEP_MS`). */
export const STAIN_MOVES_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * One rename the person made in Files: `from` became `to` in `workspace`, at `at` (unix ms). `told` (round one hundred and
 * twenty-two) once an Agent frame of a window was told it (../frame/stainRenames.ts), so a view opened later is told only the rest;
 * since round one hundred and twenty-five, only once an Agent view answered that it followed it.
 */
export interface StainMove { workspace: string; from: string; to: string; at: number; told?: true }

const workspaceOk = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 4096;
const moveOk = (m: unknown, now: number): m is StainMove => {
  const { workspace, from, to, at } = (m ?? {}) as Partial<Record<keyof StainMove, unknown>>;
  return workspaceOk(workspace) && movedPath(from) && movedPath(to) && from !== to
    && typeof at === "number" && Number.isFinite(at) && at <= now + 60_000 && now - at <= STAIN_MOVES_KEEP_MS;
};

/** `moves` oldest first, with at most `STAIN_MOVES_MAX` per workspace and `STAIN_MOVES_WORKSPACES` workspaces, the newest kept. Pure. */
export function boundStainMoves(moves: readonly StainMove[]): StainMove[] {
  const sorted = [...moves].sort((a, b) => a.at - b.at);
  const count = new Map<string, number>();
  const out: StainMove[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const m = sorted[i] as StainMove;
    const n = count.get(m.workspace) ?? 0;
    if (n >= STAIN_MOVES_MAX || (n === 0 && count.size >= STAIN_MOVES_WORKSPACES)) continue;
    count.set(m.workspace, n + 1);
    out.push(m);
  }
  return out.reverse();
}

/** The renames kept in local storage, read back defensively (only the four fields of each and `told`, unexpired), oldest first. Pure. */
export function readStainMoves(raw: string | null, now: number): StainMove[] {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return []; }
  const moves = (v as { v?: unknown; moves?: unknown } | null)?.moves;
  if (!v || typeof v !== "object" || (v as { v?: unknown }).v !== 1 || !Array.isArray(moves)) return [];
  return boundStainMoves(moves.slice(0, STAIN_MOVES_MAX * STAIN_MOVES_WORKSPACES * 2).filter((m) => moveOk(m, now))
    .map((m): StainMove => ({ workspace: m.workspace, from: m.from, to: m.to, at: m.at, ...((m as { told?: unknown }).told === true ? { told: true as const } : {}) })));
}

/** The renames kept now, oldest first (none when storage cannot be read). */
export function keptStainMoves(now = Date.now()): StainMove[] {
  try { return readStainMoves(localStorage.getItem(STAIN_MOVES_KEY), now); } catch { return []; }
}

const sameMove = (a: StainMove, b: StainMove): boolean => a.workspace === b.workspace && a.from === b.from && a.to === b.to && a.at === b.at;

/**
 * Round one hundred and twenty-two: the renames kept for `workspace` that no Agent frame has been told yet, oldest first (none
 * when storage cannot be read).
 */
export function untoldStainMoves(workspace: string, now = Date.now()): StainMove[] {
  return keptStainMoves(now).filter((m) => m.workspace === workspace && !m.told);
}

/** Mark these kept renames as told to the Agent. Changes nothing else, adds nothing, never fails. */
export function markStainMovesTold(told: readonly StainMove[], now = Date.now()): void {
  if (!told.length) return;
  const kept = keptStainMoves(now);
  let changed = false;
  const next = kept.map((m) => {
    if (m.told || !told.some((t) => sameMove(t, m))) return m;
    changed = true;
    return { ...m, told: true as const };
  });
  if (!changed) return;
  try { localStorage.setItem(STAIN_MOVES_KEY, JSON.stringify({ v: 1, moves: next })); } catch { /* storage unavailable */ }
}

/** Remove every kept rename (Stain is off). Never fails. */
export function dropStainMoves(): void {
  try { localStorage.removeItem(STAIN_MOVES_KEY); } catch { /* storage unavailable */ }
}

/**
 * Keep a rename the person made in Files, only while Stain is on (read again here); with it off, what was kept is removed and
 * nothing is added. Answers whether it was kept. Never rejects.
 */
export async function noteStainMove(move: { workspace: string; from: string; to: string }, labOnNow: () => Promise<boolean> = stainLabOn, now: () => number = Date.now): Promise<boolean> {
  if (!workspaceOk(move.workspace) || !movedPath(move.from) || !movedPath(move.to) || move.from === move.to) return false;
  let on = false;
  try { on = await labOnNow(); } catch { on = false; }
  if (!on) { dropStainMoves(); return false; }
  const at = now();
  const next = boundStainMoves([...keptStainMoves(at), { workspace: move.workspace, from: move.from, to: move.to, at }]);
  try {
    localStorage.setItem(STAIN_MOVES_KEY, JSON.stringify({ v: 1, moves: next }));
    return true;
  } catch {
    return false;
  }
}

/** A path after `from` became `to`: the renamed file itself, or anything inside a renamed folder; else as it was. Pure. */
export const followRename = (path: string, from: string, to: string): string =>
  path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;

/** Where a file at `path` is now, after the renames of its workspace (oldest first). Pure. */
export function followPath(path: string, moves: readonly StainMove[]): string {
  let at = path;
  for (const m of [...moves].sort((a, b) => a.at - b.at)) at = followRename(at, m.from, m.to);
  return at;
}

/**
 * The places as they are now: a file renamed since (by `moves`, the renames of the workspace the places are in) is named and
 * opened at its new path, with the path the Agent kept as `was`; notes and files not renamed stay as they were. Two places
 * that are now one file are shown once, the first. Pure.
 */
export function followPlaces(places: readonly StainPlace[], moves: readonly StainMove[]): StainPlace[] {
  const out: StainPlace[] = [];
  const seen = new Set<string>();
  for (const p of places) {
    let place: StainPlace = p;
    if (p.app !== "notes" && moves.length) {
      const path = followPath(p.path, moves);
      if (path !== p.path) place = { app: p.app, path, was: p.was ?? p.path };
    }
    const id = place.app === "notes" ? `note\n${place.note}` : `file\n${place.path}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(place);
  }
  return out;
}
