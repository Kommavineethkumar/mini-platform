// Bring cards from another project (Labs, bring.ts has the rules): one dialog in two steps. The first lists the sessions of the
// person's other places, read once as it opens, which is their press on the menu's row; the second the cards of the one they pick,
// none ticked. Only the last press adds anything, and only here. Closing it, or someone else looking, forgets all that was read.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, IconButton, LinkButton, listStep, Skeleton, useFieldId } from "@mini/kit";
import { mini, PLACES_HIDE, type LookAnswer } from "@mini/sdk";
import type { CollabScope } from "@mini/types/collab";
import {
  BRING_MAX, BRING_TITLE, bringRows, CARDS_FAILED, comingFrom, findPicks, GONE_THERE, lockedWords, mediaWords, NO_CARDS_THERE, NONE_TO_BRING, pickFrom, stayWords, straysWords, tooManyWords,
  type PickBoard,
} from "./bring";
import { carrySeen, type CarryCard } from "./carry";
import { failedWords, groupsOf, moreWords, NONE_MATCH, PLACE_CAP, readLook, REFUSED_WORDS, type Group, type Looked, type Refusal } from "./elsewhere";
import { PlaceGroup, placesApi } from "./ElsewhereList";
import { whenThere } from "./Home";
import { filterSessions, FIND_FROM, LABEL_TEXT, LIMITS, oneLine, roomOf, SEARCH_FROM, sessionCount, SESSIONS_ROOM, type Kind, type Listed } from "./model";
import { useLanes } from "./lanesHere";
import { cardsText } from "./picked";
import "./bring.css";

/** How many other places the person has, asked once for each place `at` while the lab is on; 0 until it is known. */
export function usePlacesCount(at: string | null): number {
  const [held, setHeld] = useState<{ at: string; n: number } | null>(null);
  useEffect(() => {
    if (at === null) return;
    let live = true;
    void Promise.resolve().then(() => placesApi()?.count()).then((n) => { if (live && typeof n === "number") setHeld({ at, n }); }, () => undefined);
    return () => { live = false; };
  }, [at]);
  return at !== null && held?.at === at ? held.n : 0;
}

interface From { group: Group; row: Listed }
type Cards = "reading" | "failed" | "gone" | PickBoard;

/** What the shell answered about the cards. Hidden is for the whole sheet; a refusal is a place that is not there any more. */
function readCards(a: LookAnswer | undefined, from: From, me: string | undefined): Cards | "hidden" {
  if (!a) return "failed";
  if (!a.ok) return a.reason === "refused" ? "gone" : a.reason;
  return pickFrom(a, from.row.kind, from.group.context.account ? me : undefined, Date.now()) ?? "gone";
}

