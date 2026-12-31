// Wrap-up (Labs, `labsWrapUp`; wrapUp.ts has the rules). The moment a live session ends, one dialog over the board says
// what it came to and gives everyone credit, in the recap's order (recapOrder.ts): the numbers counting up, what happens next
// (ready for Builder, Canvas or a checklist), the questions still open, the three cards with the most votes revealed third,
// second, then first, everyone who took part and what they brought, and "How it filled up", the board coming together again in a few seconds, to play or to scrub through.
//
// Motion: transform and opacity only, from the kit's tokens; with reduced motion everything is simply there, and nothing
// plays by itself. Hidden votes stay hidden: no podium, no counts, and whoever runs the session can show them from here,
// which plays the reveal for everyone at once.
import { Button, Dialog, Icon, IconButton, motionLevel } from "@mini/kit";
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { LABEL_ICON, LABEL_TEXT, voteCount, type Board, type Entry, type Item, type Kind } from "./model";
import {
  checklistText, creditsOf, durationText, FILL_PLAY_MS, fillAt, fillLine, fillOf, MADE_TOGETHER, madeByText, namesOnly, nextStepsOf, openQuestionsOf, podiumOf,
  REVEAL_ORDER, unnamedIn, whoText, type ActionSteps, type Credit, type Fill, type Place, type Steps,
} from "./wrapUp";
import { OPEN_QUESTIONS, type StillOpen } from "./recapOrder";
import { MAKE_A_REPORT } from "./report";
import "./WrapUp.css";

export const WRAP_UP_TITLE = "The session has ended";
export const WRAP_UP_BUTTON = "Wrap-up";
/** How long after the dialog opens the time-lapse plays by itself, once the reveal is over (full motion only). */
const AUTOPLAY_AFTER_MS = 1600;
/** How long Copied stays on the checklist button. */
const SAID_MS = 2400;

const clock = (at: number): string => {
  try { return new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); } catch { return ""; }
};
const n = (value: number, i: number) => ({ "--wu-to": value, "--wu-i": i } as JSX.CSSProperties);

/** A number that counts up from 0 on screen (WrapUp.css); the number itself is the text, so a reader gets it at once. */
const Count = ({ value }: { value: number }) => <span class="wu-n" style={{ "--wu-to": value } as JSX.CSSProperties}><span>{value}</span></span>;

export interface WrapUpProps {
  title: string;
  kind: Kind;
  board: Board;
  /** Whether a card is a question nobody has answered. */
  open: StillOpen;
  /** The session's action items (Labs), which are next steps whatever lane their card is in. */
  actions?: ActionSteps;
  entries: readonly Entry<Item>[];
  veiled: boolean;
  hues: ReadonlyMap<string, number>;
  host: { id: string; name: string } | null;
  start?: number;
  end?: number;
  /** Whoever runs the session may show hidden votes from here. */
  canRun: boolean;
  onShowVotes: () => void;
  /** The hand-offs can be used (the room can be read and has cards). */
  canSend: boolean;
  /** Make an app from one card, or from the whole session with null (Builder). */
  onApp: (card: string | null) => void;
  /** Put the session on a board (Canvas). */
  onBoard: () => void;
  /** Copies text; true when it got to the clipboard, null when it was overtaken. */
  onCopy: (text: string) => Promise<boolean | null>;
  /** Make a report… (ReportDialog.tsx), in place of this. */
  onReport?: () => void;
  onClose: () => void;
}

