// What it can touch (Labs, core setting `labs.touch`): the shell tells an app's open views when the person's own press on the
// map takes an area away or puts it back (`command access.changed`, fired by the SDK as `mini.on("access")`). Voice reacted
// first (round seventy-three): its talk session stops listening and throws away what it heard. Files, the Editor and the
// Terminal followed (rounds seventy-five, eighty-eight and ninety-one). Voice's debrief, the one place where a person presses
// Record and watches a timer run, only failed with the talk session's words ("Allow it again in the Library to talk"), had no
// way to the Library, and never heard the microphone come back.
//
// The one grant this is about is `device.microphone` (manifest: "Hear you while a voice session is listening"). Voice asks
// for no camera. When it is taken back the shell has already stopped the recording it held for Voice and thrown its audio
// away (ui/shell state/mic.ts), so the audio can't be kept; what the person typed and any draft they made stay.
//
// The access word may never come back: a microphone allowed again some other way than the map's put-back is not announced.
// So nothing here locks Record. A press while the microphone is taken simply tries, and the shell decides.
//
// This module is what Voice makes of the word, pure so it is tested without a host. It only follows what the person did on
// the map: it never asks for access, never grants it and never changes a grant. The one thing it offers is a way to Voice's
// page in the Library, where the person can allow it again with their own press.

/** The microphone (manifest: "Hear you while a voice session is listening"). The map's Microphone tile stands for it. */
export const MIC_CAP = "device.microphone";

/** The capabilities Voice says something about here. Any other id in a change is not Voice's to explain and is left out. */
const KNOWN: readonly string[] = [MIC_CAP];

export interface AccessWord { lost: readonly string[]; back: readonly string[] }

/** What Voice can no longer reach after `change`, given what it could not reach before. */
export function nextTaken(prev: readonly string[], change: AccessWord): string[] {
  const now = new Set(prev.filter((c) => KNOWN.includes(c)));
  for (const c of change.lost) if (KNOWN.includes(c)) now.add(c);
  for (const c of change.back) now.delete(c);
  return KNOWN.filter((c) => now.has(c));
}

/** True when `change` gives back `cap` that `prev` had lost. */
export const cameBack = (prev: readonly string[], change: AccessWord, cap = MIC_CAP): boolean =>
  prev.includes(cap) && change.back.includes(cap) && !change.lost.includes(cap);

/** True when `cap` is taken in `next` and was not in `prev`. */
export const wentAway = (prev: readonly string[], next: readonly string[], cap = MIC_CAP): boolean =>
  !prev.includes(cap) && next.includes(cap);

/** What a debrief holds that stays when the microphone goes: text typed or pasted, or a draft. */
export type Kept = "typed" | "draft" | null;

export interface MicTaken {
  /** A recording was running (or the microphone opening) when it was taken: it stopped and its audio is gone. */
  stopped: boolean;
  /** The person pressed Record while it was still taken and the shell said no. */
  held?: boolean;
}

export interface TakenBanner {
  title: string;
  /** Plain sentences: what stopped, what stays, what still works and where to allow it again. */
  body: string;
  /** Why the last press of Record did nothing, when one was made while the microphone is taken. */
  held?: string;
}

/** The one banner the debrief shows once the person took the microphone away. Undefined while Voice still has it. */
export function micTakenBanner(taken: MicTaken | null, kept: Kept = null): TakenBanner | undefined {
  if (!taken) return undefined;
  const parts = [
    taken.stopped ? "The recording stopped, and its audio was not kept." : "",
    kept === "draft" ? "Your draft stays here." : kept === "typed" ? "What you typed stays here." : "",
    "You can still type or paste what you want to hand off, and record again once you allow the microphone on Voice's page in the Library.",
  ];
  return {
    title: "Mini can no longer use the microphone",
    body: parts.filter(Boolean).join(" "),
    ...(taken.held ? { held: HELD_LINE } : {}),
  };
}

/** Why Record did nothing while the microphone is still taken. */
export const HELD_LINE = "Nothing was recorded, because the microphone is still not allowed.";

/** The debrief's own words when it stopped a recording for a revoke (its error, for anyone reading the session alone). */
export const DEBRIEF_TAKEN = "You took the microphone away, so the recording stopped and its audio was not kept. Allow the microphone again on Voice's page in the Library to record.";

/** Where "Open in Library" goes: Voice's own page in the Library, at what it can reach. It only opens the page. */
export function libraryTarget(now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the page opens it again.
  return { app: "core", view: "library", params: { appId: "dev.mini.voice", section: "granted", n: now } };
}
