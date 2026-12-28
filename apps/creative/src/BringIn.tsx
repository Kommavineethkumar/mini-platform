// "Bring in from other apps…" (More, or B): one sheet over the open session that lists what the project's other apps have (bringSources.ts), to tick and
// put in a lane as cards. It is the other half of "Add to a session" (AddToSession.tsx), which is where an app sends cards from, and
// looks and ends the same way: a ticked thing turns into a small paper card, one lane, and one button that says what it does.
//
// What was picked is kept by the thing and not by the row, so it survives another tab and another search. The keyboard starts in
// the search and stays there while typing: Down goes into the list, the arrows move in it, Space ticks, and a letter typed on a row
// goes on in the search. The cards then go the way every app's cards do (cardsSent.ts): one step with Undo, landing one by one.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { Button, Checkbox, Dialog, Field, IconButton, Segmented, Skeleton } from "@mini/kit";
import { cardsText, type NewCard } from "./arrivals";
import {
  actionsHere, asksAgain, BRING_SUB, BRING_TITLE, countWords, emptyWords, failedWords, fromApp, MORE_THERE, MOST_PICKED, NONE_HERE, PICKED_MAX, Refused, seenByAll, SEEN_RECORDS, SOME_MISSED, SHOW_ALL, SHOW_PICKED, SHOWN_MAX, shownOf, SOURCES,
  type Answer, type BringHost, type Found, type SourceId, type Where,
} from "./bringSources";
import { recordKey, recordOn } from "./cardRecord";
import { cardSourceKey } from "./cardSource";
import type { CardsSent } from "./cardsSent";
import { BOARD_APP, inPlace, taskPlace, tasksOf, type TaskEntry } from "./cardTasks";
import type { CardSources } from "./SourceChip";
import { KEYS } from "./shortcuts";
import { sharedHere } from "./useCardRecords";
import "./addToSession.css";
import "./bringIn.css";

/** A search that asks an app waits for a moment without typing. */
export const ASK_AFTER_MS = 200;
const SKELETONS = ["62%", "44%", "71%", "53%", "38%"];

type Got = { is: "loading" } | { is: "failed" } | { is: "refused" } | { is: "ok"; answer: Answer };
const slot = (id: SourceId, q: string) => `${id}\n${q}`;

/** What the apps answered, for as long as the sheet is open. Only the source looked at is read. */
function useAnswers(host: BringHost, chosen: SourceId | null, q: string) {
  const [here, setHere] = useState<{ actions: ReadonlySet<string> | null } | null>(null);
  const [got, setGot] = useState<ReadonlyMap<string, Got>>(new Map());
  const now = useRef({ host, here });
  now.current = { host, here };
  const open = useRef(true), asked = useRef(new Set<string>());
  useEffect(() => {
    open.current = true;
    void actionsHere(now.current.host).then((actions) => { if (open.current) setHere({ actions }); });
    return () => { open.current = false; };
  }, []);
  const read = useCallback((id: SourceId, words: string) => {
    const at = slot(id, words), source = SOURCES.find((s) => s.id === id);
    if (!source || asked.current.has(at)) return;
    asked.current.add(at);
    const put = (g: Got) => { if (open.current) setGot((m) => new Map(m).set(at, g)); };
    put({ is: "loading" });
    const { host: from, here: apps } = now.current;
    source.read(from, words, (a) => apps?.actions?.has(a) ?? true, Date.now())
      .then((answer) => put({ is: "ok", answer }), (e: unknown) => { asked.current.delete(at); put({ is: e instanceof Refused ? "refused" : "failed" }); });
  }, []);
  // One that may not be read is not offered any more. Null while it is not known which apps are here.
  const offered = here && SOURCES.filter((s) => (s.here ? s.here(host) : here.actions === null || s.actions.some((a) => here.actions?.has(a))) && got.get(slot(s.id, ""))?.is !== "refused");
  const active = offered?.find((s) => s.id === chosen) ?? offered?.[0], id = active?.id;
  const first = id && got.get(slot(id, "")), whole = first?.is === "ok" ? first.answer : undefined;
  const again = !!id && asksAgain(id, whole, q), searched = id && again ? got.get(slot(id, q)) : undefined;
  useEffect(() => { if (id && !got.has(slot(id, ""))) read(id, ""); }, [id, got, read]);
  useEffect(() => {
    if (!id || !again) return;
    const t = setTimeout(() => read(id, q), ASK_AFTER_MS);
    return () => clearTimeout(t);
  }, [id, again, q, read]);
  // While the app looks, what is here already and matches is shown, so the list does not empty with every letter.
  const list = whole && shownOf(whole, searched?.is === "ok" ? searched.answer : undefined, q);
  const waiting = !whole ? first?.is !== "failed" : again && searched?.is !== "ok" && searched?.is !== "failed" && searched?.is !== "refused";
  return {
    offered, active, list, waiting, failed: first?.is === "failed" || searched?.is === "failed" || searched?.is === "refused",
    missed: !!(again && searched?.is === "ok" ? searched.answer : whole)?.missed,
    done: !!whole?.found.some((f) => f.done),
    retry: () => { if (id) read(id, whole ? q : ""); },
  };
}

