// Pre-mended, round thirteen: Undo kept past leaving the page (design hub settings.html#premended; LABS-BUILT.md "Pre-mended").
// A staged fix that ran keeps its Undo for its horizon even when the person leaves the settings page and comes back, or
// reloads. What is kept: the card's own words (what went wrong, what changed, the diff) and the plain data the planner's
// `keep` gave, from which `reviveUndo` (fixPlanners.ts) rebuilds the very same Undo. Nothing else.
//
// On this device only: the window's localStorage, never the host or a portal. Checked when read back: every field must be
// the shape and size it is written with, the horizon must not have passed, and a record can never last longer than its own
// horizon from now, nor longer than an hour; anything else is dropped. One record per kind of fix and context, so a card
// never shows another context's Undo. Undo itself is still the person's press, and only within the horizon.
import type { Context } from "@mini/types";
import { KEPT_SOURCES, reviveUndo, type FixPart, type KeptSource, type StagedFix, type UndoContexts } from "./fixPlanners";

/** The localStorage key (one list for every kept fix). */
export const KEPT_KEY = "mini.premended.kept";
/** No kept Undo outlives this, whatever a record says. */
export const KEEP_MAX_MS = 60 * 60_000;
const MAX_RECORDS = 20;

/** A fix that ran, kept so its Undo survives leaving the page. */
export interface KeptFix {
  v: 1;
  id: string;
  source: KeptSource;
  /** The context it ran in (`scopeOf`); only a card in the same context shows it. */
  scope: string;
  /** What went wrong, as the card said it when the fix was staged. */
  message: string;
  summary: string;
  /** What changed, in one sentence. */
  done: string;
  /** The changes that ran. */
  diff: string[];
  parts?: FixPart[];
  picked?: string[];
  /** When Undo goes (ms since the epoch). */
  until: number;
  undoFor: number;
  /** The planner's `keep` data, read back only through `reviveUndo`. */
  data: unknown;
}

/** What a card gives `useStagedFix` so its fix's Undo is kept: which fix, in which context, and how to rebuild Undo. */
export interface FixKeep {
  source: KeptSource;
  scope: string;
  revive(rec: KeptFix): StagedFix | undefined;
}

/** The context a kept fix belongs to: account, organisation and workspace. Undefined until the contexts are known. */
export function scopeOf(ctx: Context | undefined | null): string | undefined {
  return ctx ? `${ctx.account ?? ""}|${ctx.org ?? ""}|${ctx.workspace}` : undefined;
}

function storage(): Storage | undefined {
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}

/** localStorage can be written here (it cannot in some private windows): only then may a card promise to keep Undo. */
let writable: boolean | undefined;
export function canKeep(): boolean {
  if (writable !== undefined) return writable;
  const s = storage();
  if (!s) return false;
  // Probed once per window: each write would reach every other window of the profile as a storage event.
  try { s.setItem(`${KEPT_KEY}.probe`, "1"); s.removeItem(`${KEPT_KEY}.probe`); writable = true; } catch { writable = false; }
  return writable;
}

const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const texts = (v: unknown, n: number, max: number): v is string[] => Array.isArray(v) && v.length <= n && v.every((x) => text(x, max));
const part = (v: unknown): v is FixPart => {
  const p = v as Record<string, unknown> | null;
  return !!p && typeof p === "object" && text(p.key, 100) && text(p.label, 200) && text(p.from, 300) && text(p.to, 300);
};

