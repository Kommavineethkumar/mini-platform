// Making a live card (Labs, `labs.sitecards`; siteCards.ts). The person clicks parts of the page with the Browser's own picker
// (elementPop.ts), names them, and sees the card filled from the open page before anything is kept. The draft lives in memory
// only and goes when its tab closes or moves to another address, on Cancel, and when the switch goes off.
//
// Loaded on first use (ui/Main.tsx), so none of this is in the first paint.
import { effect, signal } from "@preact/signals";
import {
  MAX_LABEL, MAX_NAME, MAX_PARTS, SITE_CARD_SCHEMA, cardHost, cardOf, exactPath, guessKind, line, ownCardFor, similarPath, MARK_ATTRS,
  type CardMatch, type CardPart, type PartMark, type SiteCard,
} from "./core/siteCards";
import { offerName } from "./core/cardOffer";
import { findWordsScript, pickedPartScript } from "./core/siteCardScript";
import { pickElement } from "./elementPop";
import { validSelector } from "./elementView";
import { evalIn } from "./pages";
import { loadSiteCards, mayHaveCard, removeSiteCard, saveSiteCard, siteCards, siteCardsOn } from "./siteCards";
import { tabs, uid } from "./state";

/** How the parts are shown: as the page draws them, or only their words and numbers. */
export type Look = "page" | "facts";
/** Which pages the card is for. */
export type Where = "page" | "similar" | "site";
export interface CardDraft {
  tabId: string; url: string; host: string;
  /** The kept card being changed; a new one has none. */
  id?: string;
  name: string; parts: CardPart[]; where: Where; look: Look;
  /** The pages a kept card is for, until the person picks another choice. */
  match?: CardMatch;
  /** Set on a card the agent suggested (agentCardAction.ts), or Mini by itself (cardOffer.ts): the dialog says so. Nothing is kept until the person saves it. */
  suggested?: "agent" | "mini";
  /** Set on a card made of parts picked on the page (cardParts.ts): who chose what is on it ("fallback": the agent was asked and didn't say), and how many parts found no room. */
  picked?: { by: "person" | "agent" | "fallback"; left: number };
  /** What the person said they want on it before the dialog opened (core/cardWish.ts), for its box. */
  want?: string;
  /** Whether the person changed anything. */
  changed: boolean;
}
export const cardDraft = signal<CardDraft | null>(null);
/** True while the person is choosing on the page: the dialog steps aside, because it would cover the page. */
export const cardPicking = signal(false);

export const CARD_TIP = "Click a price, a status or a list to show on the card · or use the arrow keys and Enter · Esc to cancel";

const tabOf = (id: string) => tabs.peek().tabs.find((t) => t.id === id);
const editable = (id: string) => { const t = tabOf(id); return siteCardsOn.peek() && mayHaveCard(t) ? t : undefined; };

/** Which of the choices a kept card's pages are, for this address. */
function whereOf(m: CardMatch, url: string): Where {
  if (m.path === undefined) return "site";
  return m.path === similarPath(url) ? "similar" : "page";
}
/** The choices an address offers, each with the pages it means. */
export function whereChoices(url: string): { value: Where; path?: string }[] {
  const exact = exactPath(url), similar = similarPath(url);
  return [...(similar ? [{ value: "similar" as const, path: similar }] : []), ...(exact ? [{ value: "page" as const, path: exact }] : []), { value: "site" as const }];
}

