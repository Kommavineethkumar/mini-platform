// Stain (Labs, off by default; round seventy-eight, marks shown inside the open note).
//
// Round thirty-two keeps, on this device and per workspace, each marked value the Agent wrote into one of Mini's apps
// (./stain-carry.ts). Notes is a separate app: it cannot read the Agent's storage, and it may not call another app's actions
// (it has no `actions.invoke`). So Mini's own window asks for them, as the person, with `agent.stain.notes.v1`, and tells
// Notes frames what it got with a `labs.stain` command (ui/shell/src/frame/stainNotes.ts), as it tells them whether Kin is on.
//
// The read is narrow: only the values kept as gone into Notes, only for the workspace the call runs in, only the value and
// its site (never the app, the time or another workspace's), and nothing while the lab is off. It refuses every caller but
// the person (an agent run, another app, a guest). It reads only: nothing is written, nothing leaves Mini.
import { STAIN_CARRY_KEY, cleanCarried, type CarriedStain } from "./stain-carry";
import type { KvStore } from "./types";

/** The action Mini's window reads the values with. */
export const STAIN_NOTES_ACTION = "agent.stain.notes.v1";
/** The `via` of a value the Agent wrote into Notes (`appLabel("notes.create.v1")`). */
export const NOTES_VIA = "Notes";

export interface NoteStain {
  /** The value as the Agent wrote it. */
  value: string;
  /** The site of the page it came from. */
  origin: string;
}

/** The values kept as gone into Notes in `workspace`, newest first, once each per value and site. Pure. */
export function notesCarried(list: readonly CarriedStain[], workspace: string): NoteStain[] {
  const out = new Map<string, NoteStain>();
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (!e || e.via !== NOTES_VIA || e.workspace !== workspace) continue;
    const key = `${e.value.includes("@") ? e.value.toLowerCase() : e.value}\n${e.origin}`;
    if (!out.has(key)) out.set(key, { value: e.value, origin: e.origin });
  }
  return [...out.values()];
}

/** Read the kept values for Notes in `workspace`. A failed read answers none: a mark that is missing only shows less. */
export async function readNotesCarried(kv: KvStore, workspace: string, now: number): Promise<NoteStain[]> {
  let raw: unknown;
  try {
    raw = await kv.get(STAIN_CARRY_KEY);
  } catch {
    return [];
  }
  return notesCarried(cleanCarried(raw, now), workspace);
}
