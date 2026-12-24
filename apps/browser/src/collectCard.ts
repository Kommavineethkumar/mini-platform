// "Add to collection…": what a press on a page takes off it, for the sheet that asks where it goes (ui/CollectDialog.tsx) and for its
// card. The page is looked at once, when the person presses: its title and address are the tab's own, a script gives its picture and
// price (core/collectPage.ts), and a picture that cannot be read in the page is cut out of what the page shows.
//
// Only the person's own web pages: a private tab is refused in words, since its address would outlive it, and so is a tab an agent
// uses, which is not the person's page to take from. What was looked at counts only for the very page that was asked.
import { signal } from "@preact/signals";
import { addToCollection, cardWords, needCollections, shortName, undoAdd, whyNot, type NewCard, type Target } from "./collections";
import { cleanWords, WORDS_MAX, type CollectionCard } from "./core/collections";
import { pageLookScript, readPageLook } from "./core/collectPage";
import { imageFailure } from "./core/pageImage";
import { laterTitle, laterUrl } from "./core/readLater";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged } from "./integrations";
import { mini } from "./mini";
import { pageMoment, readPageImage } from "./pageImage";
import { capturePageRect, evalIn, pageContainerRect, pages } from "./pages";
import { say } from "./readLater";
import { smallPicture, type SmallPicture } from "./smallPicture";
import { tabs } from "./state";

export const PRIVATE_REFUSED = "Pages in private tabs are not kept in collections.";
export const AGENT_REFUSED = "This tab is being used by an agent. Open the page in your own tab to add it.";
const NO_PAGE = "Open a web page first.";
/** The longest side of what is read off a page, before the small copy is made of it. */
const READ_SIDE = 960;
/** A page that has not answered by then gets a card without a picture, rather than a person who waits. */
const LOOK_MS = 4000;
/** How long the sheet waits for the look: the page is pictured as it stands, before anything of the Browser's covers it. */
const SHEET_WAIT_MS = 450;

/** What is on its way to a collection. The picture may still be on its way too: the sheet shows it when it comes. */
export interface Collecting {
  /** The tab it is from: the sheet goes when another tab is in front. */
  tabId: string;
  card: NewCard;
  picture: Promise<SmallPicture | null>;
  price: Promise<CollectionCard["price"]>;
  /** Words selected on the page when the whole page was asked for: the sheet then offers either. */
  selected?: Promise<string>;
}
/** The sheet's subject, or null while it is closed. */
export const collecting = signal<Collecting | null>(null);

/** A page that can go on a collection: the person's own, on the web. */
export const canAddCard = (t: Pick<Tab, "url" | "private" | "agent"> | null | undefined): boolean => !!t && !t.private && !t.agent && isWebUrl(t.url);

