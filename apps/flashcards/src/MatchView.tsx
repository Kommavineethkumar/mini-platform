// Match: a board of fronts and backs, paired by pressing one and then the other, against the clock (match.ts).
import { bump, Button, ErrorNote, gridStep, Icon, IconButton, personActed, settle, Skeleton, useDelayed } from "@mini/kit";
import { windowOpen } from "@mini/bring/brought";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { call, words } from "./api";
import { counted } from "./days";
import { asAsked } from "./gaps";
import { clockWords, deal, finished, noMatch, pairsLeft, type Play, press, start, type Tile, timeWords, WRONG_MS } from "./match";
import { CountDone, useSettled } from "./motion";
import { Top, useEscape, Words } from "./parts";
import { keepTime } from "./practiceMarks";
import { beginAll, type Item, shuffled, type Sitting } from "./session";

const TICK_MS = 100;
/** A longer step than this was no play: the computer slept, or the view stood still. */
const STEP_MAX_MS = 1000;
/** The last pair is seen going before the time takes the board's place. */
const LAST_MS = 420;
/** Shorter than this, three tiles fit beside each other on a phone. */
const SHORT = 22;
/** Between one tile and the next while a board is laid out. */
const LAY_MS = 22;
/** Beside each other in a wide window, by how many tiles there are. */
const COLUMNS: Record<number, number> = { 4: 2, 6: 3, 8: 4, 10: 5, 12: 4 };
const sizeOf = (t: string) => (t.length <= 16 && !/\S{12}/.test(t) ? "l" : t.length <= 44 ? "m" : "s");

/** Time that was played: it stands still while the view is not on screen, or something is open over it. */
function useClock(running: boolean) {
  const ms = useRef(0), last = useRef(0), seen = useRef(true), [shown, setShown] = useState(0);
  const add = () => {
    const now = performance.now(), step = now - last.current;
    last.current = now;
    if (seen.current && document.visibilityState !== "hidden" && !windowOpen()) ms.current += Math.min(step, STEP_MAX_MS);
  };
  useEffect(() => mini.on("visibility", (visible) => { add(); seen.current = visible; }), []);
  useEffect(() => {
    if (!running) return;
    last.current = performance.now();
    const t = setInterval(() => { add(); setShown(Math.floor(ms.current / 1000)); }, TICK_MS);
    return () => clearInterval(t);
  }, [running]);
  return { shown: shown * 1000, read: () => { add(); return ms.current; }, reset: () => { ms.current = 0; last.current = performance.now(); setShown(0); } };
}

