// Warm-ups (Labs, warmup.ts): the dealt warm-up whoever runs the session is about to start, and the live panel above the
// board on which everyone answers and watches the room answer.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Icon, IconButton } from "@mini/kit";
import { StripFold } from "./StripFold";
import { mini, type LiveSession } from "@mini/sdk";
import { clockText, leftText } from "./round";
import { useLanes } from "./lanesHere";
import type { Kind } from "./model";
import { roomNow } from "./roomClock";
import {
  answeredText, cloudOf, deal, endOf, foldWord, dealProblem, GAME_HINT, GAME_ICON, GAME_NAME, GAME_OPTIONS, GAME_SECONDS, leanOf, namesText,
  penOf, RESULT_LANE, resultBody, resultCardId, sprintOf, tallyOf, TURN_MS, WARM_LIMITS, warmOn, warmupLab, withMe, withMeText, type Game, type WarmAnswer, type Warmup,
} from "./warmup";
import { LIMITS } from "./model";

/** Creative's `labsWarmups` setting, followed live; off when Creative is not hosted. */
export function useWarmupLab(): boolean {
  const [on, setOn] = useState(() => { try { return warmupLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(warmupLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** The longest a timer may wait: a browser fires a longer one at once. */
const MAX_WAIT = 2 ** 31 - 1;

/** Whether the warm-up is on, drawn again only when it starts or ends: the panel's own clock ticks without the board.
 *  Pass the pen ends with its last turn, which its lines can bring sooner than its time. */
export function useWarmLive(w: Warmup | null, answers: readonly WarmAnswer[] = []): boolean {
  const [, tick] = useState(0);
  const now = roomNow();
  const end = w === null ? 0 : endOf(w, answers);
  const live = warmOn(w, now, end);
  const next = w === null ? null : now < w.starts ? w.starts : now < end ? end : null;
  useEffect(() => {
    if (next === null) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.min(MAX_WAIT, Math.max(0, next - roomNow()) + 20));
    return () => clearTimeout(t);
  }, [next]);
  return live;
}

/** The time now, once a second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => roomNow());
  useEffect(() => {
    if (!on) return;
    setNow(roomNow());
    const t = setInterval(() => setNow(roomNow()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return on ? now : roomNow();
}

// ---------------------------------------------------------------- dealing one

/** A warm-up dealt for whoever runs the session: the prompt is ready, Shuffle deals another, every word can be changed,
 *  and Start begins it for everyone. Nobody else sees it until it starts. */
export function WarmDeal({ game, kind, from = 0, onStart, onCancel }: {
  game: Game; kind: Kind; from?: number; onStart: (ask: string, options: string[]) => void; onCancel: () => void;
}) {
  const [n, setN] = useState(from);
  const [ask, setAsk] = useState(() => deal(game, kind, from).ask);
  const [options, setOptions] = useState(() => padded(game, deal(game, kind, from).options));
  const [tried, setTried] = useState(false);
  const start = useRef<HTMLButtonElement | null>(null);
  // The keyboard lands on Start, so Enter starts the dealt warm-up at once: a warm-up takes seconds, not a form.
  useLayoutEffect(() => { start.current?.focus(); }, [game]);
  useEffect(() => { // A new game dealt from the menu starts from its own first prompt; Play again from the next one.
    const p = deal(game, kind, from);
    setN(from); setAsk(p.ask); setOptions(padded(game, p.options)); setTried(false);
  }, [game, kind, from]);
  const shuffle = () => {
    const p = deal(game, kind, n + 1);
    setN(n + 1); setAsk(p.ask); setOptions(padded(game, p.options)); setTried(false);
  };
  const problem = dealProblem(game, ask, options);
  const go = () => { setTried(true); if (problem === null) onStart(ask, options); };
  const max = GAME_OPTIONS[game].max;
  return (
    <section class="warm warm-deal" data-game={game} aria-label={`New warm-up: ${GAME_NAME[game]}`}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); onCancel(); } }}>
      <header class="warm-head">
        <span class="warm-badge"><Icon name={GAME_ICON[game]} size={13} />{GAME_NAME[game]}</span>
        <span class="muted warm-hint">{`${GAME_HINT[game]} · ${GAME_SECONDS[game]} seconds${game === "pen" ? " a turn" : ""}`}</span>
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

/** What a person gives a warm-up: a pick, a word, or their line for a turn of Pass the pen. */
export type WarmGive = { pick: number } | { word: string } | { line: string; n: number };

/** The live warm-up, and its result once it is over: everyone answers here and sees the room answer as it happens. */
/** How long after the result lands the panel folds, when the flying copy does not say so first. */
const FOLD_AFTER_MS = 1600;

export function WarmPanel({ warm, answers, me, kind, canRun, readonly, onAnswer, onIdea, onFinish, onLand, onClose, onAgain }: {
  warm: Warmup; answers: readonly WarmAnswer[]; me: string; kind: Kind; canRun: boolean; readonly: boolean;
  onAnswer: (a: WarmGive) => void; onIdea: (text: string) => void; onFinish: () => void; onLand: () => void; onClose: () => void;
  /** Deal the same game again, with a new prompt; for whoever runs the session, once this one is over. */
  onAgain?: () => void;
}) {
  const live = useWarmLive(warm, answers);
  const lanes = useLanes(kind);
  const now = useNow(live);
  // Pass the pen's clock is the turn's: each turn has its own 20 seconds.
  const pen = warm.game === "pen" ? penOf(warm, answers, now) : null;
  const from = pen && live ? pen.until - TURN_MS : warm.starts;
  const to = pen && live ? pen.until : endOf(warm, answers);
  const total = to - from;
  const left = Math.max(0, to - now);
  const mine = answers.find((a) => a.by.id === me);
  const others = withMe(answers, me);
  const can = live && !readonly;
  const lane = (lanes.find((l) => l.id === RESULT_LANE[kind]) ?? lanes[0])?.title ?? "the first lane";
  // The result lands on the board while this panel is showing: a copy of it drops towards the board.
  const [flying, setFlying] = useState(false);
  const wasLanded = useRef(warm.landed === true);
  useEffect(() => {
    if (warm.landed && !wasLanded.current) setFlying(true);
    wasLanded.current = warm.landed === true;
  }, [warm.landed]);
  // Once its result is on the board the panel folds down to one line, so the board has the room again. Someone who
  // arrives after it landed sees it folded; the arrow opens it again.
  const [folded, setFolded] = useState(warm.landed === true && !live);
  useEffect(() => { if (live) setFolded(false); }, [live]);
  // An idea still being written when the time is up: the panel stays open until it is added or cleared.
  const [unsent, setUnsent] = useState(false);
  const fold = !live && folded && !unsent;
  // The copy of the result flies to its card on the board when that card can be seen, else it drops towards the board.
  const fly = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const chip = fly.current;
    if (!flying || !chip) return;
    const card = document.querySelector<HTMLElement>(`[data-card="${CSS.escape(resultCardId(warm.key))}"]`);
    if (!card) return;
    const from = chip.getBoundingClientRect();
    const to = card.getBoundingClientRect();
    if (to.width === 0 || to.bottom < 0 || to.top > window.innerHeight) return;
    chip.style.setProperty("--fly-x", `${Math.round(to.left + to.width / 2 - (from.left + from.width / 2))}px`);
    chip.style.setProperty("--fly-y", `${Math.round(to.top + to.height / 2 - (from.top + from.height / 2))}px`);
  }, [flying, warm.key]);
  // Time is up and the answers are off: the browser would drop the keyboard with the one that had it. The panel takes it.
  const panel = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (!can && at?.matches(":disabled") && panel.current?.contains(at)) panel.current.focus({ preventScroll: true });
  }, [can]);
  const landedAt = () => { setFlying(false); setFolded(true); };
  // Without motion the copy never flies: fold once it would have landed.
  useEffect(() => {
    if (!flying) return;
    const t = setTimeout(landedAt, FOLD_AFTER_MS);
    return () => clearTimeout(t);
  }, [flying]);
  return (
    <section ref={panel} tabIndex={-1} data-game={warm.game} class={`warm${live ? " on" : " over"}${left <= 5000 && live ? " last" : ""}${fold ? " folded" : ""}`} aria-label={`Warm-up: ${GAME_NAME[warm.game]}`}>
      <header class="warm-head">
        <span class="warm-badge"><Icon name={GAME_ICON[warm.game]} size={13} />{GAME_NAME[warm.game]}</span>
        <span class="muted warm-count">{live ? countText(warm, answers, pen) : `Over · ${countText(warm, answers, pen)}`}</span>
        <span class="grow" />
        {live && <span class="warm-clock" role="timer" aria-label={leftText(left)} title={leftText(left)}>{clockText(left)}</span>}
        {live && canRun && <Button size="sm" kind="ghost" onClick={onFinish}>Finish now</Button>}
        {!live && canRun && !readonly && onAgain && (
          <Button size="sm" kind="ghost" icon={GAME_ICON[warm.game]} onClick={onAgain}>Play again</Button>
        )}
        {!live && warm.landed && !unsent && (
          <StripFold what="the warm-up" folded={fold} onFold={setFolded} />
        )}
        {!live && <IconButton icon="x" label="Close the warm-up" onClick={onClose} />}
      </header>
      {fold && (
        <p class="warm-summary">
          <Icon name="check" size={13} />
          <span class="warm-summary-text">{resultBody(warm, answers)}</span>
          <span class="muted warm-summary-where">{`On the board, in ${lane}`}</span>
        </p>
      )}
      <div class="warm-fold" aria-hidden={fold ? "true" : undefined} inert={fold}>
        <div class="warm-fold-in">
          <h2 class="warm-ask">{warm.ask}</h2>
          {warm.game === "pair" && <PairBody warm={warm} answers={answers} mine={mine} can={can} live={live} onAnswer={onAnswer} />}
          {warm.game === "poll" && <PollBody warm={warm} answers={answers} mine={mine} can={can} live={live} onAnswer={onAnswer} />}
          {warm.game === "word" && <WordBody answers={answers} mine={mine} can={can} onAnswer={onAnswer} />}
          {warm.game === "sprint" && <SprintBody warm={warm} answers={answers} me={me} can={can} live={live} lane={lane} late={!live && !readonly} onIdea={onIdea} onUnsent={setUnsent} />}
          {pen && <PenBody warm={warm} pen={pen} me={me} can={can} live={live} onAnswer={onAnswer} />}
          {!pen && warm.game !== "sprint" && <p class="warm-you muted" aria-live="polite">{withMeText(warm, mine, others)}</p>}
          {!live && (warm.landed || answers.length > 0) && (
            <p class="warm-landed">
              {warm.landed
                ? <><Icon name="check" size={13} />{`On the board, in ${lane}`}</>
                : canRun ? <Button size="sm" icon="note" onClick={onLand}>Put it on the board</Button> : <span class="muted">The result goes on the board in a moment.</span>}
            </p>
          )}
        </div>
      </div>
      {flying && <span ref={fly} class="warm-fly" aria-hidden="true" onAnimationEnd={landedAt}><Icon name="note" size={12} />{warm.ask}</span>}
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
  // "Say it" takes the box and itself away once the word is in: the keyboard goes to "Change my word", which takes their place.
  const said = useRef(false);
  useLayoutEffect(() => {
    if (!said.current || !mine || changing) return;
    said.current = false;
    const at = document.activeElement;
    if (!at || at === document.body || at.matches(":disabled")) document.querySelector<HTMLElement>(".creative-app .warm-change")?.focus({ preventScroll: true });
  });
  const say = (e: Event) => {
    e.preventDefault();
    const w = word.trim();
    if (!w) return;
    said.current = true;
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

/** The count beside the game's name: people who answered, ideas so far, or turns taken. */
function countText(w: Warmup, answers: readonly WarmAnswer[], pen: ReturnType<typeof penOf> | null): string {
  if (w.game === "sprint") return answers.length === 1 ? "1 idea" : `${answers.length} ideas`;
  if (pen) return `Turn ${Math.min(pen.turn + 1, w.turns?.length ?? 0)} of ${w.turns?.length ?? 0}`;
  return answeredText(answers.length);
}

/** The kit's presence hue for a person: the same person, the same colour, on every device. */
const hueOf = (id: string): number => [...id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 997, 7) % 8;

/** Idea sprint: a goal the room fills together, a dot in its writer's colour for each idea, and a field that keeps the
 *  keyboard so ideas can come one after another. Each idea is a real card on the board the moment it is added. */
function SprintBody({ warm, answers, me, can, live, lane, late, onIdea, onUnsent }: {
  warm: Warmup; answers: readonly WarmAnswer[]; me: string; can: boolean; live: boolean; lane: string;
  /** The time is up, and this person may still add the idea they were writing. */
  late: boolean; onIdea: (text: string) => void; onUnsent: (writing: boolean) => void;
}) {
  const s = sprintOf(warm, answers);
  const reached = s.total >= s.goal;
  const [idea, setIdea] = useState("");
  const box = useRef<HTMLInputElement | null>(null);
  const writing = idea.trim() !== "";
  useLayoutEffect(() => { onUnsent(late && writing); }, [late, writing]);
  // Reaching the goal is a moment: the meter glows once, for everyone at the same time.
  const [cheer, setCheer] = useState(false);
  const wasReached = useRef(reached);
  useEffect(() => {
    if (reached && !wasReached.current && live) setCheer(true);
    wasReached.current = reached;
  }, [reached, live]);
  const mineN = s.people.find((p) => p.person.id === me)?.n ?? 0;
  const add = (e: Event) => {
    e.preventDefault();
    const text = idea.trim();
    if (!text) return;
    onIdea(text);
    setIdea("");
    // Once the time is up the field goes with the last idea; the panel keeps the keyboard, never a card under it.
    if (late) box.current?.closest<HTMLElement>("section.warm")?.focus({ preventScroll: true });
    else box.current?.focus();
  };
  const dots = answers.slice(-s.goal * 2);
  return (
    <>
      <div class={`warm-goal${reached ? " reached" : ""}${cheer ? " cheer" : ""}`} role="img" aria-label={`${s.total} of ${s.goal} ideas`}
        style={{ "--share": Math.min(1, s.total / s.goal).toFixed(4), "--goal": s.goal } as JSX.CSSProperties} onAnimationEnd={() => setCheer(false)}>
        <span class="warm-goal-fill" aria-hidden="true" />
        <span class="warm-goal-dots" aria-hidden="true">
          {dots.map((a) => <span key={`${a.by.id}-${a.at}-${a.word}`} class="warm-dot" data-peer-hue={hueOf(a.by.id)} />)}
        </span>
      </div>
      <p class="warm-goal-text" aria-live="polite">
        <span key={s.total} class="warm-goal-n">{s.total}</span>
        {reached ? ` ${s.total === 1 ? "idea" : "ideas"}. Goal of ${s.goal} reached!` : ` of ${s.goal} ideas. Can we get there?`}
      </p>
      {late && writing && <p class="warm-you muted" role="status">Time is up. You can still add this idea.</p>}
      {(can || (late && writing)) && (
        <form class="warm-say" onSubmit={add}>
          <input class="inp" ref={box} aria-label="An idea" placeholder={`An idea, straight onto ${lane}`} value={idea} maxLength={LIMITS.text} autoComplete="off"
            onInput={(e) => setIdea(e.currentTarget.value)} />
          <Button type="submit" kind="primary" size="sm" icon="plus" disabled={!idea.trim()}>Add</Button>
        </form>
      )}
      {s.people.length > 0 && (
        <ul class="warm-tally" aria-label="Ideas from each person">
          {s.people.slice(0, 6).map((p) => (
            <li key={p.person.id} class={p.person.id === me ? "mine" : undefined}>
              <Avatar name={p.person.name} size={18} />
              <span>{p.person.id === me ? "You" : p.person.name}</span>
              <span key={p.n} class="warm-tally-n">{p.n}</span>
            </li>
          ))}
        </ul>
      )}
      {!live && mineN > 0 && <p class="warm-you muted">{`You added ${mineN === 1 ? "1 idea" : `${mineN} ideas`}.`}</p>}
    </>
  );
}

/** Pass the pen: the people in turn, the pen moving from face to face, and the lines growing into one piece. Whoever
 *  holds the pen writes; everyone else watches the line arrive. */
function PenBody({ warm, pen, me, can, live, onAnswer }: {
  warm: Warmup; pen: ReturnType<typeof penOf>; me: string; can: boolean; live: boolean; onAnswer: (a: WarmGive) => void;
}) {
  const turns = warm.turns ?? [];
  const mine = live && pen.holder?.id === me;
  const [line, setLine] = useState("");
  const box = useRef<HTMLInputElement | null>(null);
  // The pen arriving with you puts the keyboard in the box.
  useEffect(() => { if (mine && can) box.current?.focus(); }, [mine, can, pen.turn]);
  const pass = (e: Event) => {
    e.preventDefault();
    const text = line.trim();
    if (!text || !mine) return;
    onAnswer({ line: text, n: pen.turn });
    setLine("");
  };
  const next = turns[pen.turn + 1];
  return (
    <>
      <ol class="warm-turns" aria-label="Who holds the pen, in turn" style={{ "--at": Math.min(pen.turn, turns.length - 1), "--count": turns.length } as JSX.CSSProperties}>
        {turns.map((p, i) => (
          <li key={i} class={`${i < pen.turn ? (pen.lines[i] ? "done" : "passed") : i === pen.turn && live ? "now" : ""}${p.id === me ? " me" : ""}`}
            aria-current={i === pen.turn && live ? "step" : undefined} title={p.name}>
            <Avatar name={p.name} size={22} />
            <span class="sr-only">{`${p.name}${i < pen.turn ? (pen.lines[i] ? ", wrote a line" : ", passed") : i === pen.turn && live ? ", holds the pen" : ""}`}</span>
          </li>
        ))}
        {live && <span class="warm-pen" aria-hidden="true"><Icon name="edit" size={12} /></span>}
      </ol>
      <ol class="warm-lines" aria-label="The lines so far">
        {pen.lines.map((l, i) => l
          ? <li key={i} class="warm-line-in"><span>{l.line}</span><span class="muted warm-line-by">{turns[i]?.id === me ? "You" : turns[i]?.name}</span></li>
          : <li key={i} class="warm-line-skip muted">{`${turns[i]?.name ?? "Someone"} passed`}</li>)}
        {live && !mine && pen.holder && <li class="warm-line-wait muted" aria-live="polite">{`${pen.holder.name} is writing`}<span class="warm-dots" aria-hidden="true"><i /><i /><i /></span></li>}
      </ol>
      {mine && can && (
        <form class="warm-say" onSubmit={pass}>
          <input class="inp" ref={box} aria-label="Your line" placeholder={pen.lines.some(Boolean) ? "Carry it on" : "Start it off"} value={line} maxLength={WARM_LIMITS.line} autoComplete="off"
            onInput={(e) => setLine(e.currentTarget.value)} />
          <Button type="submit" kind="primary" size="sm" icon="send" disabled={!line.trim()}>{next ? `Pass to ${next.id === me ? "yourself" : next.name}` : "Finish it"}</Button>
        </form>
      )}
      {live && mine && <p class="warm-you" aria-live="polite">You have the pen.</p>}
    </>
  );
}

/** The games a quiet board offers first: the quickest to join, then the one that fills the board. */
const OFFERED: readonly Game[] = ["pair", "word", "sprint"];

/** An empty board with people on it, or a planned session that people are gathering for: an offer to warm up, for
 *  whoever runs the session. One press deals the game; Not now puts the offer away for this visit. On an empty board it
 *  goes by itself once a card or a warm-up is there; while people wait, until a warm-up has been played. */
export function WarmOffer({ people, waiting = false, onPick, onDismiss }: {
  people: readonly { id: string; name: string; hue?: number }[];
  /** The session is planned and has not started: people are gathering for it, so the offer passes the wait. */
  waiting?: boolean;
  onPick: (game: Game) => void; onDismiss: () => void;
}) {
  const shown = people.slice(0, FACES);
  const others = people.length === 1 ? (people[0]?.name ?? "Someone") : `${people.length} people`;
  const one = people.length === 1;
  const said = waiting
    ? <><strong>{`${others} ${one ? "is" : "are"} here early.`}</strong> Warm up while you wait?</>
    : <><strong>{`${others} ${one ? "is" : "are"} here.`}</strong> Start with a warm-up?</>;
  return (
    <aside class={`warm-offer${waiting ? " waiting" : ""}`} aria-label={waiting ? "Warm up while you wait" : "Start with a warm-up"}>
      <span class="warm-offer-faces" aria-hidden="true">
        {shown.map((p, i) => (
          <span key={p.id} class="warm-face" data-peer-hue={p.hue} style={{ "--i": i } as JSX.CSSProperties}><Avatar name={p.name} size={20} /></span>
        ))}
      </span>
      <p class="warm-offer-text">{said}</p>
      <span class="warm-offer-games">
        {OFFERED.map((g) => (
          <Button key={g} size="sm" kind="ghost" icon={GAME_ICON[g]} title={GAME_HINT[g]} onClick={() => onPick(g)}>{GAME_NAME[g]}</Button>
        ))}
      </span>
      <IconButton icon="x" label="Not now" onClick={onDismiss} />
    </aside>
  );
}

/** Whether a planned session has not started yet, followed live: the time people gather before it. */
export function useLiveWaiting(live: LiveSession | null, planned: boolean): boolean {
  const read = () => planned && live?.snapshot()?.phase === "idle";
  const [waiting, setWaiting] = useState(read);
  useEffect(() => {
    setWaiting(read());
    if (!live) return;
    return live.subscribe(() => setWaiting(read()));
  }, [live, planned]);
  return waiting;
}
