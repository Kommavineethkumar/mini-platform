// Wrapping up a project, the part that is always there (wrapUp.ts has the rules): the dialog, and what Home says of the project in front:
// that it is finished and how it went, or, to those who look after it, that nothing in it is open any more. Whether a project is
// finished is its status in the Portal and nothing else. What does it is wrapUpDo.ts, loaded with the dialog.
import { computed, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { bare } from "./inboxLogic";
import { activeTeamScope } from "./itemDiscussions";
import { placePath } from "./starters";
import { connection } from "./store";
import { factsOf, looksDone, type Facts } from "./wrapUp";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ------------------------------------------------------------------ the dialog

export const wrapSheet = signal<CollabScope | null>(null);
/** The Portal lets those who look after a project change where it stands. */
export const mayWrap = (s: CollabScope | null): boolean => s?.kind === "project" && !!s.self && ["owner", "admin", "manager"].includes(s.role);
export const canWrap = computed(() => mayWrap(activeTeamScope.value));
export function openWrap(scope = activeTeamScope.peek()): void { if (mayWrap(scope)) wrapSheet.value = scope; }
export const closeWrap = (): void => { wrapSheet.value = null; };

// ------------------------------------------------------------------ what Home says

const placeOf = (s: CollabScope | null): string | null => (s?.kind === "project" && s.self && s.account ? JSON.stringify([s.account, s.self.id, s.key]) : null);
const read = signal<{ place: string; scope: CollabScope; facts: Facts } | null>(null);
/** What this person has read or put off, by project, the latest last. On this computer. `later`: how many tasks were finished then. */
type Book = Record<string, { seen?: true; later?: number }>;
const KEY = "mini.wrapup.v1", KEPT = 40;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const readBook = (): Book | null => {
  try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "null"); return isObj(v) ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (isObj(x) ? [[k, { ...(x.seen === true ? { seen: true as const } : {}), ...(typeof x.later === "number" ? { later: x.later } : {}) }]] : []))) : null; }
  catch { return null; }
};
const book = signal<Book>(readBook() ?? {});
function put(place: string, v: Book[string] | null): void {
  const { [place]: _was, ...rest } = readBook() ?? book.peek();
  book.value = Object.fromEntries((v ? [...Object.entries(rest), [place, v] as const] : Object.entries(rest)).slice(-KEPT));
  try { ls?.setItem(KEY, JSON.stringify(book.value)); } catch { /* kept for this window */ }
}

const here = computed(() => { const r = read.value; return r && r.place === placeOf(activeTeamScope.value) ? r : null; });
/** The project in front is finished, until this person says "Got it". */
export const finished = computed(() => { const r = here.value; return r?.facts.closed && !book.value[r.place]?.seen ? r : null; });
/** Nothing in it is open any more, for those who can wrap it up. "Not now" holds until more is finished. */
export const ready = computed(() => { const r = here.value; return r && mayWrap(r.scope) && looksDone(r.facts) && book.value[r.place]?.later !== r.facts.done ? r : null; });
export const gotFinished = (): void => { const r = finished.peek(); if (r) put(r.place, { seen: true }); };
export const notYet = (): void => { const r = ready.peek(); if (r) put(r.place, { later: r.facts.done }); };

export async function readFacts(scope: CollabScope): Promise<Facts | null> { return factsOf(await api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/summary`)); }

let askedAt = 0, turn = 0;
const AGAIN_MS = 10 * 60_000;
/** Read it when Home comes up. `again`: something changed. */
export async function lookWrap(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope);
  if (!scope || !place || connection.peek() !== "online" || (!again && read.peek()?.place === place && Date.now() - askedAt < AGAIN_MS)) return;
  const mine = ++turn;
  try {
    const facts = await readFacts(scope);
    if (mine !== turn || !facts) return;
    // Opened again: the next time it is finished is news.
    if (!facts.closed && book.peek()[place]?.seen) put(place, null);
    read.value = { place, scope, facts }; askedAt = Date.now();
  } catch { /* asked again the next time Home comes up */ }
}
/** Somebody changed where the project stands, or said something about it, while Home is up. */
export function wrapCame(ev: MiniEvent): void {
  const scope = activeTeamScope.peek(), e = ev as unknown as Record<string, unknown>;
  if (scope?.kind !== "project" || ev.type !== "portal.event" || e.account !== scope.account || typeof e.action !== "string" || !/^project(_update)?\./.test(e.action)) return;
  if (typeof e.projectId === "string" && bare(e.projectId) === bare(scope.projectId ?? "")) void lookWrap(true);
}

/** For tests: forget everything this window holds. */
export function resetWrapForTests(): void { wrapSheet.value = null; read.value = null; book.value = readBook() ?? {}; askedAt = 0; turn++; }
