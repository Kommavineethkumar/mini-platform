// The decks of a team workspace or project (team.ts), followed while Flashcards is open. Everything follows events; nothing is asked
// for on a timer. The worker decides what changes on either side, so two windows and the Agent never disagree about a deck.
import { mini } from "@mini/sdk";
import type { CollabEntry, CollabRoom } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { call } from "./api";
import { dayOf, grouped } from "./days";
import type { DeckRow } from "./decks";
import { AFTER_DAYS, LATE_MS, ownKey, ownRoom, type Question, ROUND, ROUND_MS, roundKey, roundProblem, roundRoom, type RoundValue, questionEntry } from "./round";
import { earlierRoom, keep, spent, type TakenOut, type Was, wasEntry, wasProblem } from "./earlier";
import { type Asked, askedEntry, byEntry, cardEntry, cleanWho, deckProblem, deckRoom, HEAD, type Head, indexProblem, INDEX_ROOM, type Knower, KNOWERS_MAX, type KnowBy, listEntry, type Listed, type Live, liveEntry, type Open, openEntry, type Own, ownEntry, type Outgoing, planEntry, saying, TEAM_CARDS_MAX, type TeamCard } from "./team";
import { useTeam, useTeamRoom } from "./teamRoom";
import { type Check, leftProblem } from "./checks";
import type { WantedValue } from "./wanted";
import { waysRoom, type WayValue } from "./ways";

/** Decks followed at a time, the one on screen first. The others catch up when they are opened. */
const FOLLOW_MAX = 12;
const PART = 200;
const ANSWER_MS = 10_000;

type Value = Head | TeamCard;
/** What the list of shared decks holds. */
type Beside = Listed | Live | KnowBy | Asked | Open | Own;
type Room = CollabRoom<Value, never>;
export interface Shared extends Listed { id: string }
/** How a deck of the person's own and the workspace's stand. */
export interface Standing {
  /** They cannot be brought together right now. */
  behind: boolean;
  /** Cards that only this copy has. */
  here: number;
  /** The person shared it, so they can stop that. */
  mine: boolean;
  /** Who last wrote a card, when that is somebody else. */
  who: (card: string) => string | undefined;
}
export interface TeamDecks {
  key: string; place: string;
  /** The person here: "" when it is not known. */
  me: string; who: string;
  /** False for someone who may only look here. */
  mayWrite: boolean;
  /** Shared here, and not among the person's own decks. */
  others: Shared[];
  /** The list has been read. */
  ready: boolean;
  /** The list cannot be read right now. */
  unread: boolean;
  /** Undefined for a deck that is not shared here, and until its room has answered. */
  of: (deck: DeckRow) => Standing | undefined;
  /** The person's own deck behind a shared one. */
  deckOf: (id: string) => DeckRow | undefined;
  /** Live rounds that are on here. */
  rounds: (Live & { id: string })[];
  /** Live rounds that have a time, the next one first. Some may be past: whoever draws them knows what time it is. */
  plans: (Live & { id: string })[];
  /** Sets, changes or, with null, takes back the time of a round. Answers with the way back. */
  planRound: (id: string, name: string, at: number | null) => Promise<() => Promise<void>>;
  /** By when people want to know a shared deck, while that day is not over. */
  dayFor: (id: string) => KnowBy | undefined;
  /** Sets, changes or, with null, takes back that day. Answers with the way back. */
  setDay: (id: string, name: string, day: number | null) => Promise<() => Promise<void>>;
  /** The person says that they know a deck that has such a day, or that they do not after all. */
  knowIt: (id: string, on: boolean) => Promise<void>;
  /** How many cards of a shared deck somebody asks about. */
  askedOf: (id: string) => number;
  /** Puts that right, by whoever has the deck in front of them. */
  setAsked: (id: string, name: string, n: number) => Promise<void>;
  /** How many of its cards wait for an answer, and the same for that. */
  openOf: (id: string) => number;
  setOpen: (id: string, name: string, n: number) => Promise<void>;
  /** Starts a round of a shared deck, in place of one that was there. */
  startRound: (deck: DeckRow, cards: Question[]) => Promise<void>;
  /** Rounds that people take in their own time, the one that ends first before the others. One whose last day is over stays for a while,
   *  for those who want to see how it went. */
  ownRounds: (Own & { id: string })[];
  /** Starts one, in place of one that was there. `day`: the last one to answer on. */
  startOwn: (deck: DeckRow, cards: Question[], day: number) => Promise<void>;
  /** Another last day, or with null the round is taken away. Answers with the way back. */
  changeOwn: (id: string, day: number | null) => Promise<() => Promise<void>>;
  /** Takes a round off the list. `clear`: its tag, when nobody needs what is in its room any more. */
  endRound: (id: string, clear?: string) => Promise<void>;
  /** Puts a card back that somebody took out, for everyone. Answers with the way back, or undefined where somebody did it first. */
  bringBack: (id: string, card: TakenOut) => Promise<(() => Promise<void>) | undefined>;
  share: (deck: DeckRow) => Promise<void>;
  add: (deck: Shared) => Promise<{ id: string; name: string }>;
  leave: (deck: DeckRow) => Promise<void>;
  rejoin: (deck: DeckRow) => Promise<void>;
  /** For the team's "What changed": what this person did to a shared deck by hand, once it is saved. Never what is on a card, and never
   *  a review. Nothing is said of a deck that is not shared here. */
  did: (id: string | undefined, words: string) => void;
  stop: (deck: DeckRow) => Promise<void>;
  /** For App.tsx to draw: nothing to see, one for each deck that is followed. */
  following: FollowProps[];
}

