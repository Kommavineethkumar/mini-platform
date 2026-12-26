// Mini's own words and a text read aloud share one voice (the system's speech queue is one for the whole window). When Mini is about
// to speak while a text is being read in Voice's own view, the reading is asked to stop and the words wait until it has.
import type { DoneReason, Tts } from "../platform/tts";

/** `free` resolves when the reading has fallen silent; null when nothing is being read, and then nothing waits. */
export function waitsForReading(tts: Tts | null, free: () => Promise<void> | null): Tts | null {
  if (!tts) return null;
  let turn = 0;
  let waiting: ((r: DoneReason) => void) | null = null;
  const cancel = () => {
    turn++;
    const w = waiting;
    waiting = null;
    tts.cancel();
    w?.("cancel");
  };
  return {
    ...tts,
    speak(text, o, done) {
      if (waiting) cancel();
      const wait = free();
      const mine = ++turn;
      if (!wait) { tts.speak(text, o, done); return; }
      waiting = done;
      void wait.then(() => { if (mine !== turn) return; waiting = null; tts.speak(text, o, done); });
    },
    cancel,
  };
}
