// Game modes (Labs, games.ts): the stage a game takes over the top of the board, and the sheet that starts one.
//
// The stage is the session's centre while a game is on: two cards face to face with a timer ring between them and a
// tug line that leans as picks land (each pick a dot in its person's colour), a bracket that fills in round by round, or
// the card in the hot seat with builds landing around it. When a match closes the winner rises and the other card tips
// back, the room is told how it went ("Upset", "Landslide"), and the next pair slides in. Anyone can shrink the stage to
// one line on their own screen and look at the board; whoever runs the session moves it on, ends it, or puts it away.
import type { JSX } from "preact";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, motionLevel, Select, type CollabPeerLike } from "@mini/kit";
import { mini } from "@mini/sdk";
import {
  allCards, bracketOf, BUILD_MAX, BUILD_PREFIX, buildsOf, buildsText, cannotStart, cardsText, clockText, closedText, closeStep, dueIn, flavourOf, FLAVOUR_TEXT, gameCards,
  GAME_ID, GAME_MODES, gameDone, gameShown, gamesLab, leftoversOf, matchOf, MODE_ICON, MODE_LINE, MODE_NAME, newGame, pickId, picksOf, picksText, putAway, roundName,
  SETTLE_MS, standingsOf, startedText, STEP_MS, stepText, tallyOf, totalOf, winnerOf,
  type Build, type Flavour, type Game, type GameMode, type Pick, type Slot, type Tally,
} from "./games";
import { oneLine, type Board, type Entry, type Item, type Person } from "./model";
import { roomNow } from "./roomClock";
import type { Room } from "./rooms";
import "./games.css";

/** Creative's `labsGames` setting, followed live; off when Creative is not hosted. */
export function useGamesLab(): boolean {
  const [on, setOn] = useState(() => { try { return gamesLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(gamesLab(s))); } catch { return undefined; } }, []);
  return on;
}

export const GAME_FAILED = "The game did not change";
const PICK_FAILED = "Your pick did not go through";
const BUILD_FAILED = "Your build was not added";
/** How long the person who last moved the game waits for it before anyone else who runs the session moves it on. */
const STAND_IN_MS = 3000;
/** The longest a timer may wait: a browser fires a longer one at once. */
const MAX_WAIT = 2 ** 31 - 1;

/** A card's words for the stage, or a plain line when the card has gone. */
const GONE = "A card that was taken off the board";

/** A person's colour from the people here, or a steady one from their id when they have left. */
function hueFor(id: string, peers: readonly CollabPeerLike[]): number {
  const p = peers.find((x) => x.id === id);
  if (p) return ((p.hue % 8) + 8) % 8;
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % 8;
}
const initials = (name: string): string => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
/** Only who and what: a person's id and name, nothing else from the scope rides along. */
const personOf = (p: Person): Person => ({ id: p.id, name: p.name });

/** The clock, drawn again only while a game is on. */
function useNow(on: boolean, every = 250): number {
  const [now, setNow] = useState(() => roomNow());
  useEffect(() => {
    if (!on) return;
    setNow(roomNow());
    const t = setInterval(() => setNow(roomNow()), every);
    return () => clearInterval(t);
  }, [on, every]);
  return now;
}

export interface GameStageProps {
  room: Room<Item>;
  game: Game | null;
  entries: readonly Entry<Item>[];
  board: Board;
  me: Person;
  peers: readonly CollabPeerLike[];
  /** Who is here, by id, this person included. */
  here: readonly string[];
  /** Whether this person runs the session: they start, move on, end and put away a game. */
  canRun: boolean;
  readOnly: boolean;
  /** Vote counts are hidden: a game is then seeded in the order the cards were written. */
  veiled: boolean;
  /** The sheet that starts a game is open. */
  chooser: boolean;
  onChooser: (open: boolean) => void;
  track: <T>(p: Promise<T>) => Promise<T>;
  failed: (what: string) => (e: unknown) => void;
  /** The screen's one status line, read out once. */
  said: (text: string) => void;
}

