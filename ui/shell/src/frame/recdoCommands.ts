// Recipes by doing (labs.recdo; state/recdoStore.ts) in the command list: Record a recipe, Stop recording, Cancel recording, and
// Review the recorded recipe once its review was closed. Spread into frame/commands.ts. Listed only while the lab is on (and the
// Recipes app is there to save to); run by name while it is off (a stale menu or shortcut), Record does nothing.
import { labRecdo } from "../state/labs";
import { cancelRecording, recdoAvailable, recdoDraft, recdoRecording, recdoShown, startRecording, stopRecording } from "../state/recdoStore";
import { paletteOpen } from "../state/store";

export const RECDO_START = "recdo.start";
export const RECDO_STOP = "recdo.stop";
export const RECDO_CANCEL = "recdo.cancel";
export const RECDO_REVIEW = "recdo.review";

export const RECDO_COMMANDS: Record<string, () => void> = {
  [RECDO_START]: () => { paletteOpen.value = false; startRecording(); },
  // Stop and Cancel always work while a recording is on, whatever the switch says, so a recording can always be ended.
  [RECDO_STOP]: () => { paletteOpen.value = false; stopRecording(); },
  [RECDO_CANCEL]: () => { paletteOpen.value = false; cancelRecording(); },
  [RECDO_REVIEW]: () => { if (labRecdo.peek() && recdoDraft.peek()) { paletteOpen.value = false; recdoShown.value = true; } },
};

export const RECDO_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  {
    name: RECDO_START, title: "Record a recipe",
    sub: "Do a task once as usual, press Stop, and correct what Mini understood before saving it to Recipes",
    keywords: ["record", "recipe", "recipes by doing", "teach", "macro", "automate", "repeat", "do it once", "labs"],
    icon: "wand", available: () => recdoAvailable() && !recdoRecording.value,
  },
  { name: RECDO_STOP, title: "Stop recording the recipe", sub: "See what Mini understood as cards; nothing runs", keywords: ["stop", "recording", "recipe", "finish", "done"], icon: "stop", available: () => !!recdoRecording.value },
  { name: RECDO_CANCEL, title: "Cancel recording", sub: "Throw the recording away; nothing is kept", keywords: ["cancel", "recording", "recipe", "discard", "throw away"], icon: "x", available: () => !!recdoRecording.value },
  { name: RECDO_REVIEW, title: "Review the recorded recipe", sub: "The cards from your last recording, to correct and save", keywords: ["review", "recorded", "recipe", "draft", "cards", "save"], icon: "wand", available: () => labRecdo.value && !!recdoDraft.value && !recdoShown.value },
];
