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
import { pickedPartScript } from "./core/siteCardScript";
import { pickElement } from "./elementPop";
import { validSelector } from "./elementView";
import { evalIn } from "./pages";
import { loadSiteCards, mayHaveCard, removeSiteCard, saveSiteCard, siteCards, siteCardsOn } from "./siteCards";
import { tabs, uid } from "./state";

/** Which pages the card is for. */
export type Where = "page" | "similar" | "site";
export interface CardDraft {
  tabId: string; url: string; host: string;
  /** The kept card being changed; a new one has none. */
  id?: string;
  name: string; parts: CardPart[]; where: Where;
  /** The pages a kept card is for, until the person picks another choice. */
  match?: CardMatch;
  /** Whether the person changed anything. */
  changed: boolean;
}
export const cardDraft = signal<CardDraft | null>(null);
/** True while the person is choosing on the page: the dialog steps aside, because it would cover the page. */
export const cardPicking = signal(false);

export const CARD_TIP = "Click a price, a status or a list to show on the card · ↑ wider · Esc to cancel";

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
export async function openCardDraft(tabId: string): Promise<boolean> {
  const tab = editable(tabId), host = tab && cardHost(tab.url);
  if (!tab || !host) return false;
  await loadSiteCards();
  if (editable(tabId)?.url !== tab.url) return false;
  const own = ownCardFor(siteCards.peek().cards, tab.url);
  cardDraft.value = own
    ? { tabId, url: tab.url, host, id: own.id, name: own.name, parts: own.parts, where: whereOf(own.match, tab.url), match: own.match, changed: false }
    : { tabId, url: tab.url, host, name: line(host.split(".").length > 2 ? host.split(".").slice(-2).join(".") : host, MAX_NAME), parts: [], where: whereChoices(tab.url)[0]?.value ?? "site", changed: false };
  return true;
}
export const closeCardDraft = (): void => { cardDraft.value = null; };

const patch = (p: Partial<CardDraft>): void => { const d = cardDraft.peek(); if (d) cardDraft.value = { ...d, ...p, changed: true }; };
const upTo = (s: string, n: number): string => [...s].slice(0, n).join("");
export const nameCard = (name: string): void => patch({ name: upTo(name, MAX_NAME) });
export const placeCard = (where: Where): void => patch({ where, match: undefined });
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
    const raw = (await d.evalIn(draft.tabId, pickedPartScript(got.selector)).catch(() => null)) as { typed?: unknown; text?: unknown; rows?: unknown; label?: unknown; mark?: unknown } | null;
    const now = still();
    if (!now) return "cancelled";
    if (!raw || typeof raw !== "object") return "unavailable";
    if (raw.typed === true) return "typed";
    const text = line(raw.text, 400), rows = Array.isArray(raw.rows) ? raw.rows.filter((r) => typeof r === "string" && r).length : 0;
    if (!text && !rows) return "empty";
    if (now.parts.some((p) => p.find.path === got.selector)) return "same";
    if (now.parts.length >= MAX_PARTS) return "full";
    const mark = markOf(raw.mark);
    patch({ parts: [...now.parts, { id: d.newId(), label: line(raw.label, MAX_LABEL), as: guessKind(text, rows), find: { path: got.selector, ...(mark ? { mark } : {}) } }] });
    return "added";
  } finally { cardPicking.value = false; }
}

/** The card the draft would keep, or null while it has no name or no parts. */
export function draftCard(d: CardDraft, now: number): SiteCard | null {
  const path = d.where === "site" ? undefined : d.where === "similar" ? similarPath(d.url) : exactPath(d.url);
  if (path === null) return null;
  return cardOf({
    schema: SITE_CARD_SCHEMA, id: d.id ?? uid("card"), name: d.name, at: now,
    match: d.match ?? { host: d.host, ...(path === undefined ? {} : { path }) },
    parts: d.parts.map((p) => ({ ...p, label: line(p.label, MAX_LABEL) })),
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
