// Puts an hour on the person's Schedule, brings it up to date and takes it back (onSchedule.ts has the rules and the words).
// Schedule is asked where the events are when Today opens and when the person comes back to it, never on a timer. Without a
// Schedule that can do all of it nothing is offered and nothing is said.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Row } from "../core";
import type { MoreItem } from "../MoreMenu";
import {
  CREATE_EVENT, createInput, keptLinks, type Link, LINKS_KEY, type Links, messageOf, NEEDED, NOT_ADDED, NOT_TAKEN, offerFor, openDay, placedWords,
  PUT_EVENTS, putInput, readCreated, readLinks, settled, type Slot, slotOf, stillThere, toAsk, UNDO_EVENT, whenWords,
} from "./onSchedule";
import { WAITS, whyNot, write } from "../write";
import { ask, miniSources } from "./sources";
import { dayOf } from "../todayGlanceModel";

/** A way back that is not one of Capital's own actions: what it came to, in words. */
export type TakeBack = () => Promise<{ done: boolean; words: string }>;
export type Offered = (text: string, back?: TakeBack) => void;

const NONE: Links = {};
const ADDING = "Putting it on your schedule…";
/** One of Schedule's actions that changes something. Its answer, or a sentence for why there is none. */
async function change(action: string, input: object, not: string, failed: string, onWait: () => void): Promise<{ out: unknown } | { words: string }> {
  try { return { out: await write(action, input, onWait) }; } catch (e) { return { words: whyNot(e, not, failed) }; }
}