/** One record, checked field by field; undefined when anything is off or its Undo is no longer due. */
export function checkKept(raw: unknown, now = Date.now()): KeptFix | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || !text(r.id, 1000) || !text(r.scope, 300) || !KEPT_SOURCES.includes(r.source as KeptSource)) return undefined;
  if (!text(r.message, 2000) || !text(r.summary, 1000) || !text(r.done, 1000) || !texts(r.diff, 64, 500)) return undefined;
  if (r.parts !== undefined && !(Array.isArray(r.parts) && r.parts.length <= 32 && r.parts.every(part))) return undefined;
  if (r.picked !== undefined && !texts(r.picked, 32, 100)) return undefined;
  const until = r.until, undoFor = r.undoFor;
  if (typeof until !== "number" || typeof undoFor !== "number" || !Number.isFinite(until) || !Number.isFinite(undoFor)) return undefined;
  if (undoFor <= 0 || undoFor > KEEP_MAX_MS || until <= now || until > now + undoFor) return undefined;
  return {
    v: 1, id: r.id, source: r.source as KeptSource, scope: r.scope, message: r.message, summary: r.summary, done: r.done,
    diff: [...r.diff], ...(r.parts ? { parts: (r.parts as FixPart[]).map((p) => ({ key: p.key, label: p.label, from: p.from, to: p.to })) } : {}),
    ...(r.picked ? { picked: [...(r.picked as string[])] } : {}), until, undoFor, data: r.data,
  };
}

function readAll(now: number): KeptFix[] {
  const s = storage();
  if (!s) return [];
  let raw: unknown;
  try { raw = JSON.parse(s.getItem(KEPT_KEY) ?? "[]"); } catch { raw = []; }
  return Array.isArray(raw) ? raw.map((x) => checkKept(x, now)).filter((x): x is KeptFix => !!x) : [];
}

function writeAll(list: KeptFix[]): boolean {
  const s = storage();
  if (!s) return false;
  try {
    if (list.length) s.setItem(KEPT_KEY, JSON.stringify(list.slice(-MAX_RECORDS))); else s.removeItem(KEPT_KEY);
    return true;
  } catch { return false; }
}

/** The kept fix for this kind of fix in this context, if its Undo is still due. Drops what is gone or malformed. */
export function readKept(source: KeptSource, scope: string, now = Date.now()): KeptFix | undefined {
  const s = storage();
  const all = readAll(now);
  // Write back only what passed the checks, so a bad or stale record does not linger.
  if (s && s.getItem(KEPT_KEY) !== null) writeAll(all);
  return all.find((r) => r.source === source && r.scope === scope);
}

/** Keep a fix that ran (it replaces any older one of the same kind in the same context). False when it could not be kept. */
export function saveKept(rec: KeptFix, now = Date.now()): boolean {
  if (!checkKept(rec, now)) return false;
  let json: string;
  try { json = JSON.stringify(rec.data); } catch { return false; }
  if (json === undefined || json.length > 20_000) return false;
  const rest = readAll(now).filter((r) => !(r.source === rec.source && r.scope === rec.scope));
  return writeAll([...rest, { ...rec, data: JSON.parse(json) }]);
}

/** Forget a kept fix: its Undo ran, its time passed, or the failure is back as it was. */
export function dropKept(source: KeptSource, scope: string, id?: string, now = Date.now()): void {
  const s = storage();
  if (!s || s.getItem(KEPT_KEY) === null) return;
  writeAll(readAll(now).filter((r) => !(r.source === source && r.scope === scope && (id === undefined || r.id === id))));
}

/** The fix a kept record stands for, with its Undo rebuilt. It cannot be applied again: only Undo is offered. */
export function keptFix(rec: KeptFix, undo: () => Promise<void>): StagedFix {
  return {
    id: rec.id,
    summary: rec.summary,
    diff: rec.diff,
    done: rec.done,
    ...(rec.parts && rec.parts.length > 1 ? { parts: rec.parts, doneFor: () => rec.done } : {}),
    undoFor: rec.undoFor,
    apply: () => Promise.reject(new Error("This fix already ran.")),
    undo: () => undo(),
  };
}

/** What a page passes `useStagedFix` to keep a fix's Undo past leaving it; undefined without a context yet. */
export function keepFix<S extends KeptSource>(source: S, scope: string | undefined, ctx: UndoContexts[S]): FixKeep | undefined {
  if (scope === undefined) return undefined;
  return {
    source,
    scope,
    revive: (rec) => {
      if (rec.source !== source || rec.scope !== scope) return undefined;
      const undo = reviveUndo(source, rec.data, ctx);
      return undo ? keptFix(rec, undo) : undefined;
    },
  };
}
