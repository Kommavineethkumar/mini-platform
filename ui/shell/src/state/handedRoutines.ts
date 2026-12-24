// "When a teammate hands you something" (docs/design/cross-app-flow.md, "Apps to Recipes"): what a teammate hands to this person starts
// the routines that wait for it, once for each time it is handed. Which hand-overs are news is state/handed.ts; only the item's name,
// its link and who handed it over are sent, never the note.
//
// Main window only (glanceBoot.ts). What was told is kept on this computer; the call carries a key of its own, so a second window that
// comes to the same hand-over does not start anything twice. A routine still busy with the last one gets the next when it is done.
import * as MINI from "@mini/types/appIds";
import { effect, untracked } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import { api } from "../api/client";
import { handedPlace, handedToMe } from "./handed";
import { answer, handedRef, parseAnswered, type Answered, type Handed } from "./handedLogic";
import { activeTeamScope } from "./itemDiscussions";
import { linkOf } from "./itemLinks";
import { appById } from "./store";

export const HANDED_EVENT = "platform.item.handed";
const TRIGGER = "recipes.trigger.event.v1", RECIPES = MINI.recipes;
export const TOLD_KEY = "mini.handed.told.v1";
/** A routine at work on the last one: ask again after this long, this many times. */
export const BUSY_WAIT_MS = 15_000;
const BUSY_TRIES = 40;
/** After a long time away: the newest ones only. */
export const TELL_MAX = 10;

const ls = typeof localStorage === "undefined" ? undefined : localStorage;
let mem: Answered = {};
const told = (): Answered => { try { return ls ? parseAnswered(JSON.parse(ls.getItem(TOLD_KEY) ?? "{}")) : mem; } catch { return mem; } };
const keep = (ref: string, at: number): void => { mem = answer(told(), ref, at); try { ls?.setItem(TOLD_KEY, JSON.stringify(mem)); } catch { /* kept for this session */ } };
const isNew = (ref: string, h: Handed): boolean => (told()[ref] ?? -1) < h.with.at;

/** What a routine hears of it. The link is left out when the item has none. */
export function handedPayload(h: Handed, scope: CollabScope): Record<string, string> {
  const link = linkOf({ appId: h.app, viewId: h.view ?? "", key: h.key, scope });
  return { title: h.title, from: h.with.by.name, ...(link ? { link } : {}) };
}

const wait = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
/** Best effort: a routine that did not start is never the hand-over's failure. */
async function tell(h: Handed, scope: CollabScope, still: () => boolean): Promise<void> {
  const input = { event: HANDED_EVENT, payload: handedPayload(h, scope) };
  for (let n = 0; n < BUSY_TRIES; n++) {
    if (n) await wait(BUSY_WAIT_MS);
    if (!still()) return;
    try {
      const r = await api.invoke({ action: TRIGGER, input, idempotencyKey: `handed:${h.conversation}:${h.with.at}:${n}`.slice(-200) });
      const out = r.status === "ok" ? (r.output as { started?: number; busy?: number } | undefined) : undefined;
      if (!out?.busy || out.started) return;
    } catch { return; }
  }
}

let stop: (() => void) | null = null;
export function wireHandedRoutines(): void {
  if (stop) return;
  let running = false, gone = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const scope = activeTeamScope.peek(), place = scope && handedPlace(scope);
        if (gone || !scope || !place) return;
        const news = handedToMe.peek().map((h) => ({ h, ref: handedRef(place, h) })).filter((x) => isNew(x.ref, x.h));
        for (const x of news.slice(TELL_MAX)) keep(x.ref, x.h.with.at);
        const next = news.slice(0, TELL_MAX).at(-1); // the one that has waited longest
        if (!next) return;
        keep(next.ref, next.h.with.at);
        // Without Recipes nothing waits for it, and it is not news again when Recipes comes.
        if (appById.peek().get(RECIPES)?.enabled) await tell(next.h, scope, () => { const s = activeTeamScope.peek(); return !gone && !!s && handedPlace(s) === place; });
      }
    } finally { running = false; }
  };
  const off = effect(() => { if (handedToMe.value.length) untracked(() => { void run(); }); });
  stop = () => { gone = true; off(); stop = null; };
}

/** Tests: stop, and forget what was told. */
export function __resetHandedRoutinesForTests(): void {
  stop?.();
  mem = {};
  try { ls?.removeItem(TOLD_KEY); } catch { /* nothing kept */ }
}
