// The apps a session led to: "Make an app from this", for the session or for one card, sends its words to Builder, and Builder answers
// which of its apps were made from them (`builder.origin.apps.v1`); AppChips.tsx shows them. Pure, apart from the calls to the host at
// the end.
//
// An app is in the Builder of the device it was made on, and nobody else can see it there. So that device puts its name in the
// session's room (madeItems.ts) for the others, and its id in Mini once it is published: who has it can then open the app itself.
import { mini } from "@mini/sdk";
import { inPlace, openedIn, type TaskPlace } from "./cardTasks";
import { APP_ID, APPS_PATH, sendTo } from "./handoff";
import { CARD_ID } from "./landing";
import { MADE_NAME_MAX, madeId, madeProblem, MINI_APP_ID, PROJECT_ID, type MadeItem } from "./madeItems";
import type { Entry, Item, Person } from "./model";

export const ORIGIN_APPS = "builder.origin.apps.v1";
const READ_MS = 15_000;

/** One app of an answer. */
export interface HeardApp { project: string; name: string; app?: string; card?: string }
/** An app as it shows here. `opens`: what a press does, none when it is not on this device. `whose`: whose Builder it is in, by name, when it is not this person's. */
export interface MadeApp extends HeardApp { opens?: "builder" | "app"; whose?: string }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** What Builder answered for this session, the one made last first, or null when it is not an answer. */
export function readMade(answer: unknown, session: string): HeardApp[] | null {
  const apps = rec(answer)?.apps;
  if (!Array.isArray(apps)) return null;
  return apps.flatMap((x): HeardApp[] => {
    const a = rec(x), from = rec(a?.params), card = from?.card;
    // One from elsewhere, or from what is no card, is not this session's.
    if (!a || from?.session !== session || (card !== undefined && !(typeof card === "string" && CARD_ID.test(card)))) return [];
    const name = typeof a.name === "string" ? a.name.replace(/\s+/g, " ").trim().slice(0, MADE_NAME_MAX) : "";
    if (typeof a.id !== "string" || !PROJECT_ID.test(a.id) || !name) return [];
    return [{ project: a.id, name, ...(typeof a.appId === "string" && MINI_APP_ID.test(a.appId) ? { app: a.appId } : {}), ...(card ? { card: card as string } : {}) }];
  });
}

export const keptMade = (entries: readonly Entry<Item>[]): MadeItem[] => entries.flatMap((e) => (e.value.t === "made" ? [e.value] : []));

/**
 * The apps to show, the one made last first: what this person's Builder has, and what the room has from the others. `said`: what
 * Builder answered, null when it did not; `here`: the apps this person has in Mini, null while that is not known; `has`: the card is
 * still on the board.
 */
export function appsOf(kept: readonly MadeItem[], said: readonly HeardApp[] | null, here: ReadonlySet<string> | null, me: string, has: (card: string) => boolean): MadeApp[] {
  const mine = new Map((said ?? []).map((h): [string, MadeApp] => [h.project, { ...h, opens: "builder" }]));
  const rest = kept.filter((k) => !mine.has(k.project)).sort((a, b) => b.at - a.at || (a.project < b.project ? -1 : 1)).map(({ project, name, app, card, by }): MadeApp => {
    const own = by.id === me;
    // One's own that Builder does not have here was deleted there, or is on another device: then it is as a teammate's.
    const opens = own && !said ? "builder" : app && here?.has(app) ? "app" : undefined;
    return { project, name, ...(app ? { app } : {}), ...(card ? { card } : {}), ...(opens ? { opens } : {}), ...(own ? {} : { whose: by.name }) };
  });
  return [...mine.values(), ...rest].filter((a) => !a.card || has(a.card));
}

export interface MadeWrite { id: string; value: MadeItem; ifSeq: number }
/** What the maker puts in the room after an answer: an app it does not have, once; and theirs again when its name or its id in Mini is another now. */
export function madeWrites(said: readonly HeardApp[], get: (id: string) => { value: Item; seq: number; pending?: boolean } | undefined, me: Person, now: number): MadeWrite[] {
  return said.flatMap((h): MadeWrite[] => {
    if (h.card && get(h.card)?.value.t !== "card") return [];
    const id = madeId(h.project), there = get(id), was = there?.value;
    if (there && (there.pending || was?.t !== "made" || was.by.id !== me.id || (was.name === h.name && (!h.app || was.app === h.app)))) return [];
    const { card, app } = { ...(was?.t === "made" ? was : {}), ...h };
    const value: MadeItem = { t: "made", project: h.project, ...(app ? { app } : {}), ...(card ? { card } : {}), name: h.name, by: { id: me.id, name: me.name }, at: was?.at ?? now };
    return madeProblem({ ...value }) === null ? [{ id, value, ifSeq: there?.seq ?? 0 }] : [];
  });
}

/** What pressing it does, or where it is when it cannot be opened here. */
export const aboutApp = (a: MadeApp): string => (a.opens === "builder" ? "Open it in Builder" : a.opens ? "Open it" : a.whose ? `In ${a.whose}'s Builder` : "Not in your Builder here");

// ------------------------------------------------------------------ the host

/** Asks this person's Builder, in the session's own place. */
export const askMade = async (place: TaskPlace, session: string): Promise<HeardApp[] | null> =>
  readMade(await mini.call<unknown>(ORIGIN_APPS, { app: APP_ID.creative, params: { session } }, { ...inPlace(place), timeoutMs: READ_MS }), session);

/** The apps this person has here and has turned on; null when that cannot be told. */
export async function appsHere(): Promise<ReadonlySet<string> | null> {
  const list = await Promise.resolve().then(() => mini.request("GET", APPS_PATH)).catch(() => null);
  return Array.isArray(list) ? new Set(list.map(rec).flatMap((a) => (typeof a?.id === "string" && a.enabled !== false ? [a.id] : []))) : null;
}

/** Opens Builder at the app, or the app itself. Says why when it could not, else null. */
export async function openMade(place: TaskPlace, a: MadeApp): Promise<string | null> {
  const open = (o: object) => mini.ui.openView({ ...o, ...openedIn(place) } as Parameters<typeof mini.ui.openView>[0]);
  if (a.opens === "builder") {
    const sent = await sendTo("builder", { project: a.project }, { request: (m, path) => mini.request(m, path), openView: open });
    return sent.ok ? null : sent.message;
  }
  try { open({ app: a.app, view: "main", params: {} }); return null; } catch { return `${a.name} could not be opened. Try again.`; }
}