export function useOnSchedule({ hours, lookedAt, now, offer }: { hours: Row[]; lookedAt: number; now: Date; /** Says what was done, with its Undo. */ offer: Offered }) {
  const workspace = mini.context?.workspace;
  const [links, setLinks] = useState<Links>(NONE), [can, setCan] = useState(false), [note, setNote] = useState("");
  const latest = useRef({ hours, links }), working = useRef(false), live = useRef(true);
  latest.current = { hours, links };
  const here = () => mini.context?.workspace === workspace;

  const keep = async (change: (was: Links) => Links) => {
    // Read again first: another window of Capital may have put an hour there.
    let was = latest.current.links;
    try { was = readLinks(await mini.kv.get(LINKS_KEY, workspace), Date.now()); } catch { /* what is known here */ }
    const next = change(was);
    if (live.current && here()) { latest.current.links = next; setLinks(next); }
    if (next !== was) try { await mini.kv.set(LINKS_KEY, keptLinks(next), workspace); } catch { /* Schedule is asked again at the next look */ }
  };
  const loaded = hours.length > 0;
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (!loaded) return;
    let current = true;
    void (async () => {
      const ids = await miniSources.actions();
      const able = NEEDED.every((id) => ids?.has(id));
      if (!current || !here()) return;
      setCan(able);
      if (!able) return;
      const asked = toAsk(latest.current.hours, Date.now());
      const answer = asked.length ? await ask(miniSources, PUT_EVENTS, putInput(asked.map((h) => h.id))) : null;
      if (current && here() && !working.current) await keep((was) => settled(was, asked, answer, Date.now()));
    })();
    return () => { current = false; };
  }, [workspace, lookedAt, loaded]);

  const waits = () => { if (live.current && here()) setNote(WAITS); };
  const create = async (id: string, s: Slot): Promise<Link | string> => {
    const r = await change(CREATE_EVENT, createInput(id, s), "That hour was not put on your schedule.", NOT_ADDED, waits);
    return "words" in r ? r.words : readCreated(r.out, s) ?? messageOf(r.out, NOT_ADDED);
  };
  /** Takes an event back: "" when it went, else why not. */
  const remove = async (l: Link): Promise<string> => {
    const r = await change(UNDO_EVENT, { id: l.eventId, version: l.version ?? -1 }, "It is still on your schedule.", NOT_TAKEN, waits);
    return "words" in r ? r.words : (r.out as { removed?: unknown } | null)?.removed === true ? "" : messageOf(r.out, NOT_TAKEN);
  };
  const forget = (id: string) => keep((was) => { const { [id]: _gone, ...rest } = was; return rest; });
  /**
   * An hour's event at another time or with other words. The new one is made before the old one goes, so nothing is lost when
   * Schedule stops halfway; an old one that was changed there since stays, and the new one is taken back.
   */
  const swap = async (id: string, from: Link, to: Slot): Promise<Link | string> => {
    const made = await create(id, to);
    if (typeof made === "string") return made;
    const why = await remove(from);
    if (why && stillThere(await ask(miniSources, PUT_EVENTS, putInput([id])), id, from.eventId)) {
      if (made.version !== undefined) await remove(made);
      return why;
    }
    return made;
  };
  /** One change at a time; a second press while it runs does nothing. */
  const run = async (words: string, what: () => Promise<string>) => {
    if (working.current) return;
    working.current = true;
    setNote(words);
    let said = NOT_ADDED;
    try { said = await what(); } catch { /* said */ }
    working.current = false;
    if (live.current && here()) setNote(said);
  };
  const back = (what: () => Promise<{ done: boolean; words: string }>): TakeBack => async () => {
    if (working.current || !here()) return { done: false, words: NOT_TAKEN };
    working.current = true;
    try { return await what(); } catch { return { done: false, words: NOT_TAKEN }; } finally { working.current = false; if (live.current && here()) setNote((was) => (was === WAITS ? "" : was)); }
  };
  const today = dayOf(now);
  const put = (h: Row, s: Slot) => run(ADDING, async () => {
    const made = await create(h.id, s);
    if (typeof made === "string") return made;
    await keep((was) => ({ ...was, [h.id]: made }));
    if (here()) offer(`On your schedule ${whenWords(s.start, today)}`, made.version === undefined ? undefined : back(async () => {
      const why = await remove(made);
      if (why) return { done: false, words: why };
      await forget(h.id);
      return { done: true, words: "Taken off your schedule." };
    }));
    return "";
  });
  const update = (h: Row, was: Link, s: Slot) => run(ADDING, async () => {
    const made = await swap(h.id, was, s);
    if (typeof made === "string") return made;
    await keep((all) => ({ ...all, [h.id]: made }));
    if (here()) offer(`On your schedule ${whenWords(s.start, today)}`, back(async () => {
      const old = await swap(h.id, made, { title: was.title, start: was.start });
      if (typeof old === "string") return { done: false, words: old };
      await keep((all) => ({ ...all, [h.id]: old }));
      return { done: true, words: "Your schedule is as it was." };
    }));
    return "";
  });
  const show = (day: string) => mini.ui.openView(openDay(day, Date.now()));

  return {
    /** The events that are hours of the plan themselves. */
    links,
    /** What is happening, or why it did not work; "" for nothing. */
    note, clearNote: () => setNote(""),
    /** Opens Schedule at a day. */
    show,
    /** "On your schedule" beside an hour that is. */
    placed: (h: Row): string => placedWords(h, links[h.id], today),
    /** It is on the schedule and still to come. */
    ahead: (h: Row): boolean => (links[h.id]?.start ?? 0) > now.getTime(),
    /** The hour's row in its menu, if any. */
    items(h: Row): MoreItem[] {
      const link = links[h.id], at = Date.now(), kind = can ? offerFor(h, link, at) : null, slot = slotOf(h, at);
      if (kind === "open" && link) return [{ label: "Open in Schedule", onSelect: () => show(dayOf(new Date(link.start))) }];
      if (!slot || !kind) return [];
      return [link ? { label: "Update on my schedule", sub: slot.start === link.start ? "Gives it the new name" : `Moves it to ${whenWords(slot.start, today)}`, onSelect: () => void update(h, link, slot) }
        : { label: "Put on my schedule", sub: "Goes to Schedule. Only you see it there.", onSelect: () => void put(h, slot) }];
    },
  };
}
