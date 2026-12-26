// "Lay out on a board…" pressed in Notes, Tables or Files (Labs, `labsOutAndBack`; useLayOut.tsx): Canvas is opened with
// `{ layOut: { kind, id, at } }`, and shows that note or table in "Lay out a note or table", at its preview. Nothing goes on the board
// before the person presses there. View params come back with a restored layout, so one press counts once and not for long (handoff.ts).
//
// An app that may not open other apps' views sends the same params as the data of the `canvas.open` intent (@mini/sdk/onBoards). Pure.
import { CANVAS_OPEN_INTENT } from "@mini/sdk/onBoards";
import { COPIES_LIMITS, type KeptKind } from "./copies";
import { HANDOFF_MAX_AGE_MS } from "./handoff";

export interface LayAsk { kind: KeptKind; id: string; at: number }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** What the view was opened with: the params themselves, or those another app sent with the intent. `params` too, as `view.params` has them (links.ts `wholeBoardOf`). */
export function openedWith(params: unknown): unknown {
  const p = rec(params), data = p?.intent === CANVAS_OPEN_INTENT ? rec(p.data) : null;
  return data ? { ...data, params: data } : params;
}

/** The note or table to show, or null: for params that ask for none, malformed ones, and a press that was a while ago. */
export function readLayAsk(params: unknown, now: number): LayAsk | null {
  const a = rec(rec(params)?.layOut);
  if (!a || (a.kind !== "note" && a.kind !== "table") || typeof a.id !== "string" || !a.id || a.id.length > COPIES_LIMITS.ref) return null;
  if (typeof a.at !== "number" || !Number.isFinite(a.at) || Math.abs(now - a.at) > HANDOFF_MAX_AGE_MS) return null;
  // Canvas keeps no Excel file in step; a path that is none of these came from somewhere else.
  if (a.kind === "table" && !/\.(?:csv|tsv)$/i.test(a.id)) return null;
  return { kind: a.kind, id: a.id, at: a.at };
}

/** The press as one id, for the list of what was already acted on (handoff.ts `addSeen`). */
export const layAskId = (a: LayAsk): string => `layout${Math.trunc(Math.abs(a.at))}`;
