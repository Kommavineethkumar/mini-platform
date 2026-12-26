// The person's press on a receipt's card (ui/ReceiptCard.tsx): each ticked row goes to its app through that app's own action,
// as the person's change, and what was saved is kept with how to take it back. It is written down after every row, so a window
// that closes halfway never saves a row twice. `core/receipt.ts` has the rules; nothing here asks a model anything.
import type { UndoPlatform } from "./going-back";
import { RECEIPT_APPS, isDay, readSaved, sameReceipt, type FieldValue, type ReceiptReview, type ReceiptRow, type SavedEntry, type SavedReceipt } from "./receipt";
import { updateKv } from "./store";

/** The newest times one receipt was saved that are kept. */
const KEPT = 5;

/** Where what was saved from a review is kept. A receipt with no total has no key of its own, so it is kept by the review. */
const keyOf = (r: ReceiptReview): string => r.key ?? `receipt:one:${r.id}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** What stops a row from being saved, by field, in words for the person; empty when it can be. */
export function rowProblems(row: Pick<ReceiptRow, "app" | "fields">): Record<string, string> {
  const f = row.fields, out: Record<string, string> = {}, positive = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
  const name = row.app === "spending" ? "what" : "name";
  if (!String(f[name] ?? "").trim()) out[name] = "Give it a name";
  if (row.app !== "belongings" && !positive(f.amount)) out.amount = "Type the amount";
  if (row.app === "belongings") for (const k of ["price", "warrantyMonths", "returnDays"]) if (f[k] !== undefined && !positive(f[k])) out[k] = "Type a number above 0, or leave it empty";
  const day = row.app === "spending" ? "date" : row.app === "belongings" ? "bought" : "next";
  if (!isDay(f[day])) out[day] = "Pick a day";
  return out;
}

/** The call that saves a row. `again` numbers a second time the person chose to save the same receipt. */
export function rowCall(r: ReceiptReview, row: Pick<ReceiptRow, "id" | "app" | "fields">, again: boolean): { action: string; input: Record<string, FieldValue> } {
  const input = Object.fromEntries(Object.entries(row.fields).filter(([, v]) => v !== "" && v !== undefined));
  // Spending writes an entry with the same key once, so a press that was cut off and made again adds nothing twice.
  if (row.app === "spending") Object.assign(input, { key: again || !r.key ? `receipt:${r.id}` : `${r.key}:${r.number ?? r.shop.toLowerCase()}`.slice(0, 120), ...(r.currency.spending ? { currency: r.currency.spending } : {}) });
  return { action: RECEIPT_APPS[row.app].add, input };
}

async function call(p: UndoPlatform, action: string, input: unknown): Promise<unknown> {
  const res = await p.invoke(action, input, "");
  if (res.status === "ok") return res.output;
  throw new Error(res.status === "denied" ? res.error?.message ?? "Your rules do not allow it." : "It waits for your answer in Requests.");
}

/** `{ entry }`, `{ thing }` or `{ bill }`, by the id the app gave it. */
const idOf = (v: unknown): string | undefined => { const made = isObj(v) ? [v.entry, v.thing, v.bill].find(isObj) : undefined; return typeof made?.id === "string" ? made.id : undefined; };
const undoOf = (v: unknown): SavedEntry["undo"] => (isObj(v) && isObj(v.undo) && typeof v.undo.action === "string" ? { action: v.undo.action, input: v.undo.input } : undefined);
const titleOf = (row: Pick<ReceiptRow, "fields">): string => String(row.fields.what ?? row.fields.name ?? "").trim();
const message = (e: unknown): string => (e instanceof Error && e.message ? e.message : "It could not be saved. Try again.");

/** What was saved from this review, and whether another card saved the same receipt. */
export async function receiptState(p: Pick<UndoPlatform, "store">, r: ReceiptReview): Promise<{ saved: SavedEntry[]; elsewhere?: number }> {
  const all = readSaved(await p.store.get(keyOf(r)));
  const other = all.filter((s) => s.review !== r.id && s.entries.length && sameReceipt(r, s)).pop();
  return { saved: all.find((s) => s.review === r.id)?.entries ?? [], ...(other ? { elsewhere: other.at } : {}) };
}

const keep = (p: Pick<UndoPlatform, "store">, r: ReceiptReview, at: number, change: (entries: SavedEntry[]) => SavedEntry[]): Promise<unknown> =>
  updateKv<SavedReceipt[]>(p.store, keyOf(r), (cur) => {
    const all = readSaved(cur), mine = all.find((s) => s.review === r.id) ?? { review: r.id, at, shop: r.shop, ...(r.number ? { number: r.number } : {}), entries: [] };
    return [...all.filter((s) => s.review !== r.id), { ...mine, entries: change(mine.entries) }].slice(-KEPT);
  });

export interface SaveResult { saved: SavedEntry[]; failed: { row: string; why: string }[]; /** The same receipt was saved from another card meanwhile: nothing was done. */ elsewhere?: number }

/** Saves the rows, one after the other. One that fails does not stop the next; the card shows why beside it. */
export async function saveReceipt(p: UndoPlatform, r: ReceiptReview, rows: readonly Pick<ReceiptRow, "id" | "app" | "fields">[], o: { now: () => number; again?: boolean }): Promise<SaveResult> {
  const before = await receiptState(p, r);
  if (before.elsewhere !== undefined && !o.again) return { saved: before.saved, failed: [], elsewhere: before.elsewhere };
  const saved = [...before.saved], failed: SaveResult["failed"] = [];
  for (const row of rows) {
    if (saved.some((s) => s.row === row.id)) continue;
    try {
      const { action, input } = rowCall(r, row, before.elsewhere !== undefined || !!o.again);
      const out = await call(p, action, input);
      const id = idOf(out), undo = undoOf(out);
      const made: SavedEntry = { row: row.id, app: row.app, title: titleOf(row), ...(id ? { id } : {}), ...(undo ? { undo } : {}) };
      saved.push(made);
      await keep(p, r, o.now(), (e) => [...e.filter((x) => x.row !== row.id), made]);
      // An entry another app writes gets the category the person usually gives such words. Here they saw one and kept it.
      const entry = isObj(out) && isObj(out.entry) ? out.entry : undefined;
      if (row.app === "spending" && entry && row.fields.category && entry.category !== row.fields.category) await call(p, "spending.update.v1", { id: entry.id, category: row.fields.category }).catch(() => undefined);
    } catch (e) {
      failed.push({ row: row.id, why: message(e) });
    }
  }
  return { saved, failed };
}

/** Takes back what the card saved, each through its own app. What could not be taken back stays listed. */
export async function undoReceipt(p: UndoPlatform, r: ReceiptReview, o: { now: () => number }): Promise<SaveResult> {
  const { saved } = await receiptState(p, r), failed: SaveResult["failed"] = [];
  let left = saved;
  for (const s of [...saved].reverse()) {
    if (!s.undo) { failed.push({ row: s.row, why: `Take it out in ${RECEIPT_APPS[s.app].name}.` }); continue; }
    try {
      await call(p, s.undo.action, s.undo.input);
      left = left.filter((x) => x.row !== s.row);
      await keep(p, r, o.now(), (e) => e.filter((x) => x.row !== s.row));
    } catch (e) {
      failed.push({ row: s.row, why: message(e) });
    }
  }
  return { saved: left, failed };
}
