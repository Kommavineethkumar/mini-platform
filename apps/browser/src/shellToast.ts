// Something said on the shell's own toast, with a button that takes it back. The Browser's quiet toasts (live.ts) are drawn in its own
// corner, and in the desktop window a native page covers that corner: words with an Undo that nobody sees are no Undo. The shell's
// toasts show over the page.
import { mini } from "./mini";

/** `words` names the button, on its own or with the page's name; `page` is that name. */
export interface OfferButton { words: (page?: string) => string; page: string; run(): void }
/** The button that brings a closed tab back. */
export const reopenWords: OfferButton["words"] = (page) => (page ? `Reopen “${page}”` : "Reopen tab");
interface Offer { label: string; at: number; run(): void }
let offers: Offer[] = [];
/** Longer than a toast stays up by itself (seven seconds), with room for one the pointer rests on. */
const OFFER_MS = 60_000;
/** Room for the words beside the toast's own. */
const PAGE_WORDS_MAX = 9;
const short = (name: string) => (name.length > PAGE_WORDS_MAX ? `${name.slice(0, PAGE_WORDS_MAX - 1).trimEnd()}…` : name);

/**
 * Say `text` on the shell's toast. A toast's button sends back only its words, to every listener there is: while another toast with
 * the same button may still be up, the new one names its page (`Reopen “Tide tables”`), so a press always means the toast pressed.
 */
export function shellSay(text: string, button?: OfferButton): void {
  if (!button) { mini.ui.toast(text); return; }
  const at = Date.now();
  offers = offers.filter((o) => at - o.at < OFFER_MS);
  const taken = (l: string) => offers.some((o) => o.label === l);
  let label = button.words();
  // Two pages can begin alike, so a name already up gets a number.
  for (let n = 1; taken(label); n++) label = button.words(short(button.page)) + (n > 1 ? ` (${n})` : "");
  offers = [...offers, { label, at, run: button.run }];
  mini.ui.toast(text, label);
}

function pressed(label: unknown) {
  const offer = offers.find((o) => o.label === label);
  if (!offer) return;
  offers = offers.filter((o) => o !== offer);
  offer.run();
}

/** Listen for the presses (`command toast.action`). Returns the function that stops, and forgets what was offered. */
export function listenForOffers(): () => void {
  const stop = mini.on?.("command", (c: { name: string; args?: unknown }) => {
    if (c?.name === "toast.action") pressed((c.args as { action?: unknown } | undefined)?.action);
  });
  return () => { stop?.(); offers = []; };
}
