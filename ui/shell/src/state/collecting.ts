// "Add to “Laptops for the team”" on the card beside selected words (frame/Lasso.tsx): the note the person collects passages in, by its
// name, one press from any app they read in. Notes says which note that is (`notes.collecting.v1`: an id and a title, nothing else)
// each time words are selected, and the press hands the passage over as the app it was selected in, with the place it is from. The
// press names the note the row named, so a passage never lands in another one.
import { signal } from "@preact/signals";
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import { api, explain } from "../api/client";
import { sendIntent } from "../frame/IntentChooser";
import { COLLECT } from "./collected";
import { closeLasso, lassoSelection, passageData, realDeps, type LassoDeps, type LassoSelection } from "./lasso";
import { appById, toast } from "./store";

export const NOTES_APP = "dev.mini.notes";
export interface CollectingNote { id: string; title: string }
export const collectingNote = signal<CollectingNote | null>(null);

let asked = 0;
/** Ask Notes which note it is. An older Notes, or none, is no note. */
export async function askCollecting(invoke: (r: InvokeRequest) => Promise<InvokeResponse> = (r) => api.invoke(r)): Promise<void> {
  const mine = ++asked;
  const notes = appById.peek().get(NOTES_APP);
  let next: CollectingNote | null = null;
  if (notes?.enabled && notes.manifest.actions?.some((a) => a.id === "notes.collecting.v1")) {
    const r = await invoke({ action: "notes.collecting.v1", input: {} }).catch(() => null);
    const n = r?.status === "ok" ? (r.output as { note?: { id?: unknown; title?: unknown } } | null)?.note : undefined;
    if (typeof n?.id === "string" && typeof n.title === "string") next = { id: n.id, title: n.title };
  }
  const was = collectingNote.peek();
  if (mine === asked && (was?.id !== next?.id || was?.title !== next?.title)) collectingNote.value = next;
}

/** Whether the row belongs on the card for this selection: words, and not Notes' own. */
export const collects = (s: LassoSelection): boolean => s.kind === "text" && !!s.text.trim() && s.app !== NOTES_APP;

export interface CollectDeps extends Pick<LassoDeps, "words"> { send(sel: LassoSelection, data: Record<string, unknown>): Promise<unknown>; toast(text: string): void }
const real: CollectDeps = {
  words: realDeps.words,
  // The person pressed the row, which counts as a press for the app the words are in: it is their choice of that one note.
  send: (s, data) => sendIntent(s.app, COLLECT, data, false, undefined, s.item, s.place, undefined, false, true),
  toast: (text) => { toast(text, { icon: "warn" }); },
};

/** The person pressed the row: the card goes, and the notice says where the passage is, with Undo and Open. */
export async function runCollect(note: CollectingNote, d: CollectDeps = real): Promise<void> {
  const sel = lassoSelection.peek();
  if (!sel || !collects(sel)) return;
  try {
    // Asked before the card goes: closing it may let the app drop its selection.
    const words = sel.item ? await d.words(sel.item, sel.app).catch(() => null) : null;
    closeLasso();
    const title = sel.title?.trim() || words?.title;
    const data = passageData(sel, words) ?? { text: words?.plain ?? sel.text, ...(title ? { title, sourceTitle: title } : {}), ...(sel.url ? { url: sel.url } : {}), ...(sel.appName ? { app: sel.appName } : {}) };
    await d.send(sel, { ...data, note: note.id });
  } catch (e) { closeLasso(); d.toast(explain(e)); }
}
