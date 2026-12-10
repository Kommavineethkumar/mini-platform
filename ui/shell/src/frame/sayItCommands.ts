// Say it, see it (labs.sayit; state/sayItStore.ts) in the command list: "Say a command" opens the command bar's spoken mode. Spread
// into frame/commands.ts. Listed only while the lab is on and Voice can answer; run by name while it is off (a stale menu or shortcut),
// it does nothing. "Undo what I said" takes back what the last spoken plan did, for 10 minutes (state/sayItUndo.ts); listed only
// while there is something it can take back.
import { labSayIt } from "../state/labs";
import { paletteOpen } from "../state/store";
import { openSayIt, sayUndo, sayUndoBusy, sayUndoReady, undoSayIt } from "../state/sayItStore";
import { sayUndoWords } from "../state/sayItUndo";
import { voiceAvailable } from "./voice/start";

export const SAYIT_OPEN = "sayit.open";
export const SAYIT_UNDO = "sayit.undo";

export const SAYIT_COMMANDS: Record<string, () => void> = {
  [SAYIT_OPEN]: () => {
    if (!labSayIt.peek()) return;
    paletteOpen.value = false;
    openSayIt();
  },
  [SAYIT_UNDO]: () => {
    if (!sayUndoReady()) return;
    paletteOpen.value = false;
    void undoSayIt();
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
  {
    name: SAYIT_UNDO,
    title: "Undo what I said",
    // What it takes back, while there is something; the row is listed only then.
    get sub() {
      const o = sayUndo.value;
      return o?.ok ? `${sayUndoWords(o)}. What Say it did, for 10 minutes.` : "Take back what Say it just did, for 10 minutes";
    },
    keywords: ["say it", "undo", "undo that", "take back", "what i said", "voice", "spoken", "labs"],
    icon: "history",
    available: () => labSayIt.value && !sayUndoBusy.value && !!sayUndo.value?.ok,
  },
];