/** A match that has just closed, held on the stage for a moment before the next pair comes in. */
interface Settled { step: number; pair: [string, string]; tally: Tally; winner: string; flavour: Flavour; until: number }

export function GameStage(props: GameStageProps) {
  const { room, game, entries, board, me, peers, here, canRun, readOnly, veiled, chooser, onChooser, track, failed, said } = props;
  const shown = gameShown(game);
  const now = useNow(shown);
  const cards = useMemo(() => new Map(allCards(board).map((c) => [c.id, c] as const)), [board]);
  const textOf = useCallback((id: string) => cards.get(id)?.card.text ?? GONE, [cards]);
  const picks = useMemo(() => picksOf(entries, game), [entries, game]);
  const builds = useMemo(() => buildsOf(entries, game), [entries, game]);
  const [small, setSmall] = useState(false);
  // What this person is writing for a card in the hot seat, and which card it is for. It stays theirs when the minute ends
  // mid-sentence, when the game is made smaller and when every seat is done: it goes to the card it was written for.
  const [draft, setDraft] = useState<{ game: number; card: string; text: string } | null>(null);

  const gameNow = useRef(game);
  gameNow.current = game;
  const write = useCallback((g: Game) => { track(room.update(GAME_ID, g as unknown as Item)).catch(failed(GAME_FAILED)); }, [room, track, failed]);

  const start = useCallback((mode: GameMode, ids: readonly string[]) => {
    const g = newGame(mode, ids, personOf(me), roomNow());
    const ops = [{ op: "set" as const, id: GAME_ID, value: g as unknown as Item }, ...leftoversOf(entries).map((id) => ({ op: "del" as const, id }))];
    track(room.batch(ops)).catch(failed(GAME_FAILED));
    setSmall(false);
  }, [room, me, entries, track, failed]);

  /** Close the current match or seat: the winner from the picks so far, then the next one. */
  const next = useCallback(() => {
    const g = gameNow.current;
    if (!g || gameDone(g)) return;
    const pair = matchOf(g);
    const winner = pair ? winnerOf(g, pair, tallyOf(picks.get(g.step), pair)) : null;
    write(closeStep(g, winner, personOf(me), roomNow()));
  }, [picks, me, write]);
  const end = useCallback(() => { const g = gameNow.current; if (g) write(putAway(g, personOf(me), roomNow())); }, [me, write]);

  const pick = useCallback((card: string) => {
    const g = gameNow.current;
    if (!g || readOnly || gameDone(g)) return;
    const p: Pick = { t: "pick", game: g.starts, step: g.step, card, by: personOf(me), at: roomNow() };
    track(room.update(pickId(g.starts, g.step, me.id), p as unknown as Item)).catch(failed(PICK_FAILED));
  }, [room, me, readOnly, track, failed]);

  const build = useCallback((card: string, text: string) => {
    const g = gameNow.current;
    if (!g || !g.cards.includes(card) || readOnly) return;
    const b: Build = { t: "build", game: g.starts, card, text: text.trim().slice(0, BUILD_MAX), by: personOf(me), at: roomNow() };
    track(room.update(`${BUILD_PREFIX}${g.starts}:${Math.random().toString(36).slice(2, 10)}`, b as unknown as Item)).catch(failed(BUILD_FAILED));
  }, [room, me, readOnly, track, failed]);

  // The game moves on by itself on one screen: whoever moved it last, or after a pause anyone who runs the session when
  // that person has left. Nobody else writes, so two screens rarely close the same match.
  const mover = game?.by.id ?? null;
  const moverHere = mover !== null && here.includes(mover);
  const autoMove = shown && game !== null && !readOnly && (mover === me.id || (canRun && !moverHere));
  const stepPicks = game ? picks.get(game.step) : undefined;
  const wait = autoMove && game ? dueIn(game, stepPicks, here, roomNow()) : null;
  useEffect(() => {
    if (wait === null) return;
    const extra = mover === me.id ? 0 : STAND_IN_MS;
    const t = setTimeout(next, Math.min(MAX_WAIT, wait + extra));
    return () => clearTimeout(t);
  }, [wait === null ? null : Math.round(wait / 100), game?.step, game?.starts, next, mover, me.id]);

  // A match that just closed holds the stage for a moment; the room hears how it went.
  const [settled, setSettled] = useState<Settled | null>(null);
  const seen = useRef<{ starts: number; step: number; over: boolean } | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = game ? { starts: game.starts, step: game.step, over: game.over } : null;
    if (!game || !before) return;
    if (before.starts !== game.starts) { if (!game.over) said(startedText(game)); setSettled(null); return; }
    if (game.over && !before.over) { said("The game is over. Back to the board."); setSettled(null); return; }
    if (game.step !== before.step + 1) return;
    if (game.mode === "hotseat") {
      const seat = game.cards[before.step];
      const list = (seat ? builds.get(seat) : undefined) ?? [];
      said(gameDone(game) ? `Every seat is done. ${buildsText(list)} on the last card.` : `${buildsText(list)} on that card. Next in the seat: “${oneLine(textOf(game.cards[game.step] ?? ""), 60)}”.`);
      return;
    }
    const pair = matchOf(game, before.step);
    if (!pair) return;
    const tally = tallyOf(picks.get(before.step), pair);
    const winner = game.won[before.step] ?? "";
    const flavour = flavourOf(game, pair, tally, winner);
    const reduced = motionLevel() !== "full";
    setSettled({ step: before.step, pair, tally, winner, flavour, until: roomNow() + (reduced ? 900 : SETTLE_MS) });
    let line = closedText(winner === "" ? null : oneLine(textOf(winner), 60), tally, flavour);
    if (gameDone(game)) {
      if (game.mode === "bracket") { const champ = bracketOf(game.cards, game.won).champion; if (champ) line += ` “${oneLine(textOf(champ), 60)}” wins the bracket.`; }
      else { const top = standingsOf(game)[0]; if (top) line += ` The battle is over: “${oneLine(textOf(top.card), 60)}” comes out on top.`; }
    }
    said(line);
  }, [game?.starts, game?.step, game?.over]);
  useEffect(() => {
    if (!settled) return;
    const t = setTimeout(() => setSettled(null), Math.max(0, settled.until - roomNow()));
    return () => clearTimeout(t);
  }, [settled]);

  const chooserSheet = chooser && canRun && !readOnly
    ? <GameChooser board={board} veiled={veiled} onClose={() => onChooser(false)} onStart={(mode, ids) => { onChooser(false); start(mode, ids); }} />
    : null;
  if (!shown || !game) return chooserSheet;

  const done = gameDone(game);
  const total = totalOf(game);
  const left = Math.max(0, game.stepAt + STEP_MS[game.mode] - now);
  const share = done ? 0 : left / STEP_MS[game.mode];
  const mine = stepPicks?.get(me.id)?.card ?? null;
  const hue = (id: string) => hueFor(id, peers);
  // Whose card the words in the build field go to: the one they were begun for, else the one in the seat now.
  const begun = draft !== null && draft.game === game.starts && draft.text.trim() !== "" ? draft : null;
  const seated = game.mode === "hotseat" && !done ? game.cards[game.step] ?? null : null;
  const aim = begun?.card ?? seated;

  if (small) {
    return (
      <>
        <section class="game-strip" aria-label={MODE_NAME[game.mode]}>
          <Icon name={MODE_ICON[game.mode]} size={14} />
          <strong>{MODE_NAME[game.mode]}</strong>
          <span class="muted">{stepText(game)}</span>
          <span class="grow" />
          {!done && <span class="game-clock" role="timer">{clockText(left)}</span>}
          <Button size="sm" kind="ghost" icon="up" onClick={() => setSmall(false)}>Back to the game</Button>
        </section>
        {chooserSheet}
      </>
    );
  }

  return (
    <>
      <section class={`game-stage ${game.mode}${done ? " done" : ""}`} aria-label={MODE_NAME[game.mode]} data-step={game.step}>
        <header class="game-head">
          <span class="game-badge" aria-hidden="true"><Icon name={MODE_ICON[game.mode]} size={14} /></span>
          <span class="game-title"><strong>{MODE_NAME[game.mode]}</strong> <span class="muted">· {stepText(game)}</span></span>
          <Progress done={Math.min(game.step, total)} total={total} />
          <span class="grow" />
          {canRun && !readOnly && !done && (
            <Button size="sm" kind="ghost" icon="right" onClick={next}>{game.mode === "hotseat" ? "Next seat" : "Close this match"}</Button>
          )}
          {canRun && !readOnly && <Button size="sm" kind="ghost" onClick={end}>{done ? "Back to the board" : "End the game"}</Button>}
          <Button size="sm" kind="ghost" icon="down" label="Make the game smaller" title="Make the game smaller" onClick={() => setSmall(true)} />
        </header>

        {settled ? (
          <FaceOff key={`s${settled.step}`} game={game} pair={settled.pair} tally={settled.tally} textOf={textOf} hue={hue} mine={null}
            result={{ winner: settled.winner, flavour: settled.flavour }} share={0} left={0} />
        ) : done ? (
          <Results game={game} textOf={textOf} builds={builds} hue={hue} canRun={canRun && !readOnly} onAgain={() => onChooser(true)} />
        ) : game.mode === "hotseat" ? (
          <HotSeat key={`seat${game.step}`} game={game} textOf={textOf} cardBy={(id) => cards.get(id)?.card.by ?? null} me={me}
            builds={builds.get(game.cards[game.step] ?? "") ?? []} hue={hue} share={share} left={left} />
        ) : (() => {
          const pair = matchOf(game);
          return pair ? (
            <FaceOff key={`m${game.step}`} game={game} pair={pair} tally={tallyOf(stepPicks, pair)} textOf={textOf} hue={hue} mine={mine}
              onPick={readOnly ? undefined : pick} share={share} left={left} />
          ) : null;
        })()}
        {/* One field for the whole game, so the seat changing never takes it, or the keyboard, from someone writing. */}
        {game.mode === "hotseat" && !readOnly && aim !== null && (
          <SeatField text={begun?.text ?? ""} own={cards.get(aim)?.card.by?.id === me.id} late={aim === seated ? null : textOf(aim)}
            onText={(text) => setDraft({ game: game.starts, card: aim, text })} onBuild={(text) => { build(aim, text); setDraft(null); }} />
        )}

        {game.mode === "bracket" && <BracketTree game={game} textOf={textOf} current={done || settled ? -1 : game.step} />}
        {game.mode === "battle" && !done && game.won.length > 0 && <Leaders game={game} textOf={textOf} />}
      </section>
      {chooserSheet}
    </>
  );
}

