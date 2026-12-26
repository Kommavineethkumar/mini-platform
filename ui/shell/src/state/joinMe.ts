// "Look at this with me" (docs/design/collaboration-framework.md): a person who has a shared item open asks teammates who are here to
// come and look, and hears who is coming. Asks and answers travel inside the heartbeats of `core/people` (state/peopleHere.ts), for
// about a minute; nothing is stored. The rules are in joinMeLogic.ts.
//
// Nothing opens by itself: a card asks, and only its "Go there" opens, through `openShared` with the checked key.
import { batch, computed, effect, signal, untracked } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { focusFrontView } from "../frame/focusReturn";
import { announce } from "./announce";
import { lockedNow, presenting, shieldFromGlance } from "./audience";
import { focusDimActive } from "./focusDimSignals";
import type { PresenceEvent } from "./inboxLogic";
import {
  ASK_MS, ASK_PEOPLE_MAX, CARDS_MAX, HELD_MAX, answered, answersSay, askSays, askable, beatHere, extrasOf, nextChange, parseAnswers, parseAsk, pruneAsked, takeAsk, whom,
  type Answer, type Ask, type Asked, type AskedBook, type HeardBook, type JoinItem, type Say,
} from "./joinMeLogic";
import { PREVIEW } from "./packPreview";
import { itemInFront, peopleHere, peopleOpen, peopleReached, peopleScope, sendBeatNow, setBeatExtras, showOpen, stopFollowing } from "./peopleHere";
import type { Person } from "./peopleHereLogic";
import { dnd, wireProactive } from "./proactive";
import { quietActive } from "./quietSignals";
import { openShared } from "./sharedItems";
import { appById, contexts, dismissToast, eventTaps, toast, toasts } from "./store";

const clock = signal(Date.now());

// ------------------------------------------------------------------ asking

/** Whom this window asked, by user id, and what they said. */
export const askedPeople = signal<AskedBook>(new Map());
const answers = signal<readonly Answer[]>([]);
/** The time the rows are worded for. */
export const joinClock = computed(() => clock.value);

/** The shared item in front, as teammates would be asked to it. Null when there is none here, or the Portal does not take our word. */
export const joinItem = computed<JoinItem | null>(() => { const v = itemInFront.value; return v && { appId: v.appId, viewId: v.viewId, key: v.key, title: v.title }; });
/** Who can be asked to it now. */
export const canAsk = computed<Person[]>(() => askable(peopleHere.value, peopleReached.value, joinItem.value, askedPeople.value, clock.value));
/** Everyone at once: two people or more, and few enough for one ask. */
export const canAskAll = computed(() => canAsk.value.length > 1 && canAsk.value.length <= ASK_PEOPLE_MAX);
/** The person keeps what they have open to themselves, so asking says more than usual. */
export const askShowsMore = computed(() => showOpen.value === false);

/** Ask these teammates to the item in front. The ones asked: someone asked a moment ago, or who has left, is passed over. `went` hears whether it reached the team. */
export function askToJoin(ids: readonly string[], went?: (sent: boolean) => void): Person[] {
  clock.value = Date.now();
  const item = joinItem.peek();
  const people = canAsk.peek().filter((p) => ids.includes(p.id)).slice(0, ASK_PEOPLE_MAX);
  if (!item || !people.length) return [];
  const id = `ask_${Math.random().toString(36).slice(2, 12)}`, at = clock.peek();
  const next = new Map(pruneAsked(askedPeople.peek(), at));
  for (const p of people) next.set(p.id, { id, name: p.name, item, at });
  askedPeople.value = next;
  const who = whom(people);
  void sendBeatNow().then((sent) => {
    went?.(sent);
    if (sent) return;
    // Not left standing: an ask that goes out with a later heartbeat would come when nobody expects it.
    const kept = [...askedPeople.peek()].filter(([, a]) => a.id !== id);
    if (kept.length === askedPeople.peek().size) return;
    askedPeople.value = new Map(kept);
    toast(`${who} ${people.length === 1 ? "was" : "were"} not asked, because Mini could not reach your team just now.`, { icon: "warn" });
  });
  return people;
}

