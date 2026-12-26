// Handing a live card on and taking one in (Labs, `labs.sitecards`; core/siteCardFile.ts has the file). A card someone else made is
// never used before the person has seen what it is for: opening a file only fills `cardIncoming`, which ui/SiteCardFileDialog.tsx
// shows, and only its Add button keeps the card. The file never leaves this device unless the person sends it themselves.
import { signal } from "@preact/signals";
import { FILE_MAX, FILE_SAY, cardFile, cardFileName, cardFromFile } from "./core/siteCardFile";
import type { SiteCard } from "./core/siteCards";
import { saveBlob } from "./saveText";
import { cardShown, loadSiteCards, saveSiteCard, siteCardsOn } from "./siteCards";
import { uid } from "./state";

/** The card a file held, while the person looks at it. */
export const cardIncoming = signal<SiteCard | null>(null);

/** Save a card as a file. False when this window refuses downloads. */
export const saveCardFile = (c: SiteCard): boolean => saveBlob(cardFileName(c.name), cardFile(c), "application/json");

/** Read a file the person chose. Null when its card is now shown; else why not, in plain words. */
export async function openCardFile(f: Pick<File, "size" | "text">): Promise<string | null> {
  if (!siteCardsOn.peek()) return "Live cards for websites is off.";
  if (f.size > FILE_MAX) return FILE_SAY.too_big;
  const text = await f.text().catch(() => null);
  if (text === null) return "That file couldn't be read.";
  const got = cardFromFile(text, uid("card"), Date.now());
  if (typeof got === "string") return FILE_SAY[got];
  await loadSiteCards();
  cardIncoming.value = got;
  cardShown.value = true;
  return null;
}
export const dropIncoming = (): void => { cardIncoming.value = null; };
/** Keep the card the person looked at. */
export async function addIncoming(): Promise<boolean> {
  const c = cardIncoming.peek();
  if (!c || !siteCardsOn.peek() || !(await saveSiteCard({ ...c, at: Date.now() }))) return false;
  if (cardIncoming.peek() === c) dropIncoming();
  return true;
}
