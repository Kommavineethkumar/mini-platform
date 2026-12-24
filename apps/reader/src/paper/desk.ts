// "Put a PDF where it belongs" (Labs, `labsPaperTag`), what goes on outside the drawing: the add on the person's press, the
// stamp that is kept for it, and Undo in Mini's message. It outlives the PDF that is open, as an answer can come late.
import { mini } from "@mini/sdk";
import type { Context } from "@mini/types";
import type { PlaceKv } from "../filePlace";
import { line, rec } from "../neighbours/client";
import { PLACES, type PlaceId, readAdded } from "./places";
import { keepMark, type Mark, type Stamp } from "./store";

export const kvNow = (): PlaceKv | null => { try { return (mini as { kv?: PlaceKv }).kv ?? null; } catch { return null; } };

type Watcher = (workspace: string, doc: string, mark: Mark | null) => void;
const watchers = new Set<Watcher>();
/** Told when a PDF's mark changes here. */
export const watchMarks = (fn: Watcher): (() => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };

/** A PDF with neither a path nor a fingerprint is known only while it is open: its mark goes to the tag and not to storage. */
export const passing = (generation: number): string => `x:${generation}`;
/** Keep a mark and say so to the tag that shows. False when storage refused it. */
export async function mark(workspace: string, doc: string, to: Mark | null): Promise<boolean> {
  for (const w of watchers) w(workspace, doc, to);
  if (doc.startsWith("x:")) return true;
  const kv = kvNow();
  try { if (!kv) return false; await keepMark(kv, workspace, doc, to); return true; } catch { return false; }
}

/** Its own words, so that a press on another message's Undo is never taken for this one. */
export const UNDO = "Undo adding";
let undo: (() => void) | null = null, listening = false;
function offerUndo(text: string, run: () => void) {
  undo = run;
  if (!listening) {
    listening = true;
    mini.on("command", ({ name, args }: { name: string; args?: unknown }) => {
      const press = undo;
      if (name !== "toast.action" || rec(args).action !== UNDO || !press) return;
      undo = null;
      press();
    });
  }
  mini.ui.toast(text, UNDO);
}

const WAITING = "Waiting for your approval in Requests.";
export interface Order { place: PlaceId; input: Record<string, unknown>; doc: string; workspace: string; context: Context | undefined;
  /** The way back may be asked of the app too. */
  undoHere: boolean;
  /** Said while it waits. */
  onWait(text: string): void }
export type Outcome = { ok: true } | { ok: false; text: string };

/** Add it, stamp the PDF and offer Undo. Nothing is tried twice. */
export async function add(o: Order): Promise<Outcome> {
  const { name, add: action } = PLACES[o.place], where = o.context ? { context: o.context } : {};
  let answer: unknown;
  try { answer = await mini.call<unknown>(action, o.input, { ...where, onPending: () => o.onWait(WAITING) }); }
  catch (e) { return { ok: false, text: refusal(name, e) }; }
  const added = readAdded(o.place, o.input, answer);
  if (!added) return { ok: false, text: `${name} gave no clear answer. Look in ${name} before you add this again.` };
  const stamp: Stamp = { place: o.place, thing: added.thing, within: added.within, title: added.title, at: Date.now() };
  const kept = await mark(o.workspace, o.doc, stamp), back = o.undoHere ? added.undo : null;
  const text = added.already ? `This is in ${name} already.` : kept ? `Added to ${name}` : `Added to ${name}. Reader could not keep the stamp on this PDF.`;
  if (!back) { mini.ui.toast(text); return { ok: true }; }
  offerUndo(text, () => {
    mini.call<unknown>(back.action, back.input, { ...where, onPending: () => mini.ui.toast(WAITING) }).then(async () => {
      await mark(o.workspace, o.doc, null);
      mini.ui.toast(`Taken out of ${name} again`);
    }, () => mini.ui.toastError(`Could not take this out of ${name}. Open ${name} to remove it there.`));
  });
  return { ok: true };
}
function refusal(name: string, e: unknown): string {
  const { code, message } = rec(e), said = line(message ?? (e instanceof Error ? e.message : ""), 200);
  if (code === "timeout" || code === "network_error") return `${name} has not answered. Look in ${name} before you add this again.`;
  if (code === "capability_not_granted" || code === "capability_not_declared") return `Reader may not add to ${name}. Allow it in Settings › Apps, then try again.`;
  if (code === "request_denied" || code === "request_expired" || code === "forbidden") return `This was not allowed, so nothing was added to ${name}.`;
  return said ? `${name} did not add this. ${said}` : `${name} did not add this. Try again.`;
}
