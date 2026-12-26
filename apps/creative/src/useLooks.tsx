// Ask for a look, wired to a session (askLook.ts): asking, answering, taking an ask back, and going from one thing to look at to the
// next. The session hands all of it down in one context, as it does the answers, so a card takes one line to show its asks and a
// vote redraws none of them.
//
// Asking and answering go now or not at all: they need the connection, and what was typed stays when they fail. An ask is written
// only where none is waiting, and an answer only onto the ask as it is now, so somebody who takes theirs back at the same moment is
// told what happened and nobody's words are written over.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CollabScope } from "@mini/types";
import { mini } from "@mini/sdk";
import { motionLevel } from "@mini/kit";
import { AskDialog, LooksContext, type LooksBoard } from "./CardLooks";
import { readPeople } from "./CardTask";
import { inPlace, LIST_PEOPLE, taskPlace } from "./cardTasks";
import type { Landing } from "./landing";
import { tellLook, type LookNews } from "./lookNotice";
import { already, lookId, looksOf, NO_LOOKS, WHOLE, type AskLook, type LookView, type Looks } from "./askLook";
import { oneLine, type Entry, type Item, type Person } from "./model";
import { explain, type Room } from "./rooms";
import type { Removed } from "./undo";

export const LooksProvider = LooksContext.Provider;
const PEOPLE_MS = 15_000;
export const LOOK_LOST = "You are not asked to look at this any more, so your words were not sent. Copy them if you still need them.";
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
const isLook = (e: { value: Item } | undefined): e is { value: AskLook; seq: number; id: string; at: number } => e?.value.t === "asklook";

export interface UseLooks {
  room: Room<Item> | null;
  /** The board as this person reads it: cards face down in a writing round are left out. */
  entries: readonly Entry<Item>[];
  /** Everything in the room, once `ready`. */
  all: readonly Entry<Item>[]; ready: boolean;
  me: Person; readonly: boolean;
  /** As the list has it: the inbox names it. */ session: { id: string; title: string };
  /** Where words not sent yet are kept, and the key of an ask's in it. */
  unsent?: Map<string, string>; keyOf: (look: string) => string;
  track: <T>(p: Promise<T>) => Promise<T>;
  failed: (what: string, of?: string) => (e: unknown) => void;
  offerUndo: (room: Room<Item>, removed: Removed<Item>) => () => boolean;
  dropUndo: () => void;
  said: (text: string) => void;
  lost: (id: string, text: string, reason: string) => void;
  /** Gives a card the keyboard. */
  focus: (card: string) => void;
}