/** Shared decks this window is taking out of the workspace: their going is no news to the person. */
const stopping = new Set<string>();
const same = (a: Listed | undefined, b: Listed) => !!a && a.name === b.name && a.cards === b.cards && a.from === b.from && a.who === b.who;
const conflict = (e: unknown) => (e as { collabCode?: unknown } | null)?.collabCode === "collab_conflict";
/** Two people may change one entry at the same moment: the later one reads what the first one left, and writes on top of that. */
async function again<T>(write: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) try { return await write(); } catch (e) { if (tries > 3 || !conflict(e)) throw e; await new Promise((go) => setTimeout(go, 200 * tries)); }
}
/** Puts an entry back to what it was, only while it is as the change left it: `left` is that version, 0 when the change took it away. */
async function putBack<V>(room: Pick<CollabRoom<V, never>, "update" | "remove">, entry: string, left: number, was: V | undefined, what: string): Promise<void> {
  try { await (was === undefined ? room.remove(entry, { ifSeq: left }) : room.update(entry, was, { ifSeq: left })); } catch (e) { throw conflict(e) ? new Error(`The ${what} was changed since, so it stays.`) : e; }
}
const isCard = (e: CollabEntry<Value>): e is CollabEntry<TeamCard> => e.id !== HEAD;

/** A room for one thing to do in it, once it has answered. */
async function withRoom<T, V = Value>(id: string, place: string, name: string, work: (room: CollabRoom<V, never>) => Promise<T>, of = deckRoom(id), validate = deckProblem): Promise<T> {
  const away = () => new Error(`${name} cannot be reached right now. Try again in a moment.`);
  const room = await mini.collab.room<V, never>(of, { validate, presenceMs: 0 }).catch(() => { throw away(); });
  try {
    if (room.scope.key !== place) throw away();
    if (room.status !== "live") await new Promise<void>((done, fail) => {
      const t = setTimeout(() => fail(away()), ANSWER_MS);
      room.subscribe("status", ({ status }) => { if (status === "live") { clearTimeout(t); done(); } });
    });
    return await work(room);
  } finally { room.close(); }
}