let answerToast = 0, answerIds = new Set<string>();
/** Someone answered: said in the open list by its row, else in one notice that gathers the answers to one ask. */
function tellAnswer(from: string, a: Asked): void {
  if (peopleOpen.peek()) { announce(answersSay([a]), { key: "join-me" }); return; }
  if (held()) return;
  const up = toasts.peek().some((t) => t.id === answerToast);
  if (!up) answerIds = new Set();
  answerIds.add(from);
  const all = [...askedPeople.peek()].filter(([id, x]) => answerIds.has(id) && x.id === a.id).map(([, x]) => x);
  const old = up ? answerToast : 0;
  answerToast = toast(answersSay(all), { icon: "users", private: true });
  if (old) dismissToast(old);
}

// ------------------------------------------------------------------ being asked

/** What teammates ask of this person now, by who asks. */
export const asksToMe = signal<ReadonlyMap<string, Ask>>(new Map());
let heard: HeardBook = new Map();
/** The card of each sender that is up, and the senders whose card waits for room. */
const cards = new Map<string, number>();
let waiting: string[] = [];

/** Do Not Disturb or presenting: no card, the ask is only in the list. A quiet hour or focus block has its own place for notices. */
const held = (): boolean => !quietActive.peek() && !focusDimActive.peek() && (dnd.peek() || presenting.peek() || shieldFromGlance.peek());

function raise(from: string): void {
  const ask = asksToMe.peek().get(from);
  if (!ask) return;
  const old = cards.get(from);
  cards.set(from, toast(askSays(ask), {
    icon: "users", private: true, ttl: Math.max(1000, ask.until - Date.now()),
    action: "Go there", onAction: () => { acceptAsk(ask); }, second: { label: "Not now", run: () => declineAsk(ask) },
  }));
  if (old !== undefined) dismissToast(old);
}

let dealing = false;
/** Cards that went away make room for the ones that wait. Raising one comes back here through `toasts`. */
function deal(): void {
  if (dealing) return;
  dealing = true;
  try { dealCards(); } finally { dealing = false; }
}
function dealCards(): void {
  const up = new Set(toasts.peek().map((t) => t.id));
  for (const [from, id] of cards) if (!up.has(id)) cards.delete(from);
  const now = Date.now();
  while (cards.size < CARDS_MAX) {
    const from = waiting.shift();
    if (from === undefined) return;
    const ask = asksToMe.peek().get(from);
    // Too little time left to read it: the list still has it.
    if (!ask || held() || ask.until - now < 10_000) continue;
    raise(from);
    // Taken by a quiet hour or focus block: it is not on screen.
    if (!toasts.peek().some((t) => t.id === cards.get(from))) cards.delete(from);
  }
}

function forget(from: string, id: string): void {
  if (asksToMe.peek().get(from)?.id === id) { const next = new Map(asksToMe.peek()); next.delete(from); asksToMe.value = next; }
  waiting = waiting.filter((w) => w !== from || asksToMe.peek().has(w));
  const card = cards.get(from);
  if (card !== undefined && !asksToMe.peek().has(from)) { cards.delete(from); dismissToast(card); }
}

function say(ask: Ask, what: Say): void {
  const now = Date.now();
  batch(() => {
    answers.value = [{ id: ask.id, say: what, at: now }, ...answers.peek().filter((a) => a.id !== ask.id && now < a.at + ASK_MS)].slice(0, 8);
    forget(ask.from, ask.id);
  });
  void sendBeatNow();
}

/** Go to what a teammate asked to look at, and tell them. False when it does not open here. */
export function acceptAsk(ask: Ask): boolean {
  stopFollowing();
  if (!openShared(ask.item.appId, ask.item.key, ask.item.viewId)) {
    toast(`${ask.item.title} does not open here.`, { icon: "warn", private: true });
    return false;
  }
  say(ask, "coming");
  focusFrontView();
  return true;
}
export const declineAsk = (ask: Ask): void => say(ask, "later");

// ------------------------------------------------------------------ hearing

