// Warm-ups (Labs, warmup.ts): the dealt warm-up whoever runs the session is about to start, and the live panel above the
// board on which everyone answers and watches the room answer.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Icon, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { clockText, leftText } from "./round";
import { LANES, type Kind } from "./model";
import {
  answeredText, cloudOf, deal, foldWord, dealProblem, GAME_HINT, GAME_ICON, GAME_NAME, GAME_OPTIONS, GAME_SECONDS, leanOf, namesText,
  RESULT_LANE, tallyOf, WARM_LIMITS, warmOn, warmupLab, withMe, withMeText, type Game, type WarmAnswer, type Warmup,
} from "./warmup";

/** Creative's `labsWarmups` setting, followed live; off when Creative is not hosted. */
export function useWarmupLab(): boolean {
  const [on, setOn] = useState(() => { try { return warmupLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(warmupLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** The longest a timer may wait: a browser fires a longer one at once. */
const MAX_WAIT = 2 ** 31 - 1;

/** Whether the warm-up is on, drawn again only when it starts or ends: the panel's own clock ticks without the board. */
export function useWarmLive(w: Warmup | null): boolean {
  const [, tick] = useState(0);
  const now = Date.now();
  const live = warmOn(w, now);
  const next = w === null ? null : now < w.starts ? w.starts : now < w.ends ? w.ends : null;
  useEffect(() => {
    if (next === null) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.min(MAX_WAIT, Math.max(0, next - Date.now()) + 20));
    return () => clearTimeout(t);
  }, [next]);
  return live;
}

/** The time now, once a second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return on ? now : Date.now();
}

// ---------------------------------------------------------------- dealing one

/** A warm-up dealt for whoever runs the session: the prompt is ready, Shuffle deals another, every word can be changed,
 *  and Start begins it for everyone. Nobody else sees it until it starts. */
export function WarmDeal({ game, kind, onStart, onCancel }: {
  game: Game; kind: Kind; onStart: (ask: string, options: string[]) => void; onCancel: () => void;
}) {
  const [n, setN] = useState(0);
  const [ask, setAsk] = useState(() => deal(game, kind, 0).ask);
  const [options, setOptions] = useState(() => padded(game, deal(game, kind, 0).options));
  const [tried, setTried] = useState(false);
  const start = useRef<HTMLButtonElement | null>(null);
  // The keyboard lands on Start, so Enter starts the dealt warm-up at once: a warm-up takes seconds, not a form.
  useLayoutEffect(() => { start.current?.focus(); }, [game]);
  useEffect(() => { // A new game dealt from the menu starts from its own first prompt.
    const p = deal(game, kind, 0);
    setN(0); setAsk(p.ask); setOptions(padded(game, p.options)); setTried(false);
  }, [game, kind]);
  const shuffle = () => {
    const p = deal(game, kind, n + 1);
    setN(n + 1); setAsk(p.ask); setOptions(padded(game, p.options)); setTried(false);
  };
  const problem = dealProblem(game, ask, options);
  const go = () => { setTried(true); if (problem === null) onStart(ask, options); };
  const max = GAME_OPTIONS[game].max;
  return (
    <section class={`warm warm-deal warm-${game}`} aria-label={`New warm-up: ${GAME_NAME[game]}`}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
      <header class="warm-head">
        <span class="warm-badge"><Icon name={GAME_ICON[game]} size={13} />{GAME_NAME[game]}</span>
        <span class="muted warm-hint">{`${GAME_HINT[game]} · ${GAME_SECONDS[game]} seconds`}</span>
        <span class="grow" />
        <IconButton icon="x" label="Cancel the warm-up" onClick={onCancel} />
      </header>
      {/* Drawn again for each prompt dealt, so Shuffle is seen turning a new card over. */}
      <div key={n} class="warm-dealt">
        <input class="inp warm-ask-field" aria-label="What the warm-up asks" value={ask} maxLength={WARM_LIMITS.ask}
          onInput={(e) => setAsk(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); go(); } }} />
        {max > 0 && (
          <div class="warm-deal-options">
            {options.map((o, i) => (
              <input key={i} class="inp" aria-label={`Answer ${i + 1}${i >= GAME_OPTIONS[game].min ? " (can be left empty)" : ""}`} value={o} maxLength={WARM_LIMITS.option}
                placeholder={i >= GAME_OPTIONS[game].min ? "Another answer" : undefined}
                onInput={(e) => { const v = e.currentTarget.value; setOptions((list) => list.map((x, j) => (j === i ? v : x))); }}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); go(); } }} />
            ))}
          </div>
        )}
      </div>
      {tried && problem && <p class="warm-problem" role="alert">{problem}</p>}
      <footer class="warm-foot">
        <Button kind="ghost" size="sm" icon="refresh" onClick={shuffle}>Shuffle</Button>
        <span class="grow" />
        <button ref={start} type="button" class="btn primary sm" onClick={go}><Icon name="play" size={14} />Start for everyone</button>
      </footer>
    </section>
  );
}