/** Undefined in a personal workspace, and for someone whose access was removed. */
export function useTeamDecks(decks: readonly DeckRow[] | undefined, onScreen: string | undefined, onGone: (deck: DeckRow) => void): TeamDecks | undefined {
  const team = useTeam(), key = team?.key, me = team?.self?.id;
  const { room: index, rs, unopened } = useTeamRoom<Beside>(INDEX_ROOM, key, indexProblem);
  const [standing, setStanding] = useState<Record<string, Standing>>({});
  const onStanding = useCallback((deck: string, s: Standing | undefined) => setStanding((all) => {
    if (s) return { ...all, [deck]: s };
    const { [deck]: _left, ...rest } = all;
    return rest;
  }), []);
  if (!team || !key || !decks || rs.status === "access-removed") return undefined;

  const place = cleanWho(team.label.project ?? team.label.workspace), who = cleanWho(team.self?.name ?? "");
  const mayWrite = !!me && (index ? !rs.readOnly : team.capabilities.canWrite);
  const here = decks.filter((d) => d.team?.place === key), mine = new Set(here.map((d) => d.team?.id));
  /** Takes a deck off the list. One that stays there by mistake is taken off by whoever finds that it is gone. */
  const unlist = async (id: string) => { for (const e of [listEntry(id), liveEntry(id), planEntry(id), byEntry(id), askedEntry(id), openEntry(id), ownEntry(id)]) if (index?.get(e)) await index.remove(e).catch(() => {}); };
  /** Puts something about a deck beside it on the list, or takes it off. Answers with the way back; `what` is its name there. */
  const set = async (entry: string, id: string, name: string, value: { at: number } | { asked: number } | { open: number } | null, what = "deck") => {
    if (index?.status !== "live") throw new Error(`${place} cannot be reached right now. Try again in a moment.`);
    const was = index.get(entry)?.value;
    const made = await (value === null ? index.remove(entry) : index.update(entry, { name: index.get(listEntry(id))?.value.name ?? name, from: me ?? "", who, ...value }));
    return () => putBack(index, entry, made?.seq ?? 0, was, what);
  };
  /** Puts the cards of a round in its room, and the round itself last: whoever sees it has its cards. */
  const deal = (of: string, by: Head, cards: Question[]) => withRoom<void, RoundValue>(of, key, place, async (room) => {
    await room.batch(room.entries().filter((e) => e.id !== ROUND).map((e) => ({ op: "del", id: e.id })));
    await room.batch([...cards.map((q, n) => ({ op: "set" as const, id: questionEntry(n), value: q })), { op: "set", id: ROUND, value: { tag: cards[0]?.tag ?? "", ...by, cards: cards.length, n: -1, shown: false, over: false } }]);
  }, of, roundProblem);
  const listed = rs.entries.filter((e): e is typeof e & { value: Listed } => e.id.startsWith("d:"));
  const did = (id: string | undefined, words: string) => {
    const name = id && mayWrite ? index?.get(listEntry(id))?.value.name : undefined;
    if (id && name) mini.shared?.did(words, { key: id, title: name });
  };
  return {
    key, place, me: me ?? "", who, mayWrite, did,
    others: listed.flatMap((e) => (mine.has(e.id.slice(2)) ? [] : [{ id: e.id.slice(2), ...e.value }])).sort((a, b) => a.name.localeCompare(b.name)),
    ready: !!index && index.scope.key === key && rs.status === "live", unread: unopened || rs.status === "offline",
    of: (d) => (d.team?.place === key ? standing[d.id] : undefined),
    deckOf: (id) => here.find((d) => d.team?.id === id),
    rounds: rs.entries.filter((e): e is typeof e & { value: Live } => e.id.startsWith("r:") && Date.now() - (e.value as Live).at < ROUND_MS).map((e) => ({ id: e.id.slice(2), ...e.value })),
    plans: rs.entries.filter((e): e is typeof e & { value: Live } => e.id.startsWith("t:")).map((e) => ({ id: e.id.slice(2), ...e.value, name: index?.get(listEntry(e.id.slice(2)))?.value.name ?? e.value.name })).sort((a, b) => a.at - b.at),
    planRound: async (id, name, at) => {
      const back = await set(planEntry(id), id, name, at === null ? null : { at }, "time");
      if (at !== null) did(id, "set a time for a live round");
      return back;
    },
    dayFor: (id) => { const by = rs.entries.find((e) => e.id === byEntry(id))?.value as KnowBy | undefined; return by && by.day >= dayOf(Date.now()) ? by : undefined; },
    setDay: async (id, name, day) => {
      // Who knows it still does when the day moves. A day that is over took that with it.
      const put = (make: (now: KnowBy | undefined) => { day: number; known?: Knower[] } | null) => again(async () => {
        if (index?.status !== "live") throw new Error(`${place} cannot be reached right now. Try again in a moment.`);
        const entry = byEntry(id), e = index.get(entry), now = e?.value as KnowBy | undefined, next = make(now), ifSeq = e?.seq ?? 0;
        if (next) await index.update(entry, { name: index.get(listEntry(id))?.value.name ?? name, from: me ?? "", who, day: next.day, ...(next.known?.length ? { known: next.known } : {}) }, { ifSeq }); else if (e) await index.remove(entry, { ifSeq });
        return now;
      });
      const was = await put((now) => (day === null ? null : { day, ...(now && now.day >= dayOf(Date.now()) ? { known: now.known } : {}) }));
      if (day !== null) did(id, "set a day to know it by");
      // Who said since that they know it still does, and a day that a teammate set since stays.
      return async () => { await put((now) => {
        if ((now?.day ?? null) !== day) throw new Error("The day was changed since, so it stays.");
        return was ? { day: was.day, known: now ? now.known : was.known } : null;
      }); };
    },
    knowIt: async (id, on) => {
      const entry = byEntry(id);
      await again(async () => {
        const e = index?.get(entry), by = e?.value as KnowBy | undefined;
        if (index?.status !== "live" || !me) throw new Error(`${place} cannot be reached right now. Try again in a moment.`);
        if (!e || !by) throw new Error("That day was taken back.");
        const { known: were = [], ...rest } = by, others = were.filter((k) => k.from !== me), known = on ? [...others, { from: me, who }].slice(-KNOWERS_MAX) : others;
        await index.update(entry, { ...rest, ...(known.length ? { known } : {}) }, { ifSeq: e.seq });
      });
      if (on) did(id, "learned it");
    },
    askedOf: (id) => (rs.entries.find((e) => e.id === askedEntry(id))?.value as Asked | undefined)?.asked ?? 0,
    setAsked: async (id, name, n) => { await set(askedEntry(id), id, name, n ? { asked: n } : null); },
    openOf: (id) => (rs.entries.find((e) => e.id === openEntry(id))?.value as Open | undefined)?.open ?? 0,
    setOpen: async (id, name, n) => { await set(openEntry(id), id, name, n ? { open: n } : null); },
    startRound: async (deck, cards) => {
      const id = deck.team?.id, tag = cards[0]?.tag;
      if (!id || !tag || !index) return;
      const by = { name: index.get(listEntry(id))?.value.name ?? deck.name, from: me ?? "", who };
      await deal(roundRoom(id), by, cards);
      await index.update(liveEntry(id), { ...by, at: Date.now() });
      did(id, "started a live round");
      // The round that was planned for about now is this one.
      const plan = index.get(planEntry(id))?.value as Live | undefined;
      if (plan && plan.at - Date.now() < LATE_MS) await index.remove(planEntry(id)).catch(() => {});
    },
    ownRounds: rs.entries.filter((e): e is typeof e & { value: Own } => e.id.startsWith("o:") && (e.value as Own).day + AFTER_DAYS >= dayOf(Date.now()) && !!index?.get(listEntry(e.id.slice(2)))).map((e) => ({ id: e.id.slice(2), ...e.value, name: index?.get(listEntry(e.id.slice(2)))?.value.name ?? e.value.name })).sort((a, b) => a.day - b.day),
    startOwn: async (deck, cards, day) => {
      const id = deck.team?.id, tag = cards[0]?.tag;
      if (!id || !tag || index?.status !== "live") throw new Error(`${place} cannot be reached right now. Try again in a moment.`);
      const by = { name: index.get(listEntry(id))?.value.name ?? deck.name, from: me ?? "", who };
      await deal(ownRoom(id), by, cards);
      await index.update(ownEntry(id), { ...by, tag, day, cards: cards.length });
      did(id, "started a round to take any time");
    },
    changeOwn: async (id, day) => {
      const was = index?.get(ownEntry(id))?.value as Own | undefined;
      if (index?.status !== "live") throw new Error(`${place} cannot be reached right now. Try again in a moment.`);
      if (!was) throw new Error("That round is not there any more.");
      // What people answered stays in its room until the next one, so the way back has it all.
      const made = await (day === null ? index.remove(ownEntry(id)) : index.update(ownEntry(id), { ...was, day }));
      return () => putBack<Beside>(index, ownEntry(id), made?.seq ?? 0, was, "round");
    },
    endRound: async (id, clear) => {
      if (index?.get(liveEntry(id))) await index.remove(liveEntry(id)).catch(() => {});
      if (clear) await withRoom<void, RoundValue>(id, key, place, (room) => room.batch(room.entries().filter((e) => e.value.tag === clear).map((e) => ({ op: "del", id: e.id }))), roundRoom(id), roundProblem).catch(() => {});
    },
    bringBack: async (id, { card, front, back }) => {
      const inDeck = <T,>(work: (room: Room) => Promise<T>) => withRoom<T>(id, key, place, (room) => {
        if (!room.get(HEAD)) throw new Error("This deck is not shared any more.");
        return work(room);
      });
      // As the same card: everyone's copy still knows how well they knew it (team.ts, `past`).
      const made = await inDeck((room) => room.update(cardEntry(card), { front, back, who }, { ifSeq: 0 })).catch((e) => { if (conflict(e)) return undefined; throw e; });
      if (!made) return undefined;
      did(id, "put a card back");
      return () => inDeck((room) => putBack(room, cardEntry(card), made.seq, undefined, "card"));
    },
    share: async (deck) => {
      if (deck.cards > TEAM_CARDS_MAX) throw new Error(`A shared deck holds up to ${grouped(TEAM_CARDS_MAX)} cards, and this one has ${grouped(deck.cards)}.`);
      const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join("");
      await withRoom(id, key, place, async (room) => {
        await room.update(HEAD, { name: deck.name, from: me ?? "", who });
        await call("flashcards.team.link.v1", { deck: deck.id, name: deck.name, place: key, where: place, id }).catch(async (e) => { await room.remove(HEAD).catch(() => {}); throw e; });
      });
      // It is on the list a moment later, when its cards have gone there.
      mini.shared?.did("shared the deck", { key: id, title: deck.name });
    },
    add: (shared) => withRoom(shared.id, key, place, async (room) => {
      const head = room.get(HEAD)?.value as Head | undefined;
      if (!head) { if (mayWrite) await unlist(shared.id); throw new Error(`${shared.name} is not shared with ${place} any more.`); }
      return (await call("flashcards.team.link.v1", { name: head.name, place: key, where: place, id: shared.id })).deck;
    }),
    leave: async (deck) => { await call("flashcards.team.unlink.v1", { deck: deck.id }); },
    rejoin: async (deck) => { if (deck.team) await call("flashcards.team.link.v1", { deck: deck.id, name: deck.name, place: deck.team.place, where: deck.team.where, id: deck.team.id, again: true }); },
    stop: async (deck) => {
      const id = deck.team?.id;
      if (!id) return;
      stopping.add(id);
      await withRoom(id, key, place, async (room) => {
        // The head first: without it everyone's copy only loses its link, and no card is taken from anybody.
        await room.remove(HEAD);
        await call("flashcards.team.unlink.v1", { deck: deck.id });
        await unlist(id);
        // The deck, and the rounds of it: Mini lets go of their names in what it keeps for the team.
        for (const name of [id, roundKey(id), ownKey(id)]) mini.shared?.gone?.(name);
        await room.batch(room.entries().map((e) => ({ op: "del", id: e.id }))).catch(() => {});
        await withRoom<void, WayValue | Check | WantedValue>(id, key, place, (r) => r.batch(r.entries().map((e) => ({ op: "del", id: e.id }))), waysRoom(id), leftProblem).catch(() => {});
        await withRoom<void, RoundValue>(id, key, place, (r) => r.batch(r.entries().map((e) => ({ op: "del", id: e.id }))), ownRoom(id), roundProblem).catch(() => {});
        await withRoom<void, Was>(id, key, place, (r) => r.batch(r.entries().map((e) => ({ op: "del", id: e.id }))), earlierRoom(id), wasProblem).catch(() => {});
        await withRoom<void, RoundValue>(id, key, place, (r) => r.batch(r.entries().map((e) => ({ op: "del", id: e.id }))), roundRoom(id), roundProblem).catch(() => {});
      }).finally(() => stopping.delete(id));
    },
    following: [...here].sort((a, b) => Number(b.id === onScreen) - Number(a.id === onScreen)).slice(0, FOLLOW_MAX).map((deck) => ({ deck, place: key, me: me ?? "", who, index, onStanding, onGone })),
  };
}

