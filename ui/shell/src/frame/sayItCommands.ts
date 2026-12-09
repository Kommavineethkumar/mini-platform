// Say it, see it (labs.sayit; state/sayItStore.ts) in the command list: "Say a command" opens the command bar's spoken mode. Spread
// into frame/commands.ts. Listed only while the lab is on and Voice can answer; run by name while it is off (a stale menu or shortcut),
// it does nothing.
import { labSayIt } from "../state/labs";
import { paletteOpen } from "../state/store";
import { openSayIt } from "../state/sayItStore";
import { voiceAvailable } from "./voice/start";

export const SAYIT_OPEN = "sayit.open";

export const SAYIT_COMMANDS: Record<string, () => void> = {
  [SAYIT_OPEN]: () => {
    if (!labSayIt.peek()) return;
    paletteOpen.value = false;
    openSayIt();
  },
};

export const SAYIT_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  {
    name: SAYIT_OPEN,
    title: "Say a command",
    sub: "Speak it; see what Mini understood and change it before anything runs",
    keywords: ["say it", "see it", "voice", "speak", "talk", "command", "dictate", "microphone", "labs"],
    icon: "mic",
    available: () => labSayIt.value && voiceAvailable(),
  },
];