/** Dots for the matches played, one lit for the one on now. */
function Progress({ done, total }: { done: number; total: number }) {
  if (total <= 1 || total > 24) return null;
  return (
    <span class="game-progress" role="img" aria-label={`${done} of ${total} done`}>
      {Array.from({ length: total }, (_, i) => <span key={i} class={i < done ? "past" : i === done ? "now" : ""} />)}
    </span>
  );
}

/** The ring that drains as a match or a seat goes, with the time left inside. */
function TimerRing({ share, left, size = 56 }: { share: number; left: number; size?: number }) {
  const r = size / 2 - 4;
  const c = 2 * Math.PI * r;
  const last = left > 0 && left <= 5000;
  return (
    <span class={`game-ring${last ? " last" : ""}`} style={{ width: `${size}px`, height: `${size}px` }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
        <circle class="ring-track" cx={size / 2} cy={size / 2} r={r} />
        <circle class="ring-left" cx={size / 2} cy={size / 2} r={r} style={{ strokeDasharray: `${c}`, strokeDashoffset: `${c * (1 - Math.max(0, Math.min(1, share)))}` }} />
      </svg>
      <span class="ring-time" role="timer" aria-label={`${Math.ceil(left / 1000)} seconds left`}>{clockText(left)}</span>
    </span>
  );
}

/** The faces of the people who picked a side, as small dots in their colours (the newest pops in). */
function PickDots({ by, hue }: { by: readonly Pick[]; hue: (id: string) => number }) {
  const shown = by.slice(-12);
  return (
    <span class="pick-dots" aria-hidden="true">
      {shown.map((p) => <span key={p.by.id} class="pick-dot" data-peer-hue={hue(p.by.id)} title={p.by.name}>{initials(p.by.name)}</span>)}
      {by.length > shown.length && <span class="pick-more">+{by.length - shown.length}</span>}
    </span>
  );
}

/** Two cards face to face: press one to pick it (press again to change your mind until the match closes). */
function FaceOff({ game, pair, tally, textOf, hue, mine, onPick, result, share, left }: {
  game: Game; pair: readonly [string, string]; tally: Tally; textOf: (id: string) => string; hue: (id: string) => number;
  mine: string | null; onPick?: ((card: string) => void) | undefined; result?: { winner: string; flavour: Flavour }; share: number; left: number;
}) {
  const total = tally.a + tally.b;
  const lean = total === 0 ? 0.5 : tally.a / total;
  const seed = (id: string) => game.cards.indexOf(id) + 1;
  const side = (id: string, n: number, by: readonly Pick[], which: "a" | "b") => {
    const state = result ? (result.winner === "" ? "draw" : result.winner === id ? "won" : "lost") : mine === id ? "mine" : "";
    const label = `${oneLine(textOf(id), 120)}. ${picksText(n)}.${mine === id ? " Your pick." : ""}`;
    return (
      <button type="button" class={`duel-card ${which}${state ? ` ${state}` : ""}`} aria-pressed={result ? undefined : mine === id} aria-label={onPick && !result ? `Pick: ${label}` : label}
        disabled={!onPick || !!result} onClick={() => onPick?.(id)} data-card-ref={id}>
        {game.mode === "bracket" && <span class="face-seed">Seed {seed(id)}</span>}
        <span class="face-text">{textOf(id)}</span>
        <span class="face-foot">
          <PickDots by={by} hue={hue} />
          <span class="face-count">{picksText(n)}</span>
        </span>
        {state === "won" && <span class="face-crown" aria-hidden="true"><Icon name="star" size={14} /></span>}
      </button>
    );
  };
  return (
    <div class={`game-faceoff${result ? " settled" : ""}`}>
      <div class="face-row">
        {side(pair[0], tally.a, tally.aBy, "a")}
        <span class="face-vs" aria-hidden={result ? "true" : undefined}>
          {result ? <span class="vs-word">vs</span> : <TimerRing share={share} left={left} />}
        </span>
        {side(pair[1], tally.b, tally.bBy, "b")}
      </div>
      <div class="game-tug" aria-hidden="true" style={{ "--lean": lean.toFixed(3) } as JSX.CSSProperties}><span class="tug-a" /><span class="tug-b" /></div>
      {result ? (
        <p class={`game-verdict${result.flavour ? ` ${result.flavour}` : ""}`}>
          {result.flavour && <span class="verdict-tag">{FLAVOUR_TEXT[result.flavour]}</span>}
          {result.winner === "" ? (total === 0 ? "Nobody picked" : "Level") : `${Math.max(tally.a, tally.b)} to ${Math.min(tally.a, tally.b)}`}
        </p>
      ) : (
        <p class="game-hint muted">{onPick ? (mine ? "You can change your pick until the match closes." : "Pick the one you'd keep.") : "Watching the match."}</p>
      )}
    </div>
  );
}

/** The battle's top three so far, so the ladder is felt as it forms. */
function Leaders({ game, textOf }: { game: Game; textOf: (id: string) => string }) {
  const top = standingsOf(game).filter((s) => s.points > 0).slice(0, 3);
  if (top.length === 0) return null;
  return (
    <ol class="game-leaders" aria-label="Leading so far">
      {top.map((s, i) => <li key={s.card} style={{ "--i": i } as JSX.CSSProperties}><span class="lead-place">{i + 1}</span>{oneLine(textOf(s.card), 32)}<span class="muted"> · {s.points}</span></li>)}
    </ol>
  );
}

/** The bracket as it fills in: one column a round, the match on now lit. */
function BracketTree({ game, textOf, current }: { game: Game; textOf: (id: string) => string; current: number }) {
  const view = bracketOf(game.cards, game.won);
  const rounds = view.rounds.length;
  const name = (x: string | null | undefined) => (x === null ? "Bye" : x === undefined ? "To be decided" : oneLine(textOf(x), 26));
  const row = (s: Slot, x: string | null | undefined) => {
    const cls = x === null ? "bye" : x === undefined ? "tbd" : s.winner === undefined ? "" : s.winner === x ? "won" : "lost";
    return <span class={`slot-row ${cls}`}>{name(x)}</span>;
  };
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
    <ol class="game-bracket" aria-label="The bracket" tabIndex={0}>
      {view.rounds.map((round, r) => (
        <li class="bracket-round" key={r} aria-label={roundName(rounds - 1 - r, rounds)}>
          <span class="bracket-name muted">{roundName(rounds - 1 - r, rounds)}</span>
          {round.filter((s) => s.match >= 0 || r === 0).map((s, k) => (
            <div key={k} class={`bracket-slot${s.match === current ? " now" : ""}${s.match < 0 ? " pass" : ""}`}>{row(s, s.a)}{row(s, s.b)}</div>
          ))}
        </li>
      ))}
      {view.champion && <li class="bracket-round champ"><span class="bracket-name muted">Winner</span><div class="bracket-slot won"><span class="slot-row won"><Icon name="star" size={12} />{oneLine(textOf(view.champion), 26)}</span></div></li>}
    </ol>
  );
}