/** `value` for `LooksProvider`, the dialog that asks, and the card to bring into sight next. */
export function useLooks(o: UseLooks): { value: LooksBoard; dialog: preact.ComponentChild; to: Landing | null } {
  const now = useRef(o);
  now.current = o;
  const last = useRef<Looks>(NO_LOOKS);
  const looks = useMemo(() => looksOf(o.entries, o.me.id, last.current), [o.entries, o.me.id]);
  last.current = looks;
  // Asking is for a session a team shares: in a personal one there is nobody to ask.
  const scope = o.room?.scope as CollabScope | undefined;
  const place = useMemo(() => { const at = taskPlace(scope); return at?.context ? at : undefined; }, [scope?.key, scope?.account]), team = !!place;
  const own = useRef(new Map<string, string>());
  const store = () => now.current.unsent ?? own.current;
  const [just, setJust] = useState<string | null>(null);
  const [to, setTo] = useState<Landing | null>(null);
  const [asking, setAsking] = useState<{ card: string | null; about: string; room: Room<Item> } | null>(null);

  // The ask was taken back, or its card deleted, while this person was writing: the words come back to copy, once.
  useEffect(() => {
    if (!o.ready) return;
    const at = o.keyOf(""), words = store(), ids = new Set(o.all.map((e) => e.id));
    for (const [key, text] of [...words]) {
      const look = key.startsWith(at) ? key.slice(at.length) : null;
      if (look === null || ids.has(look)) continue;
      words.delete(key);
      if (text.trim() !== "") o.lost(`look-${look}`, text, LOOK_LOST);
    }
  }, [o.all, o.ready]);

  // An ask to this person, or an answer to theirs, that comes while they are here is said once. What was there already is not news.
  const heard = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!o.ready) { heard.current = null; return; }
    const before = heard.current, is = new Set<string>();
    let asked = "", answered = "";
    for (const list of looks.on.values()) for (const { id, value: v } of list) {
      const key = `${id} ${v.at} ${v.answer?.at ?? ""} ${v.answer?.change ?? ""}`;
      is.add(key);
      if (!before || before.has(key)) continue;
      if (v.to.id === o.me.id && v.by.id !== o.me.id && !v.answer) asked = `${v.by.name} asked you to look at ${v.card ? `“${aboutOf(v.card)}”` : "this session"}`;
      if (v.by.id === o.me.id && v.to.id !== o.me.id && v.answer) answered = `${v.to.name}: ${v.answer.change ? oneLine(v.answer.change) : "looks good"}`;
    }
    heard.current = is;
    if (asked) { o.said(asked); try { mini.ui.toast(asked); } catch { /* not hosted */ } } else if (answered) o.said(answered);
  }, [looks, o.ready]);

  const aboutOf = (card: string): string => { const c = now.current.all.find((e) => e.id === card)?.value; return c?.t === "card" ? oneLine(c.text, 60) : ""; };
  const open = useCallback((card: string | null) => {
    const { room, readonly } = now.current;
    if (!room || readonly || (card !== null && room.get(card)?.value.t !== "card")) return;
    setAsking({ card, about: card === null ? "" : aboutOf(card), room });
  }, []);

  /** After the room has it. The ask and the answer stand also when this is refused, so what is said is only that the inbox has nothing. */
  const tell = useCallback(async (room: Room<Item>, news: LookNews) => {
    if (await tellLook(news, now.current.session, room.scope as CollabScope)) return;
    const words = `${news.to.name} sees this in Creative. It could not be sent to their inbox.`;
    if (now.current.room === room) now.current.said(words);
    try { mini.ui.toast(words); } catch { /* not hosted */ }
  }, []);

  const ask = async (who: Person, note: string): Promise<string | null> => {
    const { room, me, track } = now.current, card = asking?.card ?? null, words = note.trim();
    const no = (why: string) => `${who.name} was not asked: ${why}`;
    if (!room || room !== asking?.room || room.readOnly) return no("you can only view this session now.");
    if (room.status !== "live") return no("you are offline. Try again when you are back online.");
    if (card !== null && room.get(card)?.value.t !== "card") return no("the card is not on the board any more.");
    const id = lookId(card, who.id), there = room.get(id);
    if (isLook(there) && !there.value.answer) return already(there.value, me.id);
    const value: AskLook = { t: "asklook", ...(card !== null ? { card } : {}), to: { id: who.id, name: who.name }, ...(words ? { note: words } : {}), by: { id: me.id, name: me.name }, at: Date.now() };
    try {
      const saved = await track(room.update(id, value, { ifSeq: there?.seq ?? 0 }));
      // Kept on this device only, so nobody can see it: it is not an ask yet.
      if (saved?.pending) { await room.remove(id).catch(() => {}); return no("the connection was lost. Try again when you are back online."); }
    } catch (e) {
      const theirs = room.get(id);
      return isLook(theirs) && !theirs.value.answer ? already(theirs.value, me.id) : no(explain(e));
    }
    if (now.current.room === room) now.current.said(`Asked ${who.name} to look`);
    void tell(room, { asks: true, to: value.to, about: card === null ? "session" : "card", note: words });
    return null;
  };

  const answer = useCallback(async (look: string, change: string | null): Promise<string | null> => {
    const { room, me, track, said } = now.current, no = (why: string) => `Your answer was not sent: ${why}`;
    for (let tries = 0; ; tries++) {
      if (!room || room.readOnly) return no("you can only view this session now.");
      if (room.status !== "live") return no("you are offline. Try again when you are back online.");
      const cur = room.get(look);
      if (!isLook(cur) || cur.value.to.id !== me.id) return no("you are not asked to look at this any more.");
      try {
        await track(room.update(look, { ...cur.value, answer: { at: Date.now(), ...(change ? { change } : {}) } }, { ifSeq: cur.seq }));
        void tell(room, { asks: false, to: cur.value.by, about: cur.value.card ? "card" : "session", change });
        break;
      }
      // Asked again, or answered in another window of theirs, a moment ago: the answer goes onto the ask as it is now.
      catch (e) { if (codeOf(e) !== "collab_conflict" || tries > 1) return no(explain(e)); }
    }
    if (now.current.room === room) { setJust(look); said(change ? `Answered ${oneLine(change, 40)}` : "Answered: looks good"); }
    return null;
  }, []);

  const takeBack = useCallback((v: LookView) => {
    const { room, track, failed, offerUndo, dropUndo } = now.current, cur = room?.get(v.id);
    if (!room || room.readOnly || !isLook(cur)) return;
    const { card, to: who, answer: had } = cur.value;
    const offered = offerUndo(room, {
      text: had ? `${who.name}'s answer removed` : `${who.name} is not asked any more`, items: [],
      restore: async () => {
        // Asked again meanwhile, or the card is gone: there is nothing to put back.
        if (room.get(v.id) !== undefined || (card !== undefined && room.get(card) === undefined)) return false;
        await room.update(v.id, cur.value, { ifSeq: 0 });
        return true;
      },
    });
    track(room.remove(v.id, { ifSeq: cur.seq })).catch((e: unknown) => {
      if (offered()) dropUndo();
      failed(had ? "The answer was not removed" : "The ask was not taken back", v.id)(codeOf(e) === "collab_conflict" ? new Error("they answered at the same moment. Look at what they said.") : e);
    });
    if (card !== undefined) setTimeout(() => now.current.focus(card), 0);
  }, []);

  const go = useCallback((v: LookView) => {
    setJust(null);
    // The keyboard goes along: the card takes it when nothing else has it (WaitingLine.tsx useLanding).
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (v.value.card !== undefined) { setTo({ card: v.value.card }); return; }
    const el = document.querySelector<HTMLElement>("[data-look-whole]");
    el?.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    el?.focus({ preventScroll: true });
  }, []);
  // Words not sent yet stay with the session until they are sent or cancelled, also when the card moves lane.
  const kept = useCallback((look: string) => store().get(now.current.keyOf(look)), []);
  const keep = useCallback((look: string, text: string | null) => {
    if (text === null || text.trim() === "") store().delete(now.current.keyOf(look)); else store().set(now.current.keyOf(look), text);
  }, []);

  const value = useMemo<LooksBoard>(() => ({
    looks, me: o.me.id, readonly: o.readonly, just, answer, takeBack, go, kept, keep, ask: team && !o.readonly ? open : null,
  }), [looks, o.me.id, o.readonly, just, team]);

  const close = () => { const card = asking?.card; setAsking(null); if (card) setTimeout(() => now.current.focus(card), 0); };
  const people = async () => {
    if (!place) throw new Error("No team.");
    const list = readPeople(await mini.call<unknown>(LIST_PEOPLE, {}, { ...inPlace(place), timeoutMs: PEOPLE_MS }));
    if (!list) throw new Error("No list of people.");
    return list;
  };
  const dialog = asking && asking.room === o.room && place ? (
    <AskDialog key={asking.card ?? WHOLE} about={asking.card === null ? null : asking.about} me={o.me.id} people={people}
      asked={o.all.filter((e): e is LookView => e.value.t === "asklook" && (e.value.card ?? null) === asking.card)}
      gone={asking.card !== null && o.ready && !o.all.some((e) => e.id === asking.card)} readonly={o.readonly} ask={ask} onClose={close} />
  ) : null;
  return { value, dialog, to };
}