function hear(ev: PresenceEvent): void {
  const active = contexts.peek()?.active;
  const beat = beatHere(ev, active);
  if (!beat) return;
  const said = parseAnswers(beat.live);
  // This person answered in another window, or on another computer.
  if (beat.mine) { for (const ask of asksToMe.peek().values()) if (said.some((a) => a.id === ask.id)) forget(ask.from, ask.id); return; }
  const now = Date.now();
  const book = answered(askedPeople.peek(), beat.from, said, now);
  if (book !== askedPeople.peek()) { askedPeople.value = book; clock.value = now; const a = book.get(beat.from); if (a) tellAnswer(beat.from, a); }
  // Nobody is looking: the ask stands in the next heartbeats too.
  if (document.visibilityState === "hidden" || lockedNow.peek() || !peopleReached.peek().has(beat.from)) return;
  const me = contexts.peek()?.accounts.find((a) => a.id === active?.account)?.user.id;
  const ask = me ? parseAsk(beat.live, me) : null;
  const app = ask && appById.peek().get(ask.item.appId);
  if (!ask || !app?.enabled) return;
  deal();
  const took = takeAsk(heard, beat.from, ask.id, cards.has(beat.from), now);
  heard = took.book;
  if (took.how === "drop" || (asksToMe.peek().size >= HELD_MAX && !asksToMe.peek().has(beat.from))) return;
  asksToMe.value = new Map(asksToMe.peek()).set(beat.from, { id: ask.id, from: beat.from, name: beat.name, item: ask.item, appName: app.manifest.name, until: now + ASK_MS });
  clock.value = now;
  if (took.how === "list" || held()) return;
  if (cards.has(beat.from)) raise(beat.from);
  else { waiting = [...waiting.filter((w) => w !== beat.from), beat.from]; deal(); }
}

// ------------------------------------------------------------------ wiring

let stops: (() => void)[] | null = null;

/** Forget every ask, in and out: another place, or nobody signed in. */
function clear(): void {
  waiting = [];
  const up = [...cards.values()];
  cards.clear();
  batch(() => { askedPeople.value = new Map(); asksToMe.value = new Map(); answers.value = []; for (const id of up) dismissToast(id); });
}

/** Start listening, beside `wirePeopleHere`. Safe to call twice. */
export function wireJoinMe(): void {
  if (stops || PREVIEW || typeof document === "undefined") return;
  wireProactive();
  const tap = (ev: MiniEvent) => { if (ev.type === "portal.collab.presence") hear(ev as unknown as PresenceEvent); };
  eventTaps.add(tap);
  setBeatExtras((scopeKey) => {
    if (scopeKey !== peopleScope.value?.key || (!askedPeople.value.size && !answers.value.length)) return null;
    const x = extrasOf(askedPeople.value, answers.value, Date.now());
    return x.asks || x.answers ? { ...x } : null;
  });
  const place = computed(() => { const a = contexts.value?.active; return a ? JSON.stringify([a.account, a.org, a.workspace, a.project]) : ""; });
  let was = place.peek();
  stops = [
    effect(() => { if (place.value !== was) { was = place.value; untracked(clear); } }),
    effect(() => { void toasts.value; untracked(deal); }),
    // One timer, only while something is asked: it takes away what is over.
    effect(() => {
      const now = Date.now(), at = nextChange(askedPeople.value, [...asksToMe.value.values()], Math.max(now, clock.value));
      if (at === null) return;
      const t = setTimeout(() => batch(() => {
        const then = Date.now();
        askedPeople.value = pruneAsked(askedPeople.peek(), then);
        if ([...asksToMe.peek().values()].some((a) => then >= a.until)) asksToMe.value = new Map([...asksToMe.peek()].filter(([, a]) => then < a.until));
        clock.value = then;
      }), Math.max(1, at - now));
      return () => clearTimeout(t);
    }),
    () => { eventTaps.delete(tap); setBeatExtras(null); },
  ];
}

/** Tests: stop, and forget everything. */
export function __resetJoinMeForTests(): void {
  for (const stop of stops ?? []) stop();
  stops = null;
  heard = new Map();
  answerToast = 0; answerIds = new Set();
  clear();
}