export interface BringInProps {
  lanes: readonly { value: string; label: string }[];
  /** The lane the person is in. */
  lane: string;
  /** The things on the board already, by `cardSourceKey`. */
  has: ReadonlySet<string>;
  /** Other people can open this session. */
  shared: boolean;
  where: Where;
  host: BringHost;
  onAdd: (lane: string, cards: NewCard[], from: string) => void;
  onClose: () => void;
}

export function BringIn({ lanes, lane: from, has, shared, where, host, onAdd, onClose }: BringInProps) {
  const [typed, setTyped] = useState(""), q = typed.trim();
  const [tab, setTab] = useState<SourceId | null>(null);
  const [picks, setPicks] = useState<ReadonlyMap<string, Found>>(new Map());
  // The picked ones by themselves, as they were when that was pressed: one unticked there can be ticked again.
  const [only, setOnly] = useState<readonly Found[] | null>(null);
  const [into, setInto] = useState(from);
  const { offered, active, list: found, waiting, failed, missed, done, retry } = useAnswers(host, tab, q);

  const list = only ?? found, shown = list?.slice(0, SHOWN_MAX) ?? [];
  // Someone else may bring the same thing in while this is open.
  const going = [...picks.values()].filter((p) => !has.has(p.key)), full = going.length >= PICKED_MAX;
  const lane = lanes.find((l) => l.value === into) ?? lanes[0];
  const can = going.length > 0 && !!lane;
  const pick = (f: Found, on: boolean) => setPicks((m) => { const next = new Map(m); if (on) next.set(f.key, f); else next.delete(f.key); return next; });
  const add = () => { if (can) onAdd(lane.value, going.map((g) => g.card), fromApp(going.map((g) => g.card))); };
  const search = (v: string) => { setOnly(null); setTyped(v.slice(0, 200)); };

  // ---- the keyboard: the list is one Tab stop, on the row last reached
  const box = useRef<HTMLDivElement>(null), at = useRef("");
  const field = () => box.current?.querySelector<HTMLInputElement>(".bring-find input") ?? null;
  const ticks = () => [...(box.current?.querySelectorAll<HTMLInputElement>(".bring-list input:not(:disabled)") ?? [])];
  const stops = () => {
    const all = ticks(), stop = all.find((i) => i.dataset.key === at.current) ?? all[0];
    for (const i of all) i.tabIndex = i === stop ? 0 : -1;
  };
  useLayoutEffect(stops);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target as HTMLElement, all = ticks();
    if (el === field()) {
      if (e.key === "Escape" && typed) { e.preventDefault(); search(""); }
      else if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); all[0]?.focus(); }
      return;
    }
    const i = all.indexOf(el as HTMLInputElement);
    if (i < 0) return;
    const to = e.key === "ArrowDown" ? all[i + 1] ?? el : e.key === "ArrowUp" ? all[i - 1] ?? field() : e.key === "Home" ? all[0] : e.key === "End" ? all[all.length - 1] : null;
    if (to) { e.preventDefault(); to.focus(); to.scrollIntoView?.({ block: "nearest" }); return; }
    // The letter itself then lands in the search, which has the keyboard by the time it is typed.
    if (e.key.length === 1 && e.key !== " ") field()?.focus();
  };

  const nothing = offered !== null && !active;
  const status = waiting ? "" : only ? `${only.length} picked` : found && active ? countWords(active.id, found.length, q !== "") : "";
  const withPages = going.some((g) => g.card.source?.ref?.kind === "page") || active?.id === "pages";
  const records = going.length ? going.every((g) => g.card.record) : active?.id === "records";
  return (
    // Who will see the cards is said at the top, where no window is too short for it.
    <Dialog title={BRING_TITLE} sub={shared && !nothing ? (records ? SEEN_RECORDS : seenByAll(withPages)) : BRING_SUB} class="creative-offer creative-add creative-bring-in" width={560} onClose={onClose}
      // The first Escape in a search clears it (below). The dialog keeps this as it was when it opened, so it looks at the field itself.
      canEscape={() => { const f = field(); return !f?.value || document.activeElement !== f; }}
      footer={<>
        <span class="grow" />
        <Button onClick={onClose}>{nothing ? "Close" : "Cancel"}</Button>
        {!nothing && <Button kind="primary" icon="plus" disabled={!can} onClick={add}>{going.length ? `Add ${cardsText(going.length)}` : "Add cards"}</Button>}
      </>}>
      {nothing ? <p class="muted bring-none" role="status">{NONE_HERE}</p> : (
        // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the search and the ticks in it, which are the controls
        <div ref={box} class="offer" onKeyDown={onKeyDown} onFocusIn={(e) => { const key = (e.target as HTMLElement).dataset?.key; if (key) { at.current = key; stops(); } }}>
          <div class="bring-find">
            <Field ariaLabel={active ? `Search ${active.label.toLowerCase()}` : "Search"} placeholder={active ? `Search ${active.label.toLowerCase()}` : "Search"} icon="search" value={typed} onInput={search} autoFocus
              trailing={typed ? <IconButton icon="x" label="Clear search" size={14} onClick={() => { search(""); field()?.focus(); }} /> : undefined} />
          </div>
          {offered && offered.length > 1 && active && (
            <Segmented label="Bring in from" items={offered.map((s) => ({ value: s.id, label: s.label }))} value={active.id} onChange={(v) => { setOnly(null); setTab(v); }} />
          )}
          <div class="bring-box" aria-busy={waiting && !only}>
            {only || (shown.length > 0 && !failed) ? (
              <ul class="offer-list bring-list" aria-label={only ? "Picked" : active?.label}>
                {shown.map((f) => {
                  const there = has.has(f.key), on = !there && picks.has(f.key);
                  return (
                    <li key={f.key}>
                      <Checkbox label={<span class="bring-words">{f.name ?? f.card.text}</span>} sub={there ? "Already here" : f.detail || undefined} checked={on} disabled={there || (full && !on)} onChange={(v) => pick(f, v)}
                        inputRef={(el) => { if (el) el.dataset.key = f.key; }} />
                    </li>
                  );
                })}
              </ul>
            ) : failed && active ? (
              <div class="bring-said" role="alert"><p class="muted">{failedWords(active.app)}</p><Button size="sm" onClick={() => { retry(); field()?.focus(); }}>Try again</Button></div>
            ) : waiting || !active ? (
              <div class="bring-wait" aria-hidden="true">{SKELETONS.map((w) => <span key={w}><Skeleton width={16} height={16} /><Skeleton width={w} /></span>)}</div>
            ) : <p class="muted bring-said">{q ? `Nothing matches “${q}”.` : emptyWords(active.id, where, done)}</p>}
          </div>
          <span class="sr-only" role="status">{status}</span>
          {(full || missed || going.length > 0 || (list && list.length > SHOWN_MAX)) && (
            <p class="muted offer-count bring-foot">
              <span role="status">{full ? MOST_PICKED : list && list.length > SHOWN_MAX ? MORE_THERE : missed ? SOME_MISSED : ""}</span>
              {(only || going.length > 0) && <button type="button" class="link-quiet" onClick={() => setOnly(only ? null : going)}>{only ? SHOW_ALL : SHOW_PICKED}</button>}
            </p>
          )}
          {lanes.length > 1 && lane && (
            <div class="offer-kind">
              <span class="offer-label" aria-hidden="true">Lane</span>
              <Segmented kind="choice" label="Lane" items={[...lanes]} value={lane.value} onChange={setInto} />
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

// ------------------------------------------------------------------ in the session

let sends = 0;
const typingIn = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

export interface UseBringIn {
  room: { scope: CollabScope } | null;
  /** This person can write on the board now. */
  can: boolean;
  entries: readonly TaskEntry[]; sources: CardSources;
  /** The lanes this person may put a card in. */
  lanes: readonly { value: string; label: string }[];
  lanesRef: RefObject<HTMLElement>;
  /** The lane shown, where one shows at a time. */
  shownLane: string | undefined;
}
/** The sheet for the open session, B to open it, and the cards on their way to the board (`useCardsSent` takes them in). */
export function useBringIn(o: UseBringIn) {
  const [from, setFrom] = useState<string | null>(null);
  const [sent, setSent] = useState<CardsSent>();
  const can = o.can && o.lanes.length > 0, scope = o.room?.scope;
  const now = useRef({ ...o, can });
  now.current = { ...o, can };
  // The lane the person is in: that of the card or the field that had the keyboard last. By the time the menu is open, it has it.
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    const heard = (e: FocusEvent) => { const el = e.target; if (el instanceof HTMLElement && now.current.lanesRef.current?.contains(el)) last.current = el.closest<HTMLElement>("[data-lane]")?.dataset.lane; };
    document.addEventListener("focusin", heard);
    return () => document.removeEventListener("focusin", heard);
  }, []);
  const open = useCallback(() => {
    const { can: may, lanes, shownLane } = now.current;
    if (may) setFrom(shownLane ?? lanes.find((l) => l.value === last.current)?.value ?? lanes[0]?.value ?? null);
  }, []);
  useEffect(() => {
    if (!can) { setFrom(null); return; }
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== KEYS.bring || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      e.preventDefault();
      open();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [can, open]);
  // Asked in the session's own workspace or project, whatever the person switches to meanwhile.
  const host = useMemo((): BringHost => {
    const place = scope && taskPlace(scope), context = place ? inPlace(place) : {}, team = scope && scope.kind !== "personal" && !scope.sharedFrom, shared = sharedHere();
    return { invoke: (action, input) => mini.invoke(action, input, { ...context, waitMs: 0 }) as ReturnType<BringHost["invoke"]>, actions: () => mini.cap("actions.invoke", "list", {}), ...(team && shared ? { records: (query: string) => shared.find({ query }) } : {}) };
    // The room keeps one scope for as long as it is open.
  }, [scope?.key, scope?.account, scope?.kind, scope?.sharedFrom]);
  const showing = from !== null && can, { entries, sources } = o;
  // A task that was made from a card here is here too, on that card.
  const has = useMemo(() => new Set(showing ? [
    ...entries.flatMap((e) => (e.value.t === "card" ? [cardSourceKey(sources.of(e.id, e.value)), recordKey(recordOn(e.value))].filter(Boolean) : [])),
    ...[...tasksOf(entries, Date.now()).values()].flatMap((t) => (t.state === "made" ? cardSourceKey({ app: BOARD_APP, back: { view: "main", params: { task: t.task } } }) : [])),
  ] : []), [showing, entries, sources]);
  const sheet = showing && scope ? (
    <BringIn lanes={o.lanes} lane={from} has={has} shared={scope.kind !== "personal"} where={scope.kind === "personal" ? "personal" : scope.projectId ? "project" : "workspace"} host={host} onClose={() => setFrom(null)}
      onAdd={(lane, cards, app) => { setFrom(null); setSent({ n: -++sends, from: app, lane, cards }); }} />
  ) : null;
  return { can, open, sheet, sent, took: () => setSent(undefined) };
}