export function WrapUp(p: WrapUpProps) {
  // With a card nobody put a name to, how many people wrote is not known either: no count of people, and "Made together".
  const unnamed = useMemo(() => unnamedIn(p.board), [p.board]);
  const credits = useMemo(() => {
    const all = creditsOf(p.entries, p.board, { veiled: p.veiled, host: p.host, hues: p.hues });
    return unnamed ? namesOnly(all) : all;
  }, [p.entries, p.board, p.veiled, p.host, p.hues, unnamed]);
  const podium = useMemo(() => podiumOf(p.board, p.veiled), [p.board, p.veiled]);
  const next = useMemo(() => nextStepsOf(p.board, p.kind, p.veiled, p.open, p.actions), [p.board, p.kind, p.veiled, p.open, p.actions]);
  const asked = useMemo(() => openQuestionsOf(p.board, p.kind, p.veiled, p.open, p.actions), [p.board, p.kind, p.veiled, p.open, p.actions]);
  const fill = useMemo(() => fillOf(p.entries, p.board, { veiled: p.veiled, start: p.start, end: p.end, hues: p.hues }), [p.entries, p.board, p.veiled, p.start, p.end, p.hues]);
  const people = credits.filter((c) => !c.app).length;
  const span = p.start !== undefined && p.end !== undefined ? durationText(p.end - p.start) : "";
  // The reveal plays when the dialog opens with the votes showing, and again at the moment they are shown from here.
  const [revealKey, setRevealKey] = useState(0);
  const wasVeiled = useRef(p.veiled);
  useEffect(() => {
    if (wasVeiled.current && !p.veiled) setRevealKey((k) => k + 1);
    wasVeiled.current = p.veiled;
  }, [p.veiled]);
  return (
    <Dialog title={WRAP_UP_TITLE} sub={span ? `${p.title} · ${span}` : p.title} class="wrapup" width={760} onClose={p.onClose}
      footer={<>{p.canSend && p.onReport && <Button icon="doc" onClick={p.onReport}>{MAKE_A_REPORT}</Button>}<Button kind="primary" onClick={p.onClose}>Done</Button></>}>
      <div class="wu">
        <ul class="wu-stats" aria-label="What the session came to">
          {span && <li class="wu-stat" style={n(0, 0)}><span class="wu-stat-v">{span}</span><span class="wu-stat-k">long</span></li>}
          {!unnamed && <li class="wu-stat" style={n(0, 1)}><span class="wu-stat-v"><Count value={people} /></span><span class="wu-stat-k">{people === 1 ? "person" : "people"}</span></li>}
          <li class="wu-stat" style={n(0, 2)}><span class="wu-stat-v"><Count value={p.board.cards} /></span><span class="wu-stat-k">{p.board.cards === 1 ? "card" : "cards"}</span></li>
          <li class="wu-stat" style={n(0, 3)}>
            {p.veiled ? <><span class="wu-stat-v wu-hidden"><Icon name="lock" size={14} /></span><span class="wu-stat-k">votes hidden</span></>
              : <><span class="wu-stat-v"><Count value={p.board.votes} /></span><span class="wu-stat-k">{p.board.votes === 1 ? "vote" : "votes"}</span></>}
          </li>
        </ul>

        <NextSteps kind={p.kind} title={p.title} next={next} canSend={p.canSend} onApp={p.onApp} onBoard={p.onBoard} onCopy={p.onCopy} />

        {asked.steps.length > 0 && (
          <section class="wu-sec" aria-label={OPEN_QUESTIONS}>
            <h3 class="wu-h">{OPEN_QUESTIONS}</h3>
            <StepList of={asked} mark={LABEL_ICON.question} />
          </section>
        )}

        <Podium key={revealKey} podium={podium} veiled={p.veiled} canRun={p.canRun} onShow={p.onShowVotes} canSend={p.canSend} onApp={p.onApp} />

        <Credits credits={credits} title={unnamed ? MADE_TOGETHER : madeByText(credits)} />

        {fill && <FilledUp fill={fill} />}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ the reveal

function Podium({ podium, veiled, canRun, onShow, canSend, onApp }: { podium: Place[]; veiled: boolean; canRun: boolean; onShow: () => void; canSend: boolean; onApp: (card: string | null) => void }) {
  if (veiled) {
    return (
      <section class="wu-sec wu-veil" aria-label="Most votes">
        <span class="wu-veil-mark" aria-hidden="true"><Icon name="lock" size={16} /></span>
        <div class="wu-veil-words">
          <p class="wu-veil-head">The votes are still hidden</p>
          <p class="wu-meta">{canRun ? "Show them to reveal the top three to everyone at once." : "Whoever runs the session can show them. The top three appear here when they do."}</p>
        </div>
        {canRun && <Button size="sm" kind="primary" icon="eye" onClick={onShow}>Show the votes</Button>}
      </section>
    );
  }
  if (podium.length === 0) return <section class="wu-sec" aria-label="Most votes"><h3 class="wu-h">Most votes</h3><p class="wu-meta">Nobody voted in this session.</p></section>;
  // On screen the winner stands in the middle, second on its left and third on its right; a reader hears them in order.
  const shown = [podium[1], podium[0], podium[2]].filter((x): x is Place => !!x);
  return (
    <section class="wu-sec" aria-label="Most votes">
      <h3 class="wu-h">Most votes</h3>
      <ol class="wu-podium" data-count={podium.length}>
        {shown.map((pl) => (
          <li key={pl.id} class="wu-place" data-place={pl.place} style={{ "--wu-step": REVEAL_ORDER.indexOf(pl.place) } as JSX.CSSProperties}
            aria-label={`${pl.place === 1 ? "First" : pl.place === 2 ? "Second" : "Third"}: ${pl.text}, ${voteCount(pl.votes)}`}>
            <span class="wu-rank" aria-hidden="true">{pl.place}</span>
            <span class="wu-card">
              <span class="wu-card-text">{pl.text}</span>
              <span class="wu-meta">
                {pl.label && <span class="label-chip" data-label={pl.label}><Icon name={LABEL_ICON[pl.label]} size={12} />{LABEL_TEXT[pl.label]}</span>}
                {[pl.by && `by ${pl.by}`, pl.lane, voteCount(pl.votes)].filter(Boolean).join(" · ")}
              </span>
            </span>
            {canSend && <span class="wu-place-act"><IconButton icon="puzzle" label="Make an app from this card" size={14} onClick={() => onApp(pl.id)} /></span>}
            <span class="wu-plinth" aria-hidden="true" />
          </li>
        ))}
      </ol>
    </section>
  );
}

// ------------------------------------------------------------------ the credits

function Credits({ credits, title }: { credits: Credit[]; title: string }) {
  if (credits.length === 0) return null;
  return (
    <section class="wu-sec" aria-label="Credits">
      <h3 class="wu-h">{title}</h3>
      <ul class="wu-credits">
        {credits.map((c, i) => (
          <li key={c.id} class="wu-credit" style={{ "--wu-i": Math.min(i, 11) } as JSX.CSSProperties}>
            {c.app ? <span class="wu-face wu-face-app" aria-hidden="true"><Icon name="puzzle" size={14} /></span>
              : <span class="wu-face" data-peer-hue={c.hue} aria-hidden="true">{c.initials}</span>}
            <span class="wu-credit-words">
              <span class="wu-credit-name">{c.name}</span>
              {c.line && <span class="wu-meta">{c.line}</span>}
              {c.roles.length > 0 && <span class="wu-roles">{c.roles.map((r) => <span key={r} class="wu-role">{r}</span>)}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ------------------------------------------------------------------ what happens next

/** Rows of cards with their lane and votes; a box before each one to do, or `mark` in its place. */
function StepList({ of, mark, onApp }: { of: Steps; mark?: string; onApp?: (card: string) => void }) {
  return (
    <ul class="wu-next">
      {of.steps.map((s, i) => (
        <li key={s.id} class="wu-step" style={{ "--wu-i": Math.min(i, 7) } as JSX.CSSProperties}>
          {mark ? <span class="wu-mark" aria-hidden="true"><Icon name={mark} size={14} /></span> : <span class="wu-box" aria-hidden="true" />}
          <span class="wu-step-words">
            <span class="wu-step-text">{s.text}</span>
            <span class="wu-meta">
              {s.label && !(mark && s.label === "question") && <span class="label-chip" data-label={s.label}><Icon name={LABEL_ICON[s.label]} size={12} />{LABEL_TEXT[s.label]}</span>}
              {[whoText(s), s.lane, s.votes > 0 ? voteCount(s.votes) : ""].filter(Boolean).join(" · ")}
            </span>
          </span>
          {onApp && <span class="wu-step-act"><IconButton icon="puzzle" label={`Make an app from “${s.text}”`} size={14} onClick={() => onApp(s.id)} /></span>}
        </li>
      ))}
      {of.more > 0 && <li class="wu-meta wu-more">{of.more === 1 ? "And 1 more" : `And ${of.more} more`}</li>}
    </ul>
  );
}

function NextSteps({ kind, title, next, canSend, onApp, onBoard, onCopy }: { kind: Kind; title: string; next: ReturnType<typeof nextStepsOf>; canSend: boolean; onApp: (card: string | null) => void; onBoard: () => void; onCopy: (text: string) => Promise<boolean | null> }) {
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(t);
  }, [said]);
  const copy = async () => {
    const ok = await onCopy(checklistText(title, next.steps));
    if (ok !== null) setSaid({ ok, text: ok ? "Copied" : "Could not copy here" });
  };
  const empty = next.steps.length === 0;
  return (
    <section class="wu-sec" aria-label="What happens next">
      <h3 class="wu-h">What happens next</h3>
      {empty ? (
        <p class="wu-meta">{next.lane ? `Nothing was put in ${next.lane} and no card is labelled Action.` : "No card is labelled Action."} {kind === "build" ? "" : "The whole board can still go on to a board or an app."}</p>
      ) : (
        <StepList of={next} onApp={canSend ? onApp : undefined} />
      )}
      {canSend && (
        <div class="wu-acts">
          {!empty && <Button size="sm" icon={said?.ok ? "check" : "copy"} onClick={() => { void copy(); }}>{said?.ok ? "Copied" : "Copy as a checklist"}</Button>}
          <Button size="sm" icon="grid" onClick={onBoard}>Put on a board</Button>
          <Button size="sm" icon="puzzle" onClick={() => onApp(null)}>Make an app from this</Button>
          <span class={`wu-said${said && !said.ok ? " bad" : ""}`} role="status">{said && !said.ok ? said.text : ""}</span>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ how it filled up

function FilledUp({ fill }: { fill: Fill }) {
  const span = Math.max(1, fill.end - fill.start);
  const [t, setT] = useState(fill.end);
  const [playing, setPlaying] = useState(false);
  const raf = useRef(0);
  const tNow = useRef(t);
  tNow.current = t;
  const stop = () => { cancelAnimationFrame(raf.current); raf.current = 0; setPlaying(false); };
  const play = () => {
    cancelAnimationFrame(raf.current);
    const from = tNow.current >= fill.end ? fill.start : tNow.current;
    const left = ((fill.end - from) / span) * FILL_PLAY_MS;
    const began = performance.now();
    setPlaying(true);
    setT(from);
    const step = (now: number) => {
      const k = Math.min(1, (now - began) / Math.max(1, left));
      const at = from + (fill.end - from) * k;
      setT(at);
      if (k < 1) raf.current = requestAnimationFrame(step);
      else { raf.current = 0; setPlaying(false); }
    };
    raf.current = requestAnimationFrame(step);
  };
  // Once the reveal has had its moment, the board fills up again by itself (full motion only, and only once).
  useEffect(() => {
    if (motionLevel() !== "full") return;
    const timer = setTimeout(play, AUTOPLAY_AFTER_MS);
    return () => { clearTimeout(timer); cancelAnimationFrame(raf.current); };
  }, []);
  const now = fillAt(fill, t);
  const most = Math.max(1, ...fill.tiles.map((x) => fillAt(fill, fill.end).votes.get(x.id) ?? 0));
  const line = fillLine(fill, t, clock);
  const rows = Math.max(1, ...fill.tiles.map((x) => x.row + 1));
  const at = (t - fill.start) / span;
  return (
    <section class="wu-sec" aria-label="How it filled up">
      <h3 class="wu-h">How it filled up</h3>
      <div class="wu-fill" style={{ "--wu-lanes": fill.lanes.length, "--wu-rows": Math.min(rows, 12) } as JSX.CSSProperties} aria-hidden="true">
        {fill.lanes.map((name, li) => (
          <div key={name} class="wu-lane">
            <span class="wu-lane-name">{name}</span>
            <span class="wu-tiles">
              {fill.tiles.filter((x) => x.lane === li).slice(0, 12).map((x) => {
                const v = now.votes.get(x.id) ?? 0;
                return <span key={x.id} class={`wu-tile${now.cards.has(x.id) ? " on" : ""}${v > 0 ? " voted" : ""}`} data-peer-hue={x.hue} style={{ "--wu-heat": v / most } as JSX.CSSProperties} title={x.text} />;
              })}
            </span>
          </div>
        ))}
      </div>
      <div class="wu-rhythm" aria-hidden="true">
        {fill.rhythm.map((h, i) => <span key={i} class={`wu-beat${i / fill.rhythm.length <= at ? " past" : ""}`} style={{ "--wu-h": Math.max(0.08, h) } as JSX.CSSProperties} />)}
        <span class="wu-head" style={{ "--wu-at": at } as JSX.CSSProperties} />
      </div>
      <div class="wu-scrub">
        <IconButton icon={playing ? "pause" : "play"} label={playing ? "Pause" : "Play how it filled up"} size={14} onClick={() => (playing ? stop() : play())} />
        <input type="range" class="wu-range" min={0} max={1000} step={1} value={Math.round(at * 1000)} aria-label="Time in the session" aria-valuetext={line}
          onInput={(e) => { if (raf.current) stop(); setT(fill.start + (Number((e.target as HTMLInputElement).value) / 1000) * span); }} />
      </div>
      <p class="wu-line wu-meta">{line}</p>
      {fill.moments.length > 0 && (
        <div class="wu-moments">
          {fill.moments.map((m) => (
            <button key={m.key} type="button" class={`wu-moment${Math.abs(t - m.at) < 1 ? " here" : ""}`} onClick={() => { if (raf.current) stop(); setT(m.at); }}>
              <span class="wu-moment-at">{clock(m.at)}</span>{m.text}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