/** A pick game's answers with room to add more: a poll shows four places, the empty ones left out when it starts. */
function padded(game: Game, options: readonly string[]): string[] {
  const max = GAME_OPTIONS[game].max;
  return Array.from({ length: max }, (_, i) => options[i] ?? "");
}

// ---------------------------------------------------------------- playing it

/** How many faces a side or an answer shows; more say "+N". */
const FACES = 5;
function Faces({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  const shown = names.slice(-FACES);
  return (
    <span class="warm-faces" aria-hidden="true">
      {shown.map((name, i) => <span key={`${name}-${i}`} class="warm-face"><Avatar name={name} size={18} /></span>)}
      {names.length > FACES && <span class="warm-more">+{names.length - FACES}</span>}
    </span>
  );
}

/** The live warm-up, and its result once it is over: everyone answers here and sees the room answer as it happens. */
export function WarmPanel({ warm, answers, me, kind, canRun, readonly, onAnswer, onFinish, onLand, onClose }: {
  warm: Warmup; answers: readonly WarmAnswer[]; me: string; kind: Kind; canRun: boolean; readonly: boolean;
  onAnswer: (a: { pick: number } | { word: string }) => void; onFinish: () => void; onLand: () => void; onClose: () => void;
}) {
  const live = useWarmLive(warm);
  const now = useNow(live);
  const total = warm.ends - warm.starts;
  const left = Math.max(0, warm.ends - now);
  const mine = answers.find((a) => a.by.id === me);
  const others = withMe(answers, me);
  const can = live && !readonly;
  const lane = LANES[kind].find((l) => l.id === RESULT_LANE[kind])?.title ?? "the first lane";
  // The result lands on the board while this panel is showing: a copy of it drops towards the board.
  const [flying, setFlying] = useState(false);
  const wasLanded = useRef(warm.landed === true);
  useEffect(() => {
    if (warm.landed && !wasLanded.current) setFlying(true);
    wasLanded.current = warm.landed === true;
  }, [warm.landed]);
  return (
    <section class={`warm warm-${warm.game}${live ? " on" : " over"}${left <= 5000 && live ? " last" : ""}`} aria-label={`Warm-up: ${GAME_NAME[warm.game]}`}>
      <header class="warm-head">
        <span class="warm-badge"><Icon name={GAME_ICON[warm.game]} size={13} />{GAME_NAME[warm.game]}</span>
        <span class="muted warm-count">{live ? answeredText(answers.length) : `Over · ${answeredText(answers.length)}`}</span>
        <span class="grow" />
        {live && <span class="warm-clock" role="timer" aria-label={leftText(left)} title={leftText(left)}>{clockText(left)}</span>}
        {live && canRun && <Button size="sm" kind="ghost" onClick={onFinish}>Finish now</Button>}
        {!live && <IconButton icon="x" label="Close the warm-up" onClick={onClose} />}
      </header>
      <h2 class="warm-ask">{warm.ask}</h2>
      {warm.game === "pair" && <PairBody warm={warm} answers={answers} mine={mine} can={can} live={live} onAnswer={onAnswer} />}
      {warm.game === "poll" && <PollBody warm={warm} answers={answers} mine={mine} can={can} live={live} onAnswer={onAnswer} />}
      {warm.game === "word" && <WordBody answers={answers} mine={mine} can={can} onAnswer={onAnswer} />}
      <p class="warm-you muted" aria-live="polite">{withMeText(warm, mine, others)}</p>
      {!live && (
        <p class="warm-landed">
          {warm.landed
            ? <><Icon name="check" size={13} />{`On the board, in ${lane}`}</>
            : canRun ? <Button size="sm" icon="note" onClick={onLand}>Put it on the board</Button> : <span class="muted">The result goes on the board in a moment.</span>}
        </p>
      )}
      {flying && <span class="warm-fly" aria-hidden="true" onAnimationEnd={() => setFlying(false)}><Icon name="note" size={12} />{warm.ask}</span>}
      {live && <span class="warm-line" aria-hidden="true" style={{ "--warm-left": (total > 0 ? left / total : 0).toFixed(4) } as JSX.CSSProperties} />}
    </section>
  );
}

type BodyProps = { warm: Warmup; answers: readonly WarmAnswer[]; mine: WarmAnswer | undefined; can: boolean; live: boolean; onAnswer: (a: { pick: number }) => void };

/** This or that: two sides, and a knot on a rope between them that the room's picks pull one way or the other. */
function PairBody({ warm, answers, mine, can, live, onAnswer }: BodyProps) {
  const t = tallyOf(warm, answers);
  const lean = leanOf(t);
  const [a = "", b = ""] = warm.options ?? [];
  const winner = !live && t.total > 0 && t.counts[0] !== t.counts[1] ? ((t.counts[0] ?? 0) > (t.counts[1] ?? 0) ? 0 : 1) : null;
  const side = (i: 0 | 1, word: string) => (
    <button type="button" class={`warm-side side-${i}${mine?.pick === i ? " mine" : ""}${winner === i ? " won" : ""}`} aria-pressed={mine?.pick === i} disabled={!can}
      aria-label={`${word}, ${t.counts[i] ?? 0} picked`} onClick={() => onAnswer({ pick: i })}>
      <span class="warm-side-word">{word}</span>
      {/* Drawn again for each new pick, so the number is seen to change. */}
      <span key={t.counts[i]} class="warm-side-n" aria-hidden="true">{t.counts[i] ?? 0}</span>
      <Faces names={t.who[i] ?? []} />
    </button>
  );
  return (
    <>
      <div class="warm-pair">
        {side(0, a)}
        <span class="warm-or" aria-hidden="true">or</span>
        {side(1, b)}
      </div>
      <div class="warm-rope" role="img" aria-label={t.total === 0 ? "Nobody has picked a side yet" : `${a} ${t.counts[0]}, ${b} ${t.counts[1]}`}>
        <span class="warm-rope-mid" aria-hidden="true" />
        <span key={t.total} class="warm-knot" aria-hidden="true" style={{ "--lean": lean.toFixed(4) } as JSX.CSSProperties} />
      </div>
    </>
  );
}

/** Quick poll: one row for each answer, with a bar that grows as people pick it. */
function PollBody({ warm, answers, mine, can, live, onAnswer }: BodyProps) {
  const t = tallyOf(warm, answers);
  const most = Math.max(0, ...t.counts);
  return (
    <ul class="warm-poll">
      {(warm.options ?? []).map((o, i) => {
        const n = t.counts[i] ?? 0;
        const share = t.total > 0 ? n / t.total : 0;
        return (
          <li key={i}>
            <button type="button" class={`warm-opt${mine?.pick === i ? " mine" : ""}${!live && n > 0 && n === most ? " won" : ""}`} aria-pressed={mine?.pick === i} disabled={!can}
              aria-label={`${o}, ${n} picked`} onClick={() => onAnswer({ pick: i })} style={{ "--share": share.toFixed(4) } as JSX.CSSProperties}>
              <span class="warm-bar" aria-hidden="true" />
              <span class="warm-opt-word">{o}</span>
              <Faces names={t.who[i] ?? []} />
              <span key={n} class="warm-opt-n" aria-hidden="true">{n}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** One word: a field to say it, and the cloud the room's words gather into, a word growing each time it is said again. */
function WordBody({ answers, mine, can, onAnswer }: { answers: readonly WarmAnswer[]; mine: WarmAnswer | undefined; can: boolean; onAnswer: (a: { word: string }) => void }) {
  const [word, setWord] = useState("");
  const [changing, setChanging] = useState(false);
  const cloud = cloudOf(answers);
  const mineFold = mine?.word === undefined ? undefined : foldWord(mine.word);
  // Changing your word puts the keyboard back in the box, without the page-load focus an autofocus attribute would ask for.
  const sayBox = useRef<HTMLInputElement | null>(null);
  useEffect(() => { if (changing) sayBox.current?.focus(); }, [changing]);
  const say = (e: Event) => {
    e.preventDefault();
    const w = word.trim();
    if (!w) return;
    onAnswer({ word: w });
    setWord("");
    setChanging(false);
  };
  return (
    <>
      {can && (!mine || changing) && (
        <form class="warm-say" onSubmit={say}>
          <input class="inp" aria-label="Your word" placeholder="One word" value={word} maxLength={WARM_LIMITS.word} autoComplete="off" ref={sayBox}
            onInput={(e) => setWord(e.currentTarget.value)} />
          <Button type="submit" kind="primary" size="sm" icon="send" disabled={!word.trim()}>Say it</Button>
        </form>
      )}
      {can && mine && !changing && <Button kind="ghost" size="sm" class="warm-change" onClick={() => setChanging(true)}>Change my word</Button>}
      {cloud.length > 0 && (
        <ul class="warm-cloud" aria-label="Words said so far">
          {cloud.map((c) => (
            <li key={foldWord(c.word)} class={`warm-word${mineFold === foldWord(c.word) ? " mine" : ""}`}
              style={{ "--n": Math.min(c.n, 5) } as JSX.CSSProperties} title={namesText(c.who, 4)}>
              <span key={c.n} class="warm-word-in">{c.word}</span>
              {c.n > 1 && <span class="warm-word-n">{`×${c.n}`}</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