export function BringSheet({ scope, kind, me, isLocked, onAdd, onClose }: {
  /** The place the session here is in. */
  scope: Pick<CollabScope, "kind" | "label" | "account" | "orgId">;
  /** What kind of session it is. */
  kind: Kind;
  me: string;
  /** Whether the host keeps this person from adding to a lane here. */
  isLocked: (lane: string) => boolean;
  /** Adds the cards and closes the sheet; the keyboard is then the board's. */
  onAdd: (cards: CarryCard[]) => void;
  onClose: () => void;
}) {
  const [now] = useState(() => Date.now());
  const [look, setLook] = useState<Looked | null>(null);
  const [from, setFrom] = useState<From | null>(null);
  const [cards, setCards] = useState<Cards>("reading");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [words, setWords] = useState("");
  // Goes up whenever a reading under way no longer matters, so a late answer never lands in another step.
  const turn = useRef(0);
  const added = useRef(false);
  const step = useRef<HTMLDivElement>(null);
  const hide = () => { turn.current++; setFrom(null); setCards("reading"); setTicked(new Set()); setWords(""); setLook({ ok: false, reason: "hidden" }); step.current?.focus(); };
  const readLists = () => {
    const mine = ++turn.current;
    setLook(null);
    void Promise.resolve().then(() => placesApi()?.read(SESSIONS_ROOM)).then(readLook, (): Looked => ({ ok: false, reason: "failed" }))
      .then((got) => { if (mine === turn.current) setLook(got); });
  };
  const readCardsOf = (to: From) => {
    const mine = ++turn.current;
    setCards("reading");
    void Promise.resolve().then(() => placesApi()?.look?.(to.group.context, roomOf(to.row.session))).then((a) => readCards(a, to, me), (): Cards => "failed")
      .then((got) => { if (mine === turn.current) { if (got === "hidden") hide(); else setCards(got); } });
  };
  useEffect(() => {
    readLists();
    let off: (() => void) | undefined;
    // Someone else may be looking from now on: what is shown goes, and the sheet says why.
    try { off = mini.on("command", (cmd) => { if (cmd?.name === PLACES_HIDE) hide(); }); } catch { /* not hosted */ }
    return () => { turn.current++; off?.(); };
  }, []);

  // Each step takes the keyboard to itself and says its name; Back gives it to the row it came from.
  const came = useRef<{ key: string; session: string; words: string } | null>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    const row = from === null && came.current ? step.current?.querySelector<HTMLElement>(`[data-place="${CSS.escape(came.current.key)}"] [data-other="${CSS.escape(came.current.session)}"] .session-open`) : null;
    (row ?? step.current)?.focus();
  }, [from]);
  // What was read has come in: the keyboard, which waited on the step itself, starts on the first thing to choose.
  const settled = from === null ? look !== null : cards !== "reading";
  useLayoutEffect(() => {
    const box = step.current;
    if (settled && box && document.activeElement === box) (box.querySelector<HTMLElement>("input") ?? box.querySelector<HTMLElement>("button"))?.focus();
  }, [settled, from]);
  const pick = (group: Group, row: Listed) => {
    const to = { group, row };
    came.current = { key: group.key, session: row.session, words };
    setWords(""); setTicked(new Set()); setFrom(to); readCardsOf(to);
  };
  const back = () => { turn.current++; setWords(came.current?.words ?? ""); setTicked(new Set()); setCards("reading"); setFrom(null); };

  // Escape goes back one step before it closes the sheet; the X and Cancel close it from either.
  const inCards = useRef(false);
  inCards.current = from !== null;
  useLayoutEffect(() => {
    if (from === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
      e.preventDefault(); e.stopPropagation();
      back();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [from]);

  const coming = useMemo(() => (look?.ok ? comingFrom(look.seen, scope) : null), [look, scope]);
  const groups = useMemo(() => groupsOf(coming?.seen ?? null, now), [coming, now]);
  const lanes = useLanes(kind);
  const board = typeof cards === "string" ? null : cards;
  const chosen = useMemo(() => (board?.lanes.flatMap((l) => l.cards) ?? []).filter((c) => ticked.has(c.key)).map((c) => c.card), [board, ticked]);
  const over = chosen.length > BRING_MAX, locked = lockedWords(chosen, kind, isLocked, lanes);
  const add = () => {
    if (added.current || chosen.length === 0 || over || locked) return;
    added.current = true;
    onAdd(chosen);
  };

  const title = from ? `Cards from “${oneLine(from.row.title, 60)}”` : BRING_TITLE;
  return (
    <Dialog title={title} class="creative-offer creative-carry creative-bring" width={480} first=".bring-step" mayRestore={() => !added.current} canEscape={() => !inCards.current} onClose={onClose}
      footer={from ? <>
        <Button icon="left" onClick={back}>Back</Button>
        <span class="grow" />
        <Button onClick={onClose}>Cancel</Button>
        {board && board.cards > 0 && <Button kind="primary" icon="plus" disabled={chosen.length === 0 || over || locked !== ""} onClick={add}>{chosen.length > 0 ? `Add ${cardsText(chosen.length)}` : "Add cards"}</Button>}
      </> : <><span class="grow" /><Button onClick={onClose}>{look && (!look.ok || groups.length === 0) ? "Close" : "Cancel"}</Button></>}>
      <div key={from ? "cards" : "sessions"} ref={step} class={`offer bring-step${from ? " next" : came.current ? " back" : ""}`} role="group" aria-label={title} tabIndex={-1}
        onKeyDown={from ? undefined : (e) => moveRow(e, e.currentTarget)}>
        {from
          ? <CardsStep from={from} cards={cards} board={board} scope={scope} ticked={ticked} chosen={chosen.length} words={words} onWords={setWords}
              onTick={(keys, on) => setTicked((was) => { const next = new Set(was); for (const k of keys) { if (on) next.add(k); else next.delete(k); } return next; })}
              onAgain={() => { step.current?.focus(); readCardsOf(from); }} strays={straysWords(chosen, kind, lanes)} stop={over ? tooManyWords(chosen.length) : locked} />
          : <SessionsStep look={look} groups={groups} now={now} words={words} onWords={setWords} onPick={pick} came={came.current}
              stay={coming && groupsOf({ places: coming.stay, failed: 0, more: 0 }, now).length > 0 ? stayWords(scope) : ""}
              onAgain={() => { step.current?.focus(); readLists(); }} />}
      </div>
    </Dialog>
  );
}

/** The arrow keys, Home and End in the list of sessions; from the search or the step itself, down goes to the first row. */
function moveRow(e: KeyboardEvent, step: HTMLElement): void {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const rows = [...step.querySelectorAll<HTMLElement>(".session-open, .more-rows")], at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0 && e.key !== "ArrowDown") return;
  const to = at < 0 ? (rows.length > 0 ? 0 : null) : e.key === "ArrowUp" && at === 0 ? -1 : listStep(e.key, at, rows.length);
  if (to === null) return;
  e.preventDefault();
  (to < 0 ? step.querySelector<HTMLElement>("input") : rows[to])?.focus();
}

function Search({ label, words, onWords }: { label: string; words: string; onWords: (words: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box}>
      <Field ariaLabel={label} placeholder={label} icon="search" value={words} onInput={(v) => onWords(v.slice(0, LIMITS.title))}
        trailing={words !== "" ? <IconButton icon="x" label="Clear search" size={14} onClick={() => { onWords(""); box.current?.querySelector("input")?.focus(); }} /> : undefined} />
    </div>
  );
}