/** The tab, when its page may be taken from; else the reason, said. */
function mine(tabId: string | null | undefined): Tab | null {
  const t = tabs.peek().tabs.find((x) => x.id === tabId);
  if (t && canAddCard(t) && laterUrl(t.url)) return t;
  say(t?.private ? PRIVATE_REFUSED : t?.agent ? AGENT_REFUSED : NO_PAGE);
  return null;
}
const baseOf = (t: Tab) => ({ url: laterUrl(t.url) ?? t.url, title: laterTitle(t.title, t.url), ...(t.profile ? { profile: t.profile } : {}) });
const within = <T,>(p: Promise<T>, ms: number, late: T): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<T>((r) => { timer = setTimeout(() => r(late), ms); })]).finally(() => clearTimeout(timer));
};
const sameAddress = (a: string, b: string) => { try { return new URL(a).href.replace(/#.*$/, "") === new URL(b).href.replace(/#.*$/, ""); } catch { return false; } };

interface Look { picture: SmallPicture | null; price: CollectionCard["price"]; words: string }
const NOTHING: Look = { picture: null, price: undefined, words: "" };

/** The page's own picture and price. A page that cannot be read, or that moved on meanwhile, gives neither. */
async function lookAt(t: Tab): Promise<Look> {
  const source = capturePageActionSource(t.id), page = pages.peek()[t.id];
  if (!source || !page?.wvId || page.failed) return NOTHING;
  const still = () => isCurrentPageActionSource(source);
  const seen = readPageLook(await evalIn(t.id, pageLookScript(READ_SIDE)).catch(() => null));
  if (!still() || (seen && !sameAddress(seen.url, t.url))) return NOTHING;
  const price = seen?.price, own = seen?.picture, words = cleanWords(seen?.words ?? "");
  const done = async (data: string | null): Promise<Look> => {
    const picture = data ? await smallPicture(data) : null;
    return still() ? { picture, price, words } : NOTHING;
  };
  if (own && "data" in own) return done(own.data);
  // A picture of another site's host, or the top of a page of words: cut from what the page shows. Zoomed, the page's pixels are not the screen's.
  const c = pageContainerRect(), zoom = t.zoom ?? 1;
  if (!c?.width || !c.height) return done(null);
  const part = zoom === 1 ? own?.rect ?? seen?.top : undefined;
  const rect = part ? { x: c.left + part.x, y: c.top + part.y, w: part.w, h: part.h } : { x: c.left, y: c.top, w: c.width, h: Math.min(c.height, c.width * 0.75) };
  const shot = await capturePageRect(t.id, rect, READ_SIDE).catch(() => null);
  return done(shot ? `data:${shot.mediaType};base64,${shot.data}` : null);
}

async function ask(what: Collecting): Promise<void> {
  // The page is hidden behind its still while a sheet is up, so the look goes first; the sheet does not wait long for it.
  await Promise.all([within(what.picture.then(() => {}), SHEET_WAIT_MS, undefined), needCollections()]);
  if (tabs.peek().activeId === what.tabId) collecting.value = what;
}

/** One press at a time: a double press is one sheet. */
let asking = false;
async function once(fn: () => Promise<void>): Promise<void> {
  if (asking || collecting.peek()) return;
  asking = true;
  try { await fn(); } finally { asking = false; }
}

/** The page of tab `id`. */
export const collectPage = (id: string | null | undefined): Promise<void> => once(async () => {
  const t = mine(id);
  if (!t) return;
  const look = within(lookAt(t).catch(() => NOTHING), LOOK_MS, NOTHING);
  await ask({ tabId: t.id, card: { kind: "page", ...baseOf(t) }, picture: look.then((l) => l.picture), price: look.then((l) => l.price), selected: look.then((l) => l.words) });
});

/** The words selected on tab `id`'s page. */
export const collectWords = (id: string, selected: string): Promise<void> => once(async () => {
  const t = mine(id), words = cleanWords(selected);
  if (!t) return;
  if (!words) { say("Select some words on the page first."); return; }
  if (selected.trim().length > WORDS_MAX) say(`Only the first ${WORDS_MAX.toLocaleString()} characters go on the card.`);
  await ask({ tabId: t.id, card: { kind: "words", ...baseOf(t), words }, picture: Promise.resolve(null), price: Promise.resolve(undefined) });
});

/** The picture the person right-clicked on tab `id`'s page. Without a picture there is no card, so this one waits for it. */
export const collectPicture = (id: string, src: string, at: { x: number; y: number }): Promise<void> => once(async () => {
  const t = mine(id), was = t && pageMoment(t.id), source = t && capturePageActionSource(t.id);
  if (!t || !was || !source) return;
  const got = await readPageImage(was, { srcUrl: src }, at, { maxSide: READ_SIDE, cap: 400_000, maxB64: 8 * 1024 * 1024 });
  if (!isCurrentPageActionSource(source)) { say(pageActionChanged); return; }
  if (!got.read.ok) { mini.ui.toastError(imageFailure(got.read.reason, "copy")); return; }
  const small = await smallPicture(`data:${got.read.picture.mediaType};base64,${got.read.picture.data}`);
  if (!small) { mini.ui.toastError(imageFailure("unreadable", "copy")); return; }
  await ask({ tabId: t.id, card: { kind: "picture", ...baseOf(t) }, picture: Promise.resolve(small), price: Promise.resolve(undefined) });
});

const UNDO = (page?: string) => (page ? `Take back “${page}”` : "Undo adding");
/** The sheet's Add: puts the card on the collection, closes the sheet and says so, with the way back. Throws what the sheet shows. */
export async function addCollecting(what: Collecting, to: Target, note: string, words?: string): Promise<void> {
  // Words chosen in place of the page make a card of words: the page's picture and price are not theirs.
  const picture = words ? null : await what.picture, price = words ? undefined : await what.price;
  const card: NewCard = words ? { ...what.card, kind: "words", words } : what.card;
  const done = await addToCollection({ ...card, ...(price ? { price } : {}), ...(note ? { note } : {}) }, to, picture);
  if (collecting.peek() === what) collecting.value = null;
  const name = shortName(done.collection.name, 40);
  say(done.noPicture ? `Added to “${name}” without its picture: your collections hold as many pictures as Mini keeps.` : `Added to “${name}”.`, {
    words: UNDO, page: cardWords(done.card),
    run: () => { void undoAdd(done).then(() => say(`Taken off “${name}”.`), (e) => mini.ui.toastError(whyNot(e, "Couldn’t undo that. Check the collection."))); },
  });
}