export interface FollowProps {
  deck: DeckRow; place: string; me: string; who: string; index: CollabRoom<Beside, never> | undefined;
  onStanding: (deck: string, s: Standing | undefined) => void; onGone: (deck: DeckRow) => void;
}

/** Keeps one deck of the person's own and the workspace's the same. Draws nothing. */
export function Follow({ deck, place, me, who, index, onStanding, onGone }: FollowProps) {
  const id = deck.team?.id ?? "", edits = deck.team?.edits;
  const { room, rs, unopened } = useTeamRoom<Value>(deckRoom(id), place, deckProblem);
  const [unsent, setUnsent] = useState(false), [turn, setTurn] = useState(0), [here, setHere] = useState(0);
  const working = useRef(false), refused = useRef(""), told = useRef(false);
  /** The entries the worker has had, by the number of their last change. */
  const had = useRef<{ room?: Room; seqs: Map<string, number> }>({ seqs: new Map() });
  /** What this page wrote of each card last. */
  const wrote = useRef(new Map<string, string>());
  const latest = useRef({ entries: rs.entries, edits });
  latest.current = { entries: rs.entries, edits };

  useEffect(() => {
    const again = () => { refused.current = ""; setTurn((n) => n + 1); };
    const offs = [mini.on("hello", again), mini.on("visibility", (v: boolean) => { if (v) again(); })];
    return () => { for (const off of offs) off(); onStanding(deck.id, undefined); };
  }, []);

  /** Keeps what cards said before the person changed them or took them out (earlier.ts). One at a time: the next one builds on it. Not
   *  kept is not told: the change itself is done, and there is nothing for them to do about it. */
  const kept = useRef(Promise.resolve());
  function remember(cards: { id: string; gone: boolean; was: TeamCard & { fresh: boolean }; from: string; who: string }[]): void {
    if (!cards.length) return;
    const today = dayOf(Date.now());
    kept.current = kept.current.then(() => withRoom<void, Was>(id, place, "", async (r) => {
      const ops = cards.flatMap(({ id: card, gone, was, ...by }) => {
        const next = keep(r.get(wasEntry(card))?.value, was, by, today, gone);
        return next ? [{ op: "set" as const, id: wasEntry(card), value: next }] : [];
      });
      if (ops.length) await r.batch([...spent(r.entries(), today).map((e) => ({ op: "del" as const, id: e })), ...ops]);
    }, earlierRoom(id), wasProblem)).catch(() => {});
  }

  /** Sends the worker what is new, writes what it answers. True when there is nothing left to do. */
  async function bring(room: Room, head: Head): Promise<void> {
    if (had.current.room !== room) had.current = { room, seqs: new Map() };
    // By their ids, which is as they were added (worker.ts).
    const { seqs } = had.current, cards = room.entries().filter(isCard).sort((a, b) => (a.id < b.id ? -1 : 1)), fresh = cards.filter((e) => !e.pending && seqs.get(e.id) !== e.seq);
    const ids = cards.map((e) => e.id.slice(2)), part = (i: number) => fresh.slice(i, i + PART).map((e) => ({ id: e.id.slice(2), front: e.value.front, back: e.value.back, ...(e.by === me ? { mine: true, ...(wrote.current.get(e.id) === saying(e.value) ? { sent: true } : {}) } : {}) }));
    const write = !room.readOnly;
    let out: Outgoing | undefined;
    for (let i = 0; !out; i += PART) {
      const last = i + PART >= fresh.length, theirs = new Map(fresh.slice(i, i + PART).map((e) => [e.id, e]));
      const answer = await call("flashcards.team.sync.v1", { deck: deck.id, id, cards: part(i), ...(last ? { all: { ids, name: head.name } } : {}), write });
      // Somebody else changed the same card first, and their words stand: the person's own can still be brought back.
      if (!room.readOnly) remember((answer.lost ?? []).flatMap(({ id: card, front, back }) => { const e = theirs.get(cardEntry(card)); return e ? [{ id: card, gone: false, was: { front, back, who, fresh: false }, from: e.by, who: e.value.who }] : []; }));
      if (last) out = answer;
    }
    for (const e of fresh) seqs.set(e.id, e.seq);
    setHere(out.here);
    const says = (c: { id: string; front: string; back: string }) => { const v = room.get(cardEntry(c.id))?.value as TeamCard | undefined; return v?.front === c.front && v.back === c.back; };
    const ops = [
      ...out.set.filter((c) => !says(c)).map((c) => ({ op: "set" as const, id: cardEntry(c.id), value: { front: c.front, back: c.back, who }, ifSeq: room.get(cardEntry(c.id))?.seq ?? 0 })),
      ...out.del.filter((c) => room.get(cardEntry(c))).map((c) => ({ op: "del" as const, id: cardEntry(c) })),
      ...(out.name && out.name !== head.name ? [{ op: "set" as const, id: HEAD, value: { ...head, name: out.name } }] : []),
    ];
    if (!ops.length) {
      setUnsent(false);
      const listed = { ...head, cards: cards.length };
      if (write && index && !index.readOnly && index.scope.key === place && index.status === "live" && !same(index.get(listEntry(id))?.value as Listed | undefined, listed)) await index.update(listEntry(id), listed).catch(() => {});
      return;
    }
    const asked = JSON.stringify(ops);
    if (asked === refused.current) return;
    const before = ops.flatMap((o) => { const was = o.id === HEAD ? undefined : room.get(o.id); return was && isCard(was) ? [{ id: o.id.slice(2), gone: o.op === "del", was: { ...was.value, fresh: was.by === me && dayOf(was.at) === dayOf(Date.now()) }, from: me, who }] : []; });
    for (const o of ops) if (o.op === "set" && o.id !== HEAD) wrote.current.set(o.id, saying(o.value as TeamCard));
    await room.batch(ops).then(() => { setUnsent(false); remember(before); }, () => { refused.current = asked; setUnsent(true); });
  }

  useEffect(() => {
    if (!room || room.scope.key !== place || rs.status !== "live" || working.current || told.current) return;
    const head = room.get(HEAD)?.value as Head | undefined;
    if (!head) { if (!stopping.has(id)) { told.current = true; onGone(deck); } return; }
    const from = latest.current;
    working.current = true;
    bring(room, head).catch(() => setUnsent(true)).finally(() => {
      working.current = false;
      if (latest.current.entries !== from.entries || latest.current.edits !== from.edits) setTurn((n) => n + 1);
    });
  }, [room, rs.entries, rs.status, rs.readOnly, edits, turn, index]);

  // The person said yes to a day that has been changed or taken back since: they are asked again.
  const by = deck.team?.by, day = (index?.get(byEntry(id))?.value as KnowBy | undefined)?.day, known = index?.scope.key === place && index.status === "live";
  useEffect(() => { if (known && by !== undefined && by !== day) call("flashcards.team.pace.v1", { deck: deck.id }).catch(() => {}); }, [known, by, day]);

  const mine = (room?.get(HEAD)?.value as Head | undefined)?.from === me;
  const behind = unopened || unsent || rs.status === "offline";
  useEffect(() => {
    if (!room && !unopened) return;
    onStanding(deck.id, { behind, here, mine, who: (card) => { const e = room?.get(cardEntry(card)); return e && isCard(e) && e.by !== me ? e.value.who : undefined; } });
  }, [room, unopened, behind, here, mine, me]);
  return null;
}
