// Voice and the Island load after the first screen. At start three apps used to load at once, and the page the person looks at
// waited for the other two.
import { signal } from "@preact/signals";
import { afterFirstScreen } from "../../state/firstScreen";

/** True once the frames of Voice and the Island may load. It never goes back. */
export const voiceFramesDue = signal(false);

/** Load them now: the first screen is up, or the person asked for Voice before it was. */
export function bringVoiceFrames(): void { voiceFramesDue.value = true; }

export function bringVoiceFramesAfterFirstScreen(): void { afterFirstScreen(bringVoiceFrames); }

/** Test hook. */
export function resetVoiceFramesForTest(): void { voiceFramesDue.value = false; }
