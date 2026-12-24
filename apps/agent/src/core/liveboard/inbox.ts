// Live board: the inbox. `agent.run.board.v1` (worker) leaves a run's edits and the view's requests here; the run, wherever
// it runs (a view or the worker), takes them at its next tool boundary. One record per run, next to its `ctl:` record.
import { updateKv } from "../store";
import type { KvStore } from "../types";
import { BOARD_FIELDS, MAX_EDIT_TEXT, MAX_EDITS, MAX_KEY, type BoardEdit, type BoardEditKind, type BoardField, type BoardTarget } from "./types";

export const boardInboxKey = (runId: string) => `board-inbox:${runId}`;

/** What the person asked of the board from the view: draw one, or close it. */
export interface BoardRequest { cmd: "draw" | "close"; at: number; board?: BoardTarget }

export interface BoardInbox {
  /** Edits in arrival order. The run reads them; it never removes them (so a delivery and a read cannot race). */
  edits: BoardEdit[];
  /** Every edit id ever delivered, so each is taken once however often Canvas sends it. */
  ids: string[];
  /** The board's link, when Canvas sent one. */
  link?: string;
  request?: BoardRequest;
}

const KINDS: readonly BoardEditKind[] = ["add", "change", "remove", "connect", "disconnect"];
const ID = /^[A-Za-z0-9._:-]{1,200}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length ? v.slice(0, max) : undefined);

/** One edit as the contract shapes it, or why it is not one. Text is kept as written (bounded): it is shown as untrusted data. */
export function parseEdit(raw: unknown): BoardEdit | { error: string } {
  if (!isRecord(raw)) return { error: "an edit must be an object" };
  if (typeof raw.id !== "string" || !ID.test(raw.id)) return { error: "an edit needs an id (letters, digits and . _ : -)" };
  if (!isRecord(raw.by) || typeof raw.by.id !== "string" || !raw.by.id || typeof raw.by.name !== "string") return { error: `edit ${raw.id} needs by: { id, name }` };
  if (typeof raw.at !== "number" || !Number.isFinite(raw.at)) return { error: `edit ${raw.id} needs at (a time in ms)` };
  if (!KINDS.includes(raw.kind as BoardEditKind)) return { error: `edit ${raw.id} needs kind: ${KINDS.join(", ")}` };
  if (raw.near !== undefined && (!Array.isArray(raw.near) || !raw.near.every((n) => typeof n === "string"))) return { error: `edit ${raw.id}: near must be a list of ids` };
  if (raw.field !== undefined && !BOARD_FIELDS.includes(raw.field as BoardField)) return { error: `edit ${raw.id} needs field: ${BOARD_FIELDS.join(", ")}` };
  const card = str(raw.card, MAX_KEY);
  const step = str(raw.step, 200);
  const shape = str(raw.shape, 200);
  const before = str(raw.before, MAX_EDIT_TEXT);
  const after = str(raw.after, MAX_EDIT_TEXT);
  const near = (raw.near as string[] | undefined)?.slice(0, 20).map((n) => n.slice(0, 200));
  return {
    id: raw.id,
    by: { id: raw.by.id.slice(0, 200), name: raw.by.name.slice(0, 120) },
    at: raw.at,
    kind: raw.kind as BoardEditKind,
    ...(step ? { step } : {}),
    ...(shape ? { shape } : {}),
    ...(before !== undefined ? { before } : {}),
    ...(after !== undefined ? { after } : {}),
    ...(near?.length ? { near } : {}),
    ...(card ? { card } : {}),
    ...(card && raw.field ? { field: raw.field as BoardField } : {}),
  };
}

const empty = (): BoardInbox => ({ edits: [], ids: [] });
const read = (cur: BoardInbox | undefined): BoardInbox => (cur && Array.isArray(cur.edits) && Array.isArray(cur.ids) ? cur : empty());

/**
 * Leave edits for a run. Each id is taken once: one already delivered is acknowledged again and not repeated. Returns the
 * ids the run now has (`seen`), which is every id in the call.
 */
export async function deliverEdits(kv: KvStore, runId: string, edits: readonly BoardEdit[], link?: string): Promise<string[]> {
  const seen: string[] = [];
  await updateKv<BoardInbox>(kv, boardInboxKey(runId), (cur) => {
    const box = read(cur);
    const known = new Set(box.ids);
    const next: BoardInbox = { ...box, edits: [...box.edits], ids: [...box.ids], ...(link ? { link } : {}) };
    seen.length = 0;
    for (const edit of edits) {
      if (!seen.includes(edit.id)) seen.push(edit.id);
      if (known.has(edit.id)) continue;
      known.add(edit.id);
      next.ids.push(edit.id);
      next.edits.push(edit);
    }
    next.edits = next.edits.slice(-MAX_EDITS);
    next.ids = next.ids.slice(-MAX_EDITS * 5);
    return next;
  });
  return seen;
}

export async function readInbox(kv: KvStore, runId: string): Promise<BoardInbox> {
  return read((await kv.get(boardInboxKey(runId))) as BoardInbox | undefined);
}

/** The view's "Draw this on a board" (`draw`) and "Close board" (`close`) for a run that is going: taken at its next step. */
export async function requestBoard(kv: KvStore, runId: string, request: BoardRequest): Promise<void> {
  await updateKv<BoardInbox>(kv, boardInboxKey(runId), (cur) => ({ ...read(cur), request }));
}

export async function clearInbox(kv: KvStore, runId: string): Promise<void> {
  await kv.delete?.(boardInboxKey(runId));
}