/** Open the dialog for the tab's page: its own card when it has one, else a new one. False when this page can't have a card. */
export async function openCardDraft(tabId: string, want?: string): Promise<boolean> {
  const tab = editable(tabId), host = tab && cardHost(tab.url);
  if (!tab || !host) return false;
  await loadSiteCards();
  if (editable(tabId)?.url !== tab.url) return false;
  const own = ownCardFor(siteCards.peek().cards, tab.url);
  cardDraft.value = own
    ? { tabId, url: tab.url, host, id: own.id, name: own.name, parts: own.parts, where: whereOf(own.match, tab.url), match: own.match, look: own.look ?? "facts", changed: false }
    : { tabId, url: tab.url, host, name: line(host.split(".").length > 2 ? host.split(".").slice(-2).join(".") : host, MAX_NAME), parts: [], where: whereChoices(tab.url)[0]?.value ?? "site", look: "page", ...(want ? { want } : {}), changed: false };
  return true;
}
/** Open the dialog with a card Mini suggested, to change it before it is kept. */
export async function openOfferDraft(tabId: string, card: SiteCard): Promise<boolean> {
  if (cardDraft.peek()?.changed || !(await openCardDraft(tabId)) || cardDraft.peek()?.id) return false;
  patch({ name: card.name, parts: card.parts, look: card.look ?? "facts", suggested: "mini", where: whereOf(card.match, tabOf(tabId)?.url ?? "") });
  return true;
}
export interface PickedCard { parts: { path: string; label?: string }[]; by: "person" | "agent" | "fallback"; want?: string; name?: string; look?: Look }
/** Open the dialog with a card made of parts picked on the page; they join the page's own card when it has one. Nothing is kept until the person saves it. */
export async function openPickedDraft(tabId: string, url: string, c: PickedCard, deps: Partial<EditDeps> = {}): Promise<boolean> {
  const d = { ...defaults, ...deps }, title = tabOf(tabId)?.title;
  const free = () => !cardPicking.peek() && !cardDraft.peek()?.changed && editable(tabId)?.url === url;
  if (!free()) return false;
  const look = c.look ?? "page";
  const got = (await Promise.all(c.parts.slice(0, MAX_PARTS).map((p) => partAt(tabId, p.path, d, p.label || undefined, look)))).filter((p): p is CardPart => typeof p !== "string");
  if (!got.length || !free() || !(await openCardDraft(tabId))) return false;
  const now = cardDraft.peek();
  if (!now || now.url !== url) return false;
  const fresh = got.filter((p) => !now.parts.some((q) => q.find.path === p.find.path)), parts = [...now.parts, ...fresh].slice(0, MAX_PARTS);
  const left = now.parts.length + fresh.length - parts.length;
  // A card the person has keeps its name, its pages and its look.
  patch({ parts, picked: { by: c.by, left }, ...(now.id ? {} : { look, name: line(c.name, MAX_NAME) || offerName(title ?? "", now.host) }), ...(c.want ? { want: c.want } : {}) });
  return true;
}
export const closeCardDraft = (): void => { cardDraft.value = null; };

const patch = (p: Partial<CardDraft>): void => { const d = cardDraft.peek(); if (d) cardDraft.value = { ...d, ...p, changed: true }; };
const upTo = (s: string, n: number): string => [...s].slice(0, n).join("");
export const nameCard = (name: string): void => patch({ name: upTo(name, MAX_NAME) });
export const placeCard = (where: Where): void => patch({ where, match: undefined });
export const lookCard = (look: Look): void => patch({ look });
export const labelPart = (id: string, label: string): void => patch({ parts: (cardDraft.peek()?.parts ?? []).map((p) => (p.id === id ? { ...p, label: upTo(label, MAX_LABEL) } : p)) });
export const dropPart = (id: string): void => patch({ parts: (cardDraft.peek()?.parts ?? []).filter((p) => p.id !== id) });

export type AddOutcome = "added" | "cancelled" | "unavailable" | "full" | "typed" | "empty" | "same";
export interface EditDeps { pick: typeof pickElement; evalIn: (tabId: string, script: string) => Promise<unknown>; newId: () => string }
const defaults: EditDeps = { pick: pickElement, evalIn: (t, s) => evalIn<unknown>(t, s), newId: () => uid("part") };

