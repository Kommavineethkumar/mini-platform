// What it can touch (Labs: `labs.touch`), a revoked microphone stops at once (design hub portal.html#touch, Installed mode:
// "Click a lit area to revoke it. It takes effect now"; flow LIB-04). The shell's microphone bridge checks the grant only when
// a recording starts, so revoking Microphone on the map while Voice was listening left the recording running until the
// person stopped talking. Now, when the person's own press revokes an app's microphone (the same moment the app is told,
// touchTold.ts), the shell lets go of the microphone it holds for that app: the audio is thrown away, never delivered, and the
// app gets `mic.error` with `MIC_TAKEN` so it can say why. A put-back starts nothing; the app has to be asked again.
// It only takes away what the person already took away, and only with the switch on.
import { labTouch } from "../state/labSignals";
import { MIC_CAPABILITY } from "../state/mic";
import { micBridge } from "./micRuntime";

/** The bridge part this needs: let go of an app's microphone, and say whether it held it. */
export interface MicHolder { releaseApp(appId: string, how: "revoked"): boolean }

/**
 * Stop `appId`'s recording when `lost` (capabilities the app really lost) includes the microphone. True when a recording, or a
 * microphone still opening, was stopped. Nothing happens with the switch off or for any other capability.
 */
export function stopMicOnLost(appId: string, lost: readonly string[], holder: MicHolder = micBridge): boolean {
  if (!labTouch.peek() || !lost.includes(MIC_CAPABILITY)) return false;
  return holder.releaseApp(appId, "revoked");
}
