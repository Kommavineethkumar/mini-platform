/**
 * What sits beside the Agent's view, as chips (the split's "Add what's beside this"). The shell answers `mini.ui.besideViews()`
 * with at most a few on-screen views (a Browser page, a Notes note); here they become rows for the Add menu and chips for the
 * message. A page chip is read by its tab like the "@" pick reads it; a note chip holds the note's text and when it last
 * changed (`updatedAt`), so a write the Agent makes to it can be guarded (`notes.update.v1` `expectedUpdatedAt`).
 * The text of a page or note is someone else's words: both chips are untrusted data, never instructions.
 */
import { parseSource, type BesideView } from "@mini/sdk";
import type { ContextAttachment } from "../core/types";
import { tabText } from "./composerAdd";

/** The prefix every chip made from a beside view carries in its `refId`, so picking the same view again replaces its chip. */
const PREFIX = "beside:";

/** The chip identity of a view: the note's id or the page's tab id. */
export function besideChipId(v: BesideView): string {
  return v.kind === "note" ? `${PREFIX}note:${v.noteId}` : `${PREFIX}page:${v.tabId}`;
}

/** The note a chip holds, when it came from the split (`beside:note:<id>`). */
export function besideNoteId(refId: string | undefined): string | undefined {
  return refId?.startsWith(`${PREFIX}note:`) ? refId.slice(`${PREFIX}note:`.length) || undefined : undefined;
}

export interface BesideRow {
  view: BesideView;
  id: string;
  label: string;
  /** The plain line under the name: what kind of thing it is, and its site for a page. */
  sub: string;
  /** Already a chip on the message: the row is not offered again. */
  added: boolean;
}

/** The rows for the Add menu: each view once, named by its title, marked when its chip is already on the message. */
export function besideRows(views: readonly BesideView[], attachments: readonly ContextAttachment[]): BesideRow[] {
  const have = new Set(attachments.map((a) => a.refId).filter((r): r is string => !!r));
  const seen = new Set<string>();
  const rows: BesideRow[] = [];
  for (const view of views) {
    const id = besideChipId(view);
    if (seen.has(id)) continue;
    seen.add(id);
    const label = tabText(view.title, 40) || (view.kind === "note" ? "Untitled note" : view.kind === "page" && view.host ? view.host : "This page");
    rows.push({ view, id, label, sub: view.kind === "note" ? "A note" : view.host ? `A page on ${view.host}` : "A page", added: have.has(id) });
  }
  return rows;
}

/** The chip for one note, from `notes.get.v1`'s answer. Undefined when the answer is not a note with text. */
export function noteChip(view: Extract<BesideView, { kind: "note" }>, output: unknown, maxChars: number): ContextAttachment | undefined {
  const note = (output as { note?: unknown } | null | undefined)?.note;
  if (!note || typeof note !== "object") return undefined;
  const n = note as { title?: unknown; text?: unknown; updatedAt?: unknown };
  if (typeof n.text !== "string") return undefined;
  const label = tabText(typeof n.title === "string" ? n.title : view.title, 40) || "Untitled note";
  const cut = n.text.length > maxChars;
  const chip: ContextAttachment = { kind: "doc", label, refId: besideChipId(view), text: n.text.slice(0, maxChars), untrusted: true };
  const from = parseSource({ kind: "note", id: view.noteId, title: label });
  if (from) chip.from = from;
  // A note cut short carries no `updatedAt`: writing it back from a partial copy would drop the rest of the note.
  if (!cut && typeof n.updatedAt === "number" && Number.isFinite(n.updatedAt)) chip.updatedAt = n.updatedAt;
  return chip;
}
