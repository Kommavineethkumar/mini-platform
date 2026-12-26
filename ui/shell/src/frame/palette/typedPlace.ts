// Looking in one place by typing it: "in notes budget" or "notes: budget" searches only Notes, "in settings theme" only
// Settings. The words that say where leave the field and stand beside it as a chip ("Only in Notes"), so what is left is
// what is looked for. Pure: what was typed and which apps can answer, in; where to look, out. PlaceFilter.tsx holds the rest.
import * as MINI from "@mini/types/appIds";
import { headOf } from "../../state/headOf";
import type { ActionInfo } from "@mini/types";
import { CROSS_MIN_CHARS, type CrossKind } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";

export interface TypedPlace {
  /** The word that is typed for it. */
  word: string;
  /** Another word that means it. */
  also?: string;
  /** Its name on screen: "Only in Notes". */
  label: string;
  icon: string;
  /** What is looked for there, in the apps that have it. */
  kinds?: readonly CrossKind[];
  /** Any of these read actions is enough for the place to be offered. */
  asks?: readonly RegExp[];
  /** The app whose rows in the sidebar are looked in: the place is offered while that app is on. */
  app?: string;
  /** The app whose own things are looked in (picker/appThings.ts). `kinds` is empty then: none of Mini's own searches is asked. */
  things?: string;
  /** A place Mini has a tab for: that tab is what comes on. */
  scope?: "apps" | "settings";
}

/** Every place, in the order they are offered. A new kind in crossSearch.ts gets its place here. */
export const TYPED_PLACES: readonly TypedPlace[] = [
  { word: "notes", label: "Notes", icon: "note", kinds: ["note"], asks: [/^notes\.search\.v/] },
  { word: "files", label: "Files", icon: "file", kinds: ["file", "recent"], asks: [/^files\.search\.v/, /^editor\.files\.recent\.v/] },
  { word: "tabs", label: "Tabs", icon: "globe", kinds: ["tab"], asks: [/^browser\.tabs\.list\.v/] },
  { word: "chats", label: "Chats", icon: "agent", kinds: ["chat"], asks: [/^agent\.(conversations|chats)\.(search|list)\b/] },
  { word: "tasks", label: "Tasks", icon: "kanban", kinds: ["task"], asks: [/^teamboard\.tasks\.list\.v/] },
  { word: "history", label: "History", icon: "history", kinds: ["history"], asks: [/^browser\.history\.search\.v/] },
  { word: "bookmarks", label: "Bookmarks", icon: "bookmark", kinds: ["bookmark"], asks: [/^browser\.bookmarks\.list\.v/] },
  { word: "team", label: "Team pages", icon: "users", kinds: ["teampage"], asks: [/^browser\.team\.pages\.v/] },
  { word: "events", label: "Events", icon: "cal", kinds: ["event"], asks: [/^schedule\.events\.list\.v/] },
  { word: "sessions", also: "creative", label: "Creative sessions", icon: "users", kinds: ["live"], app: MINI.creative },
  { word: "settings", label: "Settings", icon: "gear", scope: "settings" },
  { word: "apps", label: "Apps", icon: "grid", scope: "apps" },
  { word: "recipes", label: "Recipes", icon: "wand", kinds: ["recipe"], asks: [/^recipes\.list\.v/] },
  { word: "bots", label: "Bots", icon: "cpu", kinds: ["bot"], asks: [/^agent\.bots\.list\.v/] },
  { word: "pdfs", label: "PDFs", icon: "doc", kinds: ["document"], asks: [/^reader\.library\.list\.v/] },
];

/** How many of each kind a search of one place lists. */
export const PLACE_ROWS = 20;
/** At most this many places are offered at once. */
export const PLACE_OFFERS = 6;

/** The places this Mini can look in now. */
export const placesNow = (actions: readonly Pick<ActionInfo, "id">[], on: (appId: string) => boolean = () => false): TypedPlace[] => TYPED_PLACES.filter((p) => (p.app ? on(p.app) : !p.asks || p.asks.some((r) => actions.some((a) => r.test(a.id)))));

/**
 * What was typed, as a place and what to look for there; null for an ordinary search. The place is taken only once a space
 * follows its whole word ("in notes ", "notes: "), so "in progress", "notes", "files changed" and "file:///tmp" stay as typed.
 */
export function readPlace(typed: string, places: readonly TypedPlace[]): { place: TypedPlace; rest: string } | null {
  const m = /^\s*(?:in\s+(\p{L}+)|(\p{L}+):)[^\S\n]+([^\n]*)$/iu.exec(typed);
  const word = (m?.[1] ?? m?.[2])?.toLowerCase();
  const place = word ? places.find((p) => p.word === word || p.also === word) : undefined;
  return place ? { place, rest: m?.[3] ?? "" } : null;
}

/** The places to offer while where to look is still being typed: all of them after "in ", those it may become after "in no". */
export function offeredPlaces(typed: string, places: readonly TypedPlace[]): TypedPlace[] {
  const start = /^\s*in\s+(\p{L}*)$/iu.exec(typed)?.[1]?.toLowerCase();
  return start === undefined ? [] : places.filter((p) => p.word.startsWith(start) || p.also?.startsWith(start)).slice(0, PLACE_OFFERS);
}

// ---------------------------------------------------------------- its rows and words

export const PLACES_GROUP_KEY = "launcher:places";
const OFFER = "place:";
export const WIDEN_ID = "place-off";

export const offerRows = (places: readonly TypedPlace[]): PaletteItem[] => places.map((p) => ({ id: `${OFFER}${p.word}`, kind: "view", title: `Search only in ${p.label}`, sub: `Or type “in ${p.word}” and what to look for`, icon: p.icon, data: { place: p } }));
export const offeredBy = (it: PaletteItem | undefined): TypedPlace | null => (it?.id.startsWith(OFFER) ? (it.data as { place: TypedPlace }).place : null);

/** The one way on when a place has nothing. */
export const widenRow = (query: string): PaletteItem => ({ id: WIDEN_ID, kind: "view", title: `Search everywhere for “${query.length > 40 ? `${headOf(query, 40)}…` : query}”`, icon: "search", data: {} });

export const onlyIn = (p: Pick<TypedPlace, "label">): string => `Only in ${p.label}`;
/** What the list says while it has none of the place's rows. */
export function placeSays(p: Pick<TypedPlace, "label">, query: string, looking: boolean): string {
  const q = query.trim();
  if (q.length < CROSS_MIN_CHARS) return `${onlyIn(p)}. Type what to look for.`;
  const short = q.length > 60 ? `${headOf(q, 60)}…` : q;
  return looking ? `Looking for “${short}” in ${p.label}…` : `Nothing in ${p.label} matches “${short}”.`;
}