export function MatchView({ deck, onLeave, onMissed }: { deck: string; onLeave: () => void; /** Goes through the cards that were mixed up. */ onMissed: (cards: Sitting) => void }) {
  const [play, setPlay] = useState<Play | null>(null), [name, setName] = useState(""), [error, setError] = useState(""), [none, setNone] = useState("");
  /** Which board it is, and how the last one ended. */
  const [nth, setNth] = useState(0), [end, setEnd] = useState<{ ms: number; before?: number } | null>(null);
  const seen = useRef(new Set<string>()), latest = useRef<Play | null>(null), items = useRef(new Map<string, Item>()), busy = useRef(false);
  const over = !!play && finished(play), clock = useClock(!!play && !over);
  latest.current = play;

  /** The deck is read for each board: what was changed, paused or taken out meanwhile is not on the next one. */
  const begin = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const r = await call("flashcards.deck.get.v1", { deck }), cards = r.cards.filter((c) => !c.paused);
      const asked = asAsked(cards), fresh = deal(asked, seen.current);
      // Every card was on a board: from here on they come again.
      if (fresh.cards.every((c) => seen.current.has(c.id))) seen.current = new Set();
      for (const c of fresh.cards) seen.current.add(c.id);
      items.current = new Map(cards.map((card) => [card.id, { deck: r.deck.id, deckName: r.deck.name, card, ...(r.deck.how ? { how: r.deck.how } : {}) }]));
      setName(r.deck.name); setError(""); setEnd(null);
      setNone(fresh.cards.length ? "" : noMatch(asked));
      if (fresh.cards.length) { clock.reset(); setPlay(start(fresh)); setNth((n) => n + 1); }
    } catch (e) { setError(words(e)); } finally { busy.current = false; }
  };
  useEffect(() => { void begin(); }, []);

  const grid = useRef<HTMLDivElement>(null), timer = useRef<HTMLSpanElement>(null), box = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null);
  const pressed = (id: string) => {
    const was = latest.current;
    if (!was) return;
    const next = press(was, id);
    latest.current = next;
    setPlay(next);
    if (next.wrong > was.wrong && timer.current && personActed()) bump(timer.current);
    if (!finished(next) || finished(was)) return;
    const ms = clock.read() + next.wrong * WRONG_MS;
    const kept = keepTime(deck, next.board.cards.length, ms), at = nth;
    setTimeout(() => void kept.then((before) => { if (alive.current && latest.current?.board === next.board && at) setEnd({ ms, before }); }), LAST_MS);
  };
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const left = play ? play.board.tiles.filter((t) => !play.gone.has(t.id)) : [];
  // One stop for Tab, and the arrow keys go over the tiles that are left, the way they lie.
  const [stop, setStop] = useState(""), at = left.some((t) => t.id === stop) ? stop : left[0]?.id;
  const button = (id: string | undefined) => (id ? grid.current?.querySelector<HTMLElement>(`[data-tile="${CSS.escape(id)}"]`) : null);
  const go = (id: string | undefined) => { if (id) setStop(id); button(id)?.focus({ preventScroll: true }); };
  const move = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.shiftKey || e.metaKey || (e.ctrlKey && e.key !== "Home" && e.key !== "End")) return;
    const from = left.findIndex((t) => t.id === (e.target as HTMLElement).dataset.tile);
    if (from < 0) return;
    const rects = left.map((t) => button(t.id)?.getBoundingClientRect() ?? new DOMRect()), to = gridStep(e.key, from, left.length, { rects, ctrl: e.ctrlKey, rtl: !!grid.current && getComputedStyle(grid.current).direction === "rtl" });
    if (to === null) return;
    e.preventDefault();
    go(left[to]?.id);
  };
  // The tile under the focus left: the next one that is still there has it.
  useLayoutEffect(() => {
    if (!play?.gone.size || over) return;
    const { tiles } = play.board, from = tiles.findIndex((t) => t.id === stop);
    if (from >= 0 && play.gone.has(stop)) go(([...tiles.slice(from), ...tiles.slice(0, from).reverse()]).find((t) => !play.gone.has(t.id))?.id);
  }, [play?.gone]);
  // A new board is laid out tile by tile. The clock runs from the first one, and each can be pressed before it lies still.
  useLayoutEffect(() => {
    if (!nth || !personActed()) return;
    for (const [i, el] of [...(grid.current?.children ?? [])].entries()) settle(el as HTMLElement)?.effect?.updateTiming({ delay: i * LAY_MS, fill: "backwards" });
  }, [nth]);
  useSettled(box, !!end);
  useEffect(() => { if (end) title.current?.focus({ preventScroll: true }); else if (nth) go(latest.current?.board.tiles[0]?.id); }, [nth, !!end]);
  const all = play?.board.cards.length ?? 0, there = play ? pairsLeft(play) : 0;
  useEffect(() => { mini.ui.setTitle("Flashcards", end || !play ? "Match" : `Match, ${counted(there, "pair")} left`); }, [there, !!end, !!play]);
  // Escape puts a picked tile back first.
  useEscape(() => { if (play?.pick && !end) setPlay({ ...play, pick: null }); else onLeave(); });

  const slow = useDelayed(!play && !none);
  if (none || (!play && error)) return <div class="column"><Top title="Match" back={{ label: "Go back", go: onLeave }} />{none ? <p>{none}</p> : <ErrorNote error={error} />}<div><Button onClick={onLeave}>Go back</Button></div></div>;
  if (!play) return <div class="column">{slow && <Skeleton height={320} radius={12} />}</div>;

  if (end) {
    const { ms, before } = end, first = before === undefined, best = first || ms < before, slip = play.wrong * WRONG_MS;
    const mixed = play.mixed.flatMap((id) => play.board.cards.find((c) => c.id === id) ?? []), again = mixed.flatMap((c) => items.current.get(c.id) ?? []);
    return (
      <div class="column finish match-end" ref={box}>
        <header class="top"><h1 ref={title} tabIndex={-1}><CountDone text={timeWords(ms)} />{best && !first && <span class="sr-only">, a new best time</span>}</h1></header>
        <ErrorNote error={error} />
        {best && !first && <p class="best-line"><span><Icon name="star" size={16} />New best time</span></p>}
        <dl class="facts">
          {before !== undefined && <div><dt>{best ? "Best before" : "Best time"}</dt><dd class="num">{timeWords(before, true)}</dd></div>}
          <div><dt>Pairs</dt><dd class="num">{all}</dd></div>
          <div><dt>Wrong pairs</dt><dd class="num">{play.wrong}{slip > 0 && <span class="muted">{` +${slip / 1000} s`}</span>}</dd></div>
        </dl>
        <p>{[first ? `Your first time with ${counted(all, "pair")} of this deck.` : best ? "" : `${timeWords(ms - before, true)} slower than your best.`, "This did not change when your cards come back."].filter(Boolean).join(" ")}</p>
        {mixed.length > 0 && <section>
          <h2>You mixed these up</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="pairs" aria-label="Cards you mixed up">{mixed.map((c) => <li key={c.id}><Words lines>{c.front}</Words><Words lines class="muted">{c.back}</Words></li>)}</ul>
        </section>}
        <div class="do">
          <Button kind="primary" onClick={() => void begin()}>Play again</Button>
          {again.length > 0 && <Button onClick={() => onMissed(beginAll(shuffled(again)))}>{again.length === 1 ? "Go through this one" : `Go through these ${again.length}`}</Button>}
          <Button onClick={onLeave}>Done</Button>
        </div>
      </div>
    );
  }

  const { tiles } = play.board, columns = COLUMNS[tiles.length] ?? 4;
  const narrow = tiles.length % 3 === 0 && tiles.every((t) => t.text.length <= SHORT && !/\S{12}/.test(t.text)) ? 3 : 2;
  const said = !play.last ? "" : play.last.right ? `Right: ${play.last.front}, ${play.last.back}. ${there ? `${counted(there, "pair")} left.` : "All paired."}` : `No pair: ${play.last.front}, ${play.last.back}. ${WRONG_MS / 1000} seconds added.`;
  const tile = (t: Tile) => {
    const gone = play.gone.has(t.id), off = play.off?.includes(t.id);
    return (
      <button type="button" key={t.id} class="tile" data-tile={t.id} data-side={t.side} data-size={sizeOf(t.text)} data-gone={gone || undefined} data-off={off ? play.wrong % 2 ? "a" : "b" : undefined} aria-pressed={play.pick === t.id}
        aria-hidden={gone || undefined} disabled={gone} tabIndex={t.id === at ? 0 : -1} onFocus={() => setStop(t.id)} onClick={() => { setStop(t.id); pressed(t.id); }}>
        <span class="sr-only">{t.side === "front" ? "Front: " : "Back: "}</span><Words lines>{t.text}</Words>
        {gone && <Icon name="check" size={18} />}
      </button>
    );
  };
  return (
    <div class="review match">
      <h1 class="sr-only">{`Match: ${name}`}</h1>
      <header class="review-top">
        <IconButton icon="x" label="Leave the game" shortcut="Esc" onClick={onLeave} />
        <div class="progress">
          <div class="meter" aria-hidden="true"><span style={{ transform: `scaleX(${(all - there) / all})` }} /></div>
          <span class="num">{`${all - there} of ${counted(all, "pair")}`}</span>
        </div>
        <span class="match-clock num" ref={timer}><Icon name="clock" size={16} /><span class="sr-only">Time: </span>{clockWords(clock.shown + play.wrong * WRONG_MS)}{play.wrong > 0 && <span key={play.wrong} class="added" aria-hidden="true">{`+${WRONG_MS / 1000} s`}</span>}</span>
      </header>
      <p class="muted match-how">{`Press a front, then its back. A wrong pair adds ${WRONG_MS / 1000} seconds.`}</p>
      {/* biome-ignore lint/a11y/useSemanticElements: tiles to press, not a set of fields */}
      <div class="tiles" ref={grid} role="group" aria-label="Fronts and backs to pair" style={{ "--wide": columns, "--narrow": narrow, "--wide-rows": tiles.length / columns, "--narrow-rows": tiles.length / narrow }} onKeyDown={move}>{tiles.map(tile)}</div>
      <p class="sr-only" role="status">{said}</p>
    </div>
  );
}
