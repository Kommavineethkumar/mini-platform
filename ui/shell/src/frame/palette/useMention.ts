// The launcher's side of "@" (mention.ts): what is in the question, which "@" is being typed, what is offered for it, and the
// keys. The apps are asked by the search the launcher has (state/crossSearch.ts), for the letters after "@" only.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import { currentHits, searchWorkspace, type CrossHit } from "../../state/crossSearch";
import { dispatchPalettePayload } from "../../state/desktopBridge";
import { hitOf, openedIn, openedList } from "../../state/openedLately";
import type { PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { ASK_ID, MENTIONS_MAX, MENTION_KINDS, MENTION_LETTERS, askRow, heldIn, labelFor, mentionAll, mentionAllSaid, nameOf, offerRow, offered, offeredOf, putIn, spansOf, takeOff, takeOut, tokenAt, type Edit, type Mention } from "./mention";
import { namesIn, placeSuggested, suggestRow, suggestedAt, thingNamed } from "./namedThing";
import { mentionPayload, openWith, readMentions } from "./mentionRun";

const NONE: Mention[] = [], WAIT_MS = 180;
export const READING = "Reading what you added…";

export interface MentionOptions {
  /** Off where something else says what the field is for: another tab, one place, a pasted line, a locked Mini, no Agent. */
  on: boolean;
  standalone: boolean;
  q: string; setQ: (q: string) => void;
  field: RefObject<HTMLInputElement>;
  actions: readonly ActionInfo[]; workspace: string; context?: Context;
  /** Changes when the launcher is shown again: nothing is left of the last question. */
  opening: number;
  make: (hits: readonly CrossHit[]) => PaletteItem[];
  say: (text: string) => void;
}
export interface MentionDeps { close: () => void; /** The floating launcher's message is too big, which it says itself. */ tooLong: (p: Record<string, unknown>) => boolean }

export function useMention(o: MentionOptions) {
  const [picked, setPicked] = useState<Mention[]>(NONE);
  const [at, setAt] = useState<{ text: string; caret: number } | null>(null);
  const [found, setFound] = useState<{ workspace: string; hits: CrossHit[] }>({ workspace: "", hits: [] });
  /** Where an "@" stands that the person closed the list of. */
  const [left, setLeft] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const caret = useRef<number | null>(null);
  const asking = useRef(0);
  const here = `${o.workspace} ${o.opening}`;
  const drop = () => { asking.current++; setPicked(NONE); setFound({ workspace: "", hits: [] }); setLeft(null); setNote(""); };
  useEffect(() => drop, []);
  useEffect(drop, [here]);
  useEffect(() => { asking.current++; setNote(""); }, [o.on]);

  // The caret is read where the words change or the caret moves, so an "@" in the middle of a sentence counts too.
  useEffect(() => {
    const el = o.field.current;
    if (!el) return;
    const look = (e: Event) => { if (!(e as InputEvent).isComposing) setAt({ text: el.value, caret: el.selectionStart === el.selectionEnd ? el.selectionStart ?? 0 : -1 }); };
    const moved = (e: Event) => { if (e.type === "click" || /^(Arrow(Left|Right)|Home|End)$/.test((e as KeyboardEvent).key)) look(e); };
    el.addEventListener("input", look); el.addEventListener("compositionend", look); el.addEventListener("keyup", moved); el.addEventListener("click", moved);
    return () => { el.removeEventListener("input", look); el.removeEventListener("compositionend", look); el.removeEventListener("keyup", moved); el.removeEventListener("click", moved); };
  }, [o.field.current]);
  useLayoutEffect(() => {
    if (caret.current === null) return;
    o.field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [o.q]);
  useEffect(() => { asking.current++; setNote(""); }, [o.q]);

  const held = useMemo(() => (o.on && picked.length ? heldIn(o.q, picked) : NONE), [o.on, o.q, picked]);
  const typing = o.on && at && at.text === o.q && at.caret > 0 ? tokenAt(o.q, at.caret, picked) : null;
  const token = typing && typing.start !== left ? typing : null;
  useEffect(() => { if (left !== null && typing?.start !== left) setLeft(null); }, [typing?.start, left]);
  const full = held.length >= MENTIONS_MAX;
  const words = token && !full ? token.query.trim() : "";
  useEffect(() => {
    if (words.length < MENTION_LETTERS || !o.actions.length) return;
    let live = true;
    const take = (r: { workspace: string; hits: CrossHit[] }) => { if (live) setFound(r); };
    const t = setTimeout(() => { void searchWorkspace(words, o.actions, api.invoke, o.context, MENTION_KINDS, take).then(take); }, WAIT_MS);
    return () => { live = false; clearTimeout(t); };
  }, [words, o.actions, here]);
  const lately = openedList.value;
  const rows = useMemo(() => {
    if (!token || full) return [];
    const mine = openedIn(lately, o.workspace).map(hitOf);
    return o.make(offered(token.query, [...mine, ...(words.length < MENTION_LETTERS ? [] : currentHits(found, o.workspace))], held, o.actions)).map(offerRow);
  }, [token?.query, token?.start, full, found, lately, held, o.actions, o.workspace]);
  const offering = rows.length > 0;
  // A thing called exactly what the question names, without "@" (namedThing.ts): one row to add it, which nobody has to press.
  const names = useMemo(() => (o.on && !token && !held.length ? namesIn(o.q) : []), [o.on, o.q, !!token, held]);
  const wanted = names.at(-1)?.name ?? "";
  const [called, setCalled] = useState<{ workspace: string; hits: CrossHit[] }>({ workspace: "", hits: [] });
  useEffect(() => { setCalled({ workspace: "", hits: [] }); }, [here]);
  useEffect(() => {
    if (!wanted || !o.actions.length) return;
    let live = true;
    const t = setTimeout(() => { void searchWorkspace(wanted, o.actions, api.invoke, o.context, MENTION_KINDS).then((r) => { if (live) setCalled(r); }); }, WAIT_MS);
    return () => { live = false; clearTimeout(t); };
  }, [wanted, o.actions, here]);
  const suggested = useMemo(() => {
    const s = names.length ? thingNamed(names, [...openedIn(lately, o.workspace).map(hitOf), ...currentHits(called, o.workspace)], o.actions) : null;
    const row = s ? o.make([s.hit])[0] : undefined;
    return s && row ? suggestRow(row, s) : null;
  }, [names, called, lately, o.actions, o.workspace]);

  const write = (e: Edit) => {
    setAt({ text: e.text, caret: e.caret });
    if (e.text === o.q) o.field.current?.setSelectionRange(e.caret, e.caret); else { caret.current = e.caret; o.setQ(e.text); }
    o.field.current?.focus();
  };
  /** Add an offered row to the question. True when it was one. */
  const add = (it: PaletteItem | undefined): boolean => {
    const hit = offeredOf(it);
    if (!hit) return false;
    const at = suggestedAt(it) ?? token;
    if (!at) return true;
    const label = labelFor(hit, held);
    setPicked([...held, { hit, label }]);
    write(putIn(o.q, at, label));
    o.say(`Added ${label.slice(1)} to your question.`);
    return true;
  };
  /** Several picked things into a new question, in place of the words they were found by. False when none of them can go. */
  const addAll = (hits: readonly CrossHit[], notice: (text: string) => void): boolean => {
    const r = mentionAll(hits, o.actions), left = mentionAllSaid(r);
    if (!r.held.length) return false;
    setPicked(r.held);
    write({ text: r.text, caret: r.text.length });
    o.say(`${r.held.length} ${r.held.length === 1 ? "thing is" : "things are"} in your question. Type what you want to know.`);
    if (left) notice(left);
    return true;
  };
  const off = (m: Mention) => { const text = takeOff(o.q, m, picked); write({ text, caret: text.length }); o.say(`Took ${nameOf(m)} off your question.`); };

  /** Ask the Agent with what is in the question. False when nothing is, so the plain ask goes on. The launcher stays, with the
   *  question in it, until everything was read: a thing that cannot be sent is then a sentence and not a lost question. */
  const ask = (d: MentionDeps): boolean => {
    if (!held.length) return false;
    if (note === READING) return true;
    const mine = ++asking.current, text = o.q;
    setNote(READING);
    void readMentions(held, o.actions).then((r) => {
      if (mine !== asking.current) return;
      setNote(r.ok ? "" : r.message);
      if (!r.ok) return;
      const payload = o.standalone ? mentionPayload(text, held) : null;
      if (payload && d.tooLong(payload)) return;
      d.close();
      if (payload) dispatchPalettePayload(payload); else openWith(text, held, r.given);
    }, () => { if (mine === asking.current) setNote("Mini could not read what you added. Nothing was sent."); });
    return true;
  };

  return {
    held, off, add, addAll, ask,
    /** What the launcher shows is about "@" now: things to add, or the ways to ask with what was added. */
    on: offering || held.length > 0,
    offering,
    /** Said under the field: what is being read, or why nothing was sent. */
    note: note || (token && full ? `At most ${MENTIONS_MAX} things go with one question.` : ""),
    place: (groups: PaletteGroup[], answer: readonly PaletteItem[]): PaletteGroup[] => (offering ? [{ kind: "view", key: "mention", title: "Add to your question", items: rows }]
      : held.length ? [{ kind: "agent", key: "mention:ask", title: "Ask with what you added", items: [askRow(o.q, held), ...answer] }] : placeSuggested(groups, suggested)),
    verb: (it: PaletteItem | undefined): string | null => (offeredOf(it) ? "add" : it?.id === ASK_ID ? "ask" : null),
    /** Escape puts the list away and leaves the words as they are. */
    leave: (): boolean => { if (!offering || !token) return false; setLeft(token.start); return true; },
    /** Tab adds the selected row as Return does; Backspace right after a name takes the whole of it off. True when it was one. */
    key: (e: KeyboardEvent, field: HTMLInputElement | null, cur: PaletteItem | undefined): boolean => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
      const stop = () => { e.preventDefault(); e.stopPropagation(); return true; };
      if (offering && e.key === "Tab" && offeredOf(cur)) { add(cur); return stop(); }
      if (e.key !== "Backspace" || !held.length || !field || field.selectionStart !== field.selectionEnd) return false;
      const s = spansOf(o.q, picked).find((x) => x.end === field.selectionStart);
      if (!s) return false;
      write(takeOut(o.q, s));
      o.say(`Took ${nameOf(s.mention)} off your question.`);
      return stop();
    },
  };
}
export type MentionState = ReturnType<typeof useMention>;
