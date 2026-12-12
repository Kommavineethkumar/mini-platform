// "The bar knows the pane", filled in from the pane (CONTRACT § 5, "Filled in from the pane"): with the command bar open over
// Notes, "Update a note" and the History actions asked for a note id the person cannot see. Notes now answers the bar's ask
// with the note open in this pane, named by its title. The id only goes into the bar's form, where the person sees it and
// can change it; nothing is read, written or stored for it.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";

/** An ask as the SDK hands it over (`mini.bar.onFill`). */
export interface FillAsk { action: string; fields: readonly string[] }
/** The note open in the pane when the bar asks, if any. */
export interface FillNote { id: string; title: string }
export type FillAnswer = Record<string, { value: string; label?: string }>;

/** The actions that act on one note by `id`. A delete is left out: the bar never asks for one that deletes. */
const NOTE_ACTIONS = new Set(["notes.update.v1", "notes.revisions.list.v1", "notes.revisions.restore.v1"]);
const NAME_MAX = 40;
const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The note id for `ask`, from the note open here, or null: an action Notes does not fill, no id asked, or no note open. */
export function notesFill(ask: FillAsk, open: FillNote | null | undefined): FillAnswer | null {
  if (!NOTE_ACTIONS.has(ask.action) || !ask.fields.includes("id") || !open?.id) return null;
  return { id: { value: open.id, label: `“${short(open.title.trim() || "Untitled", NAME_MAX)}”, the note open in this pane` } };
}

/** The part of `mini.bar` this uses; absent with an older SDK, and then nothing is filled. */
export interface FillBarLike { onFill?: (h: (req: FillAsk) => FillAnswer | null) => () => void }

/** Answer the bar's fills with the note open when it asks. */
export function useBarFill(open: FillNote | null | undefined, bar: FillBarLike | undefined = (mini as { bar?: FillBarLike }).bar): void {
  const held = useRef(open);
  held.current = open;
  useEffect(() => {
    if (!bar?.onFill) return;
    return bar.onFill((req) => notesFill(req, held.current));
  }, [bar]);
}
