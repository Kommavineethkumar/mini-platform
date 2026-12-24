// The buttons on the Reader's messages in Mini ("Undo", "Open", "Put back"). Mini keeps a few messages on screen at once, and a
// press comes back as `toast.action` with the words on the button and nothing else. So every such message goes through here:
// each button that can still be pressed has a label of its own, and a press runs that message's step, once, and no other's.
import { mini } from "@mini/sdk";

/** Added to a label that another message still wears. It takes no room and is not read out, and `trim` takes it off, so Mini
 *  still knows an Undo for one. */
const UNSEEN = "\ufeff";
/** More than Mini ever shows at once (four). A message pushed off by newer ones has no button to press any more. */
const KEPT = 6;

interface Offer { label: string; run(): void }
let offers: Offer[] = [];

/** Say `text` in one of Mini's messages, with a button that runs `run`. Returns a way to withdraw the button's step. */
export function offerAction(text: string, word: string, run: () => void): () => void {
  offers = offers.slice(-(KEPT - 1));
  let label = word;
  while (offers.some((o) => o.label === label)) label += UNSEEN;
  const mine: Offer = { label, run };
  offers.push(mine);
  mini.ui.toast(text, label);
  return () => { offers = offers.filter((o) => o !== mine); };
}

/** A button was pressed: whose it was is found by its label. False when it is nobody's, or was pressed before. */
export function toastPressed(action: unknown): boolean {
  const mine = offers.find((o) => o.label === action);
  if (!mine) return false;
  offers = offers.filter((o) => o !== mine);
  mine.run();
  return true;
}

/** The Reader is going away, and what its messages would change with it. */
export const forgetToastActions = (): void => { offers = []; };