const Waiting = () => <div class="elsewhere-wait"><Skeleton height={56} radius={8} /><Skeleton height={56} radius={8} /></div>;

function SessionsStep({ look, groups, now, words, stay, came, onWords, onPick, onAgain }: {
  look: Looked | null; groups: Group[]; now: number; words: string; /** Why some places are not here, or "". */ stay: string;
  /** The row Back returns to: its place shows all of its rows, so that it is there. */ came: { key: string; session: string } | null;
  onWords: (words: string) => void; onPick: (group: Group, row: Listed) => void; onAgain: () => void;
}) {
  const refused: Refusal | null = look && !look.ok ? look.reason : null, seen = look?.ok ? look.seen : null;
  const all = groups.reduce((n, g) => n + sessionCount(g.list), 0);
  const searching = words.trim() !== "" && all > SEARCH_FROM;
  const kept = groups.map((group) => ({ group, list: searching ? filterSessions(group.list, words) : group.list })).filter((g) => sessionCount(g.list) > 0);
  const found = kept.reduce((n, g) => n + sessionCount(g.list), 0), failed = seen ? failedWords(seen) : "";
  const status = look === null ? "Reading the sessions in your other projects…" : refused ? REFUSED_WORDS[refused]
    : all === 0 ? (failed ? "" : NONE_TO_BRING) : found === 0 ? NONE_MATCH : `${found === 1 ? "1 session" : `${found} sessions`} to choose from`;
  const foot = [failed, seen ? moreWords(seen) : "", stay].filter(Boolean).join(" ");
  return (
    <>
      {all > SEARCH_FROM && <Search label="Find a session" words={words} onWords={onWords} />}
      <p role="status" class={found > 0 ? "sr-only" : "carry-from"}>{status}</p>
      {look === null && <Waiting />}
      {kept.map(({ group, list }, i) => (
        <PlaceGroup key={group.key} group={group} list={list} i={i} now={now} arrive={came === null} when={(row, live) => whenThere(row, live, now)} order={bringRows} pick={onPick}
          all={searching || (came?.key === group.key && !bringRows(group.list).slice(0, PLACE_CAP).some((r) => r.session === came.session))} />
      ))}
      {foot && <p class="carry-from">{foot}</p>}
      {(refused !== null || failed) && <Button size="sm" class="bring-again" onClick={onAgain}>Try again</Button>}
    </>
  );
}

function CardsStep({ from, cards, board, scope, ticked, chosen, words, strays, stop, onWords, onTick, onAgain }: {
  from: From; cards: Cards; board: PickBoard | null; scope: Pick<CollabScope, "kind" | "label">; ticked: ReadonlySet<string>; chosen: number; words: string;
  strays: string; /** Why the ticked cards cannot be added as they are, or "". */ stop: string;
  onWords: (words: string) => void; onTick: (keys: readonly string[], on: boolean) => void; onAgain: () => void;
}) {
  const id = useFieldId("bring-lane");
  const place = from.group.context.account ? from.group.name : "";
  const shown = board ? (board.cards > FIND_FROM ? findPicks(board.lanes, words) : board.lanes) : [];
  const none = board !== null && board.cards === 0;
  const status = cards === "reading" ? "Reading its cards…" : cards === "failed" ? CARDS_FAILED : cards === "gone" ? GONE_THERE : none ? NO_CARDS_THERE : shown.length === 0 ? NONE_MATCH : `${chosen} of ${cardsText(board?.cards ?? 0)} ticked`;
  const media = board ? mediaWords(board.media) : "";
  return (
    <>
      <p class="carry-from">{carrySeen({ carries: "words", from: { place } }, scope)}</p>
      {board && board.cards > FIND_FROM && <Search label="Find a card" words={words} onWords={onWords} />}
      <p role="status" class="muted offer-count">{status}</p>
      {cards === "reading" && <Waiting />}
      {shown.map((l, i) => {
        const keys = l.cards.map((c) => c.key), every = keys.every((k) => ticked.has(k));
        return (
          <div key={l.lane.id} class="offer-cards" role="group" aria-labelledby={`${id}-${i}`}>
            <div class="carry-count">
              <h3 id={`${id}-${i}`} class="offer-label">{l.lane.title}</h3>
              <LinkButton size="inline" tone="muted" label={`${every ? "Untick" : "Tick"} all in ${l.lane.title}`} onClick={() => onTick(keys, !every)}>{every ? "Untick all" : "Tick all"}</LinkButton>
            </div>
            <ul class="bring-cards">
              {l.cards.map((c) => (
                <li key={c.key}>
                  <Checkbox label={<span class="carry-card">{c.card.text}</span>} sub={c.card.label && LABEL_TEXT[c.card.label]} checked={ticked.has(c.key)} onChange={(v) => onTick([c.key], v)} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {media && <p class="carry-from">{media}</p>}
      {strays && <p class="carry-from">{strays}</p>}
      {stop && <p class="offer-why" role="alert">{stop}</p>}
      {cards === "failed" && <Button size="sm" class="bring-again" onClick={onAgain}>Try again</Button>}
    </>
  );
}