function markOf(v: unknown): PartMark | undefined {
  const m = v as Partial<PartMark> | null;
  if (!m || typeof m !== "object" || typeof m.tag !== "string" || !/^[a-z][a-z0-9-]{0,40}$/.test(m.tag) || typeof m.value !== "string" || !m.value || m.value.length > 100) return undefined;
  const attr = MARK_ATTRS.find((a) => a === m.attr);
  return attr && { tag: m.tag, attr, value: m.value };
}

type PartAt = CardPart | "unavailable" | "typed" | "empty";
/** What is at a place on the page, as a part of a card. */
async function partAt(tabId: string, selector: string, d: EditDeps, name?: string, look = cardDraft.peek()?.look): Promise<PartAt> {
  const raw = (await d.evalIn(tabId, pickedPartScript(selector)).catch(() => null)) as { typed?: unknown; text?: unknown; rows?: unknown; label?: unknown; mark?: unknown; pictured?: unknown } | null;
  if (!raw || typeof raw !== "object") return "unavailable";
  if (raw.typed === true) return "typed";
  const text = line(raw.text, 400), pictured = raw.pictured === true, rows = Array.isArray(raw.rows) ? raw.rows.filter((r) => typeof r === "string" && r).length : 0;
  // A picture has no words: it is fine on a card with the page's own look.
  if (!text && !rows && !(pictured && look === "page")) return "empty";
  const mark = markOf(raw.mark);
  return { id: d.newId(), label: line(name ?? raw.label, MAX_LABEL), as: guessKind(text, rows), find: { path: selector, ...(mark ? { mark } : {}) } };
}

/** The parts at these places, for a card Mini suggests by itself (cardOffer.ts); a place that has nothing to say is left out. */
export async function partsAt(tabId: string, places: readonly string[], deps: Partial<EditDeps> = {}): Promise<CardPart[]> {
  const d = { ...defaults, ...deps };
  const got = await Promise.all(places.slice(0, MAX_PARTS).map((p) => partAt(tabId, p, d)));
  return got.filter((p): p is CardPart => typeof p !== "string");
}

/** Let the person click a part of the page and add it to the draft. A cancelled pick changes nothing. */
export async function addPart(deps: Partial<EditDeps> = {}): Promise<AddOutcome> {
  const d = { ...defaults, ...deps }, draft = cardDraft.peek();
  if (!draft || editable(draft.tabId)?.url !== draft.url) return "unavailable";
  if (cardPicking.peek()) return "cancelled";
  if (draft.parts.length >= MAX_PARTS) return "full";
  cardPicking.value = true;
  try {
    const got = await d.pick(draft.tabId, { tip: CARD_TIP });
    if (got.state !== "picked") return got.state;
    const still = () => { const now = cardDraft.peek(); return now && now.tabId === draft.tabId && now.url === got.url && editable(now.tabId)?.url === now.url ? now : null; };
    if (!still() || !validSelector(got.selector)) return "cancelled";
    const part = await partAt(draft.tabId, got.selector, d);
    const now = still();
    if (!now) return "cancelled";
    if (typeof part === "string") return part;
    if (now.parts.some((p) => p.find.path === got.selector)) return "same";
    if (now.parts.length >= MAX_PARTS) return "full";
    patch({ parts: [...now.parts, part] });
    return "added";
  } finally { cardPicking.value = false; }
}

/** Words the agent wants on a card: a name for each, and the words as the page shows them now; `to`: the last words of a larger part. */
export interface Wanted { label: string; text: string; to?: string }
export type SuggestOutcome = { state: "shown"; found: boolean[] } | { state: "none" | "busy" | "unavailable" };
/**
 * A card the agent suggests for a tab: its words are looked up on the open page, and the ones found become a draft the person
 * sees filled in, changes and saves, or closes. It never keeps a card, and never replaces a draft the person is working on.
 */
