// Presses on the reminder's card (remind.ts). Mini may open Check-ins only to hand one over, and does so as soon as the page
// answers, before anything is drawn: so main.tsx listens from the start, and a press waits here until the page takes it.
import { mini } from "@mini/sdk";
import { CARD_ID, readButton } from "./remind";

export type Press = { answer: "write" | "later" | "dismissed"; from: ReturnType<typeof readButton> };
let take: ((p: Press) => void) | null = null, listening = false;
const waiting: Press[] = [];
const got = (p: Press): void => { if (take) take(p); else waiting.push(p); };

export function listenForCard(): void {
  if (listening || !mini.activities) return;
  listening = true;
  // Nothing is returned: Mini waits for what a listener returns, and an answer can take longer than it waits.
  mini.activities.onAction(({ id, action }) => {
    const from = id === CARD_ID ? readButton(action) : null;
    if (from) got({ answer: from.answer, from });
  });
  mini.activities.onDismiss(({ id }) => { if (id === CARD_ID) got({ answer: "dismissed", from: null }); });
}

/** Presses go to `fn` from now on, the ones that waited first. Returns the way to stop. */
export function takePresses(fn: (p: Press) => void): () => void {
  listenForCard();
  take = fn;
  for (const p of waiting.splice(0)) fn(p);
  return () => { if (take === fn) take = null; };
}