/** The hot seat: the card on now, the ring draining around it, and the builds landing as they are written. */
function HotSeat({ game, textOf, cardBy, me, builds, hue, share, left }: {
  game: Game; textOf: (id: string) => string; cardBy: (id: string) => Person | null; me: Person; builds: readonly (Build & { id: string })[]; hue: (id: string) => number;
  share: number; left: number;
}) {
  const card = game.cards[game.step] ?? "";
  const by = cardBy(card);
  const mineCard = by?.id === me.id;
  const who = mineCard ? "Your card is in the hot seat" : by ? `${by.name}'s card is in the hot seat` : "In the hot seat";
  return (
    <div class="game-seat">
      <div class="seat-card">
        <TimerRing share={share} left={left} size={44} />
        <div class="seat-words">
          <span class="seat-who">{who}</span>
          <p class="seat-text">{textOf(card)}</p>
          <span class="muted seat-count" aria-live="off">{buildsText(builds)}</span>
        </div>
      </div>
      <ul class="seat-builds" aria-label="Builds on this card">
        {builds.map((b, i) => (
          <li key={b.id} class="seat-build" data-peer-hue={hue(b.by.id)} style={{ "--k": i % 6 } as JSX.CSSProperties}>
            <span class="build-face" aria-hidden="true">{initials(b.by.name)}</span>
            <span class="build-text">{b.text}</span>
            <span class="sr-only"> from {b.by.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Where people build on the card in the hot seat. `late` names the card the words are for once its time is up. */
function SeatField({ text, own, late, onText, onBuild }: { text: string; own: boolean; late: string | null; onText: (text: string) => void; onBuild: (text: string) => void }) {
  const fieldId = useId();
  const send = (e: Event) => { e.preventDefault(); if (text.trim() !== "") onBuild(text); };
  return (
    <>
      {late !== null && <p class="game-hint muted" role="status">{`Time was up. This still goes to “${oneLine(late, 60)}”.`}</p>}
      <form class="seat-add" onSubmit={send}>
        <label class="sr-only" for={fieldId}>{late !== null ? `Build on “${oneLine(late, 60)}”` : own ? "Add to your own card" : "Build on this card"}</label>
        <input id={fieldId} class="inp" value={text} maxLength={BUILD_MAX} autoComplete="off"
          placeholder={own ? "Add to your own idea…" : "And what if…"} onInput={(e) => onText((e.currentTarget as HTMLInputElement).value)} />
        <Button type="submit" size="sm" kind="primary" disabled={text.trim() === ""} icon="send">Build</Button>
      </form>
    </>
  );
}

/** How the game came out: a podium for an idea battle, the champion of a bracket, or each seat with its builds. */
function Results({ game, textOf, builds, hue, canRun, onAgain }: {
  game: Game; textOf: (id: string) => string; builds: ReadonlyMap<string, readonly (Build & { id: string })[]>; hue: (id: string) => number; canRun: boolean; onAgain: () => void;
}) {
  const again = canRun ? <Button size="sm" kind="ghost" icon="refresh" onClick={onAgain}>Play another</Button> : null;
  if (game.mode === "bracket") {
    const view = bracketOf(game.cards, game.won);
    const champ = view.champion;
    const final = view.rounds[view.rounds.length - 1]?.[0];
    const runner = final && champ ? (final.a === champ ? final.b : final.a) : null;
    const upsets = game.won.reduce((n, w, i) => {
      const pair = matchOf(game, i);
      return pair && w !== "" && game.cards.indexOf(w) > game.cards.indexOf(pair[0] === w ? pair[1] : pair[0]) ? n + 1 : n;
    }, 0);
    return (
      <div class="game-results champ">
        <div class="champ-card">
          <span class="champ-confetti" aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <span key={i} data-peer-hue={i % 8} style={{ "--i": i } as JSX.CSSProperties} />)}</span>
          <span class="champ-label"><Icon name="star" size={14} />Wins the bracket</span>
          <p class="champ-text">{champ ? textOf(champ) : GONE}</p>
        </div>
        <p class="muted">{typeof runner === "string" ? `Runner-up: “${oneLine(textOf(runner), 60)}”. ` : ""}{upsets === 0 ? "No upsets." : upsets === 1 ? "1 upset on the way." : `${upsets} upsets on the way.`}</p>
        {again}
      </div>
    );
  }
  if (game.mode === "battle") {
    const table = standingsOf(game);
    const podium = table.slice(0, 3);
    const rest = table.slice(3);
    const order = podium.length === 3 ? [podium[1], podium[0], podium[2]] : podium;
    return (
      <div class="game-results ladder">
        <ol class="podium" aria-label="Top of the ladder">
          {order.map((s) => s && (
            <li key={s.card} class={`podium-step p${table.indexOf(s) + 1}`}>
              <span class="podium-place">{table.indexOf(s) + 1}</span>
              <span class="podium-text">{oneLine(textOf(s.card), 80)}</span>
              <span class="muted podium-score">{s.wins} won · {s.losses} lost{s.draws ? ` · ${s.draws} level` : ""}</span>
            </li>
          ))}
        </ol>
        {rest.length > 0 && (
          <ol class="ladder-rest" start={4}>
            {rest.map((s) => <li key={s.card}>{oneLine(textOf(s.card), 60)}<span class="muted"> · {s.points} {s.points === 1 ? "point" : "points"}</span></li>)}
          </ol>
        )}
        {again}
      </div>
    );
  }
  return (
    <div class="game-results seats">
      <ol class="seat-list">
        {game.cards.map((c) => {
          const list = builds.get(c) ?? [];
          return (
            <li key={c}>
              <details>
                <summary><span class="seat-sum">{oneLine(textOf(c), 70)}</span><span class="muted"> · {buildsText(list)}</span></summary>
                <ul class="seat-builds done">
                  {list.map((b) => <li key={b.id} class="seat-build" data-peer-hue={hue(b.by.id)}><span class="build-face" aria-hidden="true">{initials(b.by.name)}</span><span class="build-text">{b.text}</span><span class="sr-only"> from {b.by.name}</span></li>)}
                </ul>
              </details>
            </li>
          );
        })}
      </ol>
      {again}
    </div>
  );
}

/** The sheet that starts a game: which mode, and which cards (one lane's or the whole board's). */
function GameChooser({ board, veiled, onClose, onStart }: { board: Board; veiled: boolean; onClose: () => void; onStart: (mode: GameMode, ids: string[]) => void }) {
  const [mode, setMode] = useState<GameMode>("battle");
  const [from, setFrom] = useState<string>("");
  const source = from === "" ? allCards(board) : board.lanes.find((l) => l.lane.id === from)?.cards ?? [];
  const ids = gameCards(mode, source, veiled);
  const problem = cannotStart(mode, ids.length);
  const options = [{ value: "", label: `The whole board (${cardsText(board.cards)})` }, ...board.lanes.map((l) => ({ value: l.lane.id, label: `${l.lane.title} (${cardsText(l.cards.length)})` }))];
  const move = (e: KeyboardEvent) => {
    const i = GAME_MODES.indexOf(mode);
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = GAME_MODES[(i + step + GAME_MODES.length) % GAME_MODES.length] as GameMode;
    setMode(n);
    requestAnimationFrame(() => (e.currentTarget as HTMLElement | null)?.parentElement?.querySelector<HTMLElement>(`[data-mode="${n}"]`)?.focus());
  };
  const what = problem ?? (mode === "hotseat" ? `${ids.length} ${ids.length === 1 ? "seat" : "seats"}, a minute each.` : `${cardsText(ids.length)} will play${source.length > ids.length ? `, the ${veiled ? "first" : "most voted"} ${ids.length}` : ""}.`);
  return (
    <Dialog title="Play a game" sub="A game runs over this session's cards, for everyone here. Picks are never votes." onClose={onClose} width={520} class="game-sheet"
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={problem !== null} onClick={() => onStart(mode, ids)}>{`Start ${MODE_NAME[mode].toLowerCase()}`}</Button></>}>
      <div class="game-modes" role="radiogroup" aria-label="Game">
        {GAME_MODES.map((m) => (
          // biome-ignore lint/a11y/useSemanticElements: a tile with an icon, a name and a line is one radio; native radios cannot hold that layout without a hidden input and a label per tile.
          <button key={m} type="button" role="radio" data-mode={m} aria-checked={mode === m} tabIndex={mode === m ? 0 : -1} class={`game-mode ${m}${mode === m ? " on" : ""}`}
            onClick={() => setMode(m)} onKeyDown={move}>
            <span class="mode-icon" aria-hidden="true"><Icon name={MODE_ICON[m]} size={18} /></span>
            <strong>{MODE_NAME[m]}</strong>
            <span class="muted">{MODE_LINE[m]}</span>
          </button>
        ))}
      </div>
      <Select label="Cards from" value={from} options={options} onChange={setFrom} />
      <p class={`game-what${problem ? " warn" : " muted"}`} role="status">{what}</p>
    </Dialog>
  );
}

