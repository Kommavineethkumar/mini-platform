import { mini } from "@mini/sdk";
import { watchStain as sdkWatchStain, type StainCommandSource } from "@mini/sdk/stain-marks";
export {
  MAX_STAINS,
  STAIN_COMMAND,
  STAIN_SHOW,
  cleanStains,
  showStain,
  stainLab,
  stainLine,
  stainParts,
  stainPressWords,
  stainWords,
  stainsIn,
  type StainMark,
  type StainPart,
} from "@mini/sdk/stain-marks";

/** Follow the shell's `labs.stain` command; returns a function that stops it. Safe to call before the handshake. */
export const watchStain = (m: StainCommandSource = mini): (() => void) => sdkWatchStain(m);
