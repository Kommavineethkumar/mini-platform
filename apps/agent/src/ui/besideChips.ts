/**
 * What sits beside the Agent's view, as chips (the split's "Add what's beside this"). The shell answers `mini.ui.besideViews()`
 * with at most a few on-screen views (a Browser page, a Notes note, the task, event, PDF, file or app another app has open); here
 * they become rows for the Add menu and chips for the message. A page chip is read by its tab like the "@" pick reads it; a note
 * chip holds the note's text and when it last changed (`updatedAt`), so a write the Agent makes to it can be guarded
 * (`notes.update.v1` `expectedUpdatedAt`). Any other thing is attached as its "@" pick is (besideItems.ts). Their text is someone else's words: untrusted data, never instructions.
 */
import { parseSource, sourceKey, type BesideView } from "@mini/sdk";
import { type PickedSource, pickedRefId } from "../core/picked";
import type { ContextAttachment } from "../core/types";
import { tabText } from "./composerAdd";
import { maySecret } from "./yourwork/secrets";

/** The prefix every chip made from a beside view carries in its `refId`, so picking the same view again replaces its chip. */
const PREFIX = "beside:";

type OpenItem = Extract<BesideView, { kind: "item" }>["item"];
type OpenFile = Extract<OpenItem, { kind: "file" | "document" }>;

/** The things whose words the Agent has a way to read, and what each is called. A board or a session has none. */
const NAMED = { task: "Task", event: "Event", app: "App", document: "PDF", file: "File" } as const;
const isFile = (item: OpenItem): item is OpenFile => item.kind === "file" || item.kind === "document";
/** Not a kind that can't be read, nor a file that may hold passwords or keys. */
const readable = (item: OpenItem): item is PickedSource | OpenFile => Object.hasOwn(NAMED, item.kind) && !(isFile(item) && maySecret(item.path));

/** The chip identity of a view: the note's id, the page's tab id, or the thing itself, as when it is picked with "@". */
export function besideChipId(v: BesideView): string {
  if (v.kind === "item") return isFile(v.item) || !readable(v.item) ? `${PREFIX}${sourceKey(v.item)}` : pickedRefId(v.item);
  return v.kind === "note" ? `${PREFIX}note:${v.noteId}` : `${PREFIX}page:${v.tabId}`;
}

/** Whether a message holds the view already: by its chip's identity, or, for a file, by where the chip says it is from. */
export const besideHeld = (id: string, attachments: readonly ContextAttachment[]): boolean =>
  attachments.some((a) => a.refId === id || (a.kind === "file" && !!a.from && `${PREFIX}${sourceKey(a.from)}` === id));

/** The note a chip holds, when it came from the split (`beside:note:<id>`). */
export function besideNoteId(refId: string | undefined): string | undefined {
  return refId?.startsWith(`${PREFIX}note:`) ? refId.slice(`${PREFIX}note:`.length) || undefined : undefined;
}

export interface BesideRow {
  view: BesideView;
  id: string;
  label: string;
  /** What kind of thing it is, in a word: "Task". */
  what: string;
  /** Already a chip on the message: the row is not offered again. */
  added: boolean;
}

/** The rows for the Add menu: each view once, named by its title, marked when its chip is already on the message. */
export function besideRows(views: readonly BesideView[], attachments: readonly ContextAttachment[]): BesideRow[] {
  const seen = new Set<string>();
  const rows: BesideRow[] = [];
  for (const view of views) {
    if (view.kind === "item" && !readable(view.item)) continue;
    const id = besideChipId(view);
    if (seen.has(id)) continue;
    seen.add(id);
    const label = tabText(view.title, 40) || (view.kind === "note" ? "Untitled note" : view.kind === "page" && view.host ? view.host : view.kind === "page" ? "This page" : "Untitled");
    const what = view.kind === "note" ? "Note" : view.kind === "page" ? "Page" : NAMED[view.item.kind as keyof typeof NAMED];
    rows.push({ view, id, label, what, added: besideHeld(id, attachments) });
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