export async function suggestCardDraft(tabId: string, name: string, wanted: readonly Wanted[], deps: Partial<EditDeps> = {}, look: Look = "page"): Promise<SuggestOutcome> {
  const d = { ...defaults, ...deps }, url = editable(tabId)?.url;
  const working = () => cardPicking.peek() || !!cardDraft.peek()?.changed;
  if (!url) return { state: "unavailable" };
  if (working()) return { state: "busy" };
  const words = wanted.slice(0, MAX_PARTS).map((w) => ({ label: line(w.label, MAX_LABEL), text: line(w.text, 400), ...(w.to ? { to: line(w.to, 400) } : {}) }));
  const at = await d.evalIn(tabId, findWordsScript(words)).catch(() => null);
  if (!Array.isArray(at)) return { state: "unavailable" };
  const parts: (CardPart | null)[] = [];
  for (const [i, w] of words.entries()) {
    const place: unknown = w.text ? at[i] : null;
    const part = validSelector(place) && !parts.some((p) => p?.find.path === place) ? await partAt(tabId, place, d, w.label) : null;
    parts.push(part && typeof part !== "string" ? part : null);
  }
  const good = parts.filter((p) => p !== null);
  if (editable(tabId)?.url !== url) return { state: "unavailable" };
  if (!good.length) return { state: "none" };
  if (working()) return { state: "busy" };
  if (!(await openCardDraft(tabId))) return { state: "unavailable" };
  patch({ parts: good, suggested: "agent", look, ...(line(name, MAX_NAME) ? { name: line(name, MAX_NAME) } : {}) });
  return { state: "shown", found: parts.map((p) => p !== null) };
}

/** What the Agent is asked when the person describes a card. It arrives there as a draft the person sends (`ask.agent`). */
export function describeAsk(d: Pick<CardDraft, "tabId" | "host">, want: string): string {
  return `Suggest a live card for the page on ${d.host} that is open in my tab ${d.tabId}. I want it to show: ${line(want, 300)}

Read that tab, then use browser.card.suggest.v1 with its tab id, a short name for the card, and up to ${MAX_PARTS} parts. Give each part a short label and the exact words the page shows for it now; for a larger part, like a whole panel, give its first words as text and its last words as to. The card shows the parts in the page's own look unless I asked only for facts. I check the card before it is saved.`;
}

/** The card the draft would keep, or null while it has no name or no parts. */
export function draftCard(d: CardDraft, now: number): SiteCard | null {
  const path = d.where === "site" ? undefined : d.where === "similar" ? similarPath(d.url) : exactPath(d.url);
  if (path === null) return null;
  return cardOf({
    schema: SITE_CARD_SCHEMA, id: d.id ?? uid("card"), name: d.name, at: now,
    match: d.match ?? { host: d.host, ...(path === undefined ? {} : { path }) },
    parts: d.parts.map((p) => ({ ...p, label: line(p.label, MAX_LABEL) })),
    ...(d.look === "page" ? { look: "page" } : {}),
  });
}
/** Keep the draft as a card. The draft stays when it could not be saved. */
export async function saveCardDraft(): Promise<"saved" | "incomplete" | "failed"> {
  const d = cardDraft.peek(), card = d && draftCard(d, Date.now());
  if (!d || !card) return "incomplete";
  if (!(await saveSiteCard(card))) return "failed";
  if (cardDraft.peek()?.tabId === d.tabId) closeCardDraft();
  return "saved";
}
/** Remove the kept card the draft is about. */
export async function removeDraftCard(): Promise<boolean> {
  const d = cardDraft.peek();
  if (!d?.id || !(await removeSiteCard(d.id))) return false;
  closeCardDraft();
  return true;
}

/** Drop the draft when its tab closes or shows another address, or the switch goes off. */
export function startCardDraft(): () => void {
  return effect(() => {
    const on = siteCardsOn.value, d = cardDraft.value, all = tabs.value.tabs;
    if (d && (!on || all.find((t) => t.id === d.tabId)?.url !== d.url)) closeCardDraft();
  });
}
