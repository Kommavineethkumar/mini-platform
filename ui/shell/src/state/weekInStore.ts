// A week after somebody got a teammate started: what is read, and what this computer remembers (weekIn.ts has the rules). Reads only.
import { computed, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { peopleOf, readHellos } from "./firstDayStore";
import { readSteps } from "./firstStepsStore";
import { activeTeamScope, eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { parseBoard } from "./newHere";
import { placePath } from "./starters";
import { connection } from "./store";
import { didAll, mayTell, weekFacts, weekKey, weekSince, type WeekIn } from "./weekIn";

const placeOf = (s: CollabScope | null): string | null => (s?.self && s.account ? JSON.stringify([s.account, s.self.id, s.key]) : null);
const found = signal<{ place: string; scope: CollabScope; all: WeekIn[] } | null>(null);

/** Which ones the person has read, the latest last. On this computer. */
const KEY = "mini.weekin.v1", KEPT = 60;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const readSeen = (): string[] | null => { try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "null"); return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : null; } catch { return null; } };
const seen = signal<string[]>(readSeen() ?? []);
const seenKey = (place: string, w: WeekIn): string => `${place} ${weekKey(w.hello)}`;

/** The one Home names, in the place in front. */
export const weekIn = computed<(WeekIn & { scope: CollabScope }) | null>(() => {
  const f = found.value, w = f && f.place === placeOf(activeTeamScope.value) ? f.all.find((x) => !seen.value.includes(seenKey(f.place, x))) : undefined;
  return f && w ? { ...w, scope: f.scope } : null;
});
export function gotWeek(): void {
  const w = weekIn.peek(), place = found.peek()?.place;
  if (!w || !place) return;
  seen.value = [...(readSeen() ?? seen.peek()), seenKey(place, w)].slice(-KEPT);
  try { ls?.setItem(KEY, JSON.stringify(seen.value)); } catch { /* kept for this window */ }
}

let askedAt = 0, askedFor = "", turn = 0;
const AGAIN_MS = 10 * 60_000;
/** Read it when Home comes up. `again`: something changed. */
export async function lookWeek(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope), me = scope?.self?.id;
  if (!scope || !place || !me || !scope.capabilities.canWrite || connection.peek() !== "online" || (!again && askedFor === place && Date.now() - askedAt < AGAIN_MS)) return;
  const mine = ++turn;
  askedFor = place; askedAt = Date.now();
  try {
    // Most weeks nobody was new, and then one read is all it takes.
    const left = (await readHellos(scope)).filter((h) => mayTell(h, me, Date.now()));
    const steps = left.length ? await readSteps(scope) : null, did = (id: string) => steps?.progress.find((p) => p.who.id === id), list = steps?.list?.steps ?? [];
    const who = left.length ? weekSince(left, await peopleOf(scope, me), me, Date.now(), (h) => didAll(h, list, did(h.to))) : [];
    const board = who.length ? await api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/board`).then(parseBoard).catch(() => null) : null;
    if (mine !== turn) return;
    found.value = { place, scope, all: who.map((w) => ({ ...w, facts: weekFacts(w.hello, w.to, board, list, did(w.to.userId), w.early) })) };
  } catch { if (mine === turn) askedAt = 0; }
}
/** A hello was left, or a step ticked, which may be the last one. */
export function weekCame(ev: MiniEvent): void {
  const f = found.peek();
  if (f && ev.type === "portal.collab.ops" && (ev.target as { id?: unknown } | undefined)?.id === `${CORE}/starters` && eventIn(ev, f.scope)) void lookWeek(true);
}

/** For tests: forget everything this window holds. */
export function resetWeekForTests(): void { found.value = null; seen.value = readSeen() ?? []; askedAt = 0; askedFor = ""; turn++; }
