// Present a board (Labs, present.ts): the path sheet the host picks the stops in, and the show everyone follows.
//
// The show is drawn over the board, which stays softly visible behind it and moves to each stop, so the room never loses
// where it is. Stops fly out of their place on the board and back into it; moving on slides the next stop in from the
// side it comes from. Everything moves with the kit's springs and stands still under reduced motion.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { LiveSession } from "@mini/sdk";
import { mini } from "@mini/sdk";
import {
  Button, Dialog, Icon, IconButton, LIVE_REACTION_MARKS, peerHue, reducedMotion, Segmented, springAnimator, SPRINGS, useFocusScope, useLiveSession,
  type LiveReactionLike, type SpringAnimator,
} from "@mini/kit";
import type { Board, Person } from "./model";
import type { Stacks } from "./stacks";
import { setLiveExtra } from "./liveExtra";
import { RecordBlock, RecordWords } from "./RecordBlock";
import {
  addReaction, ASIDE_KEY, asideOf, asideText, END_TEXT, EXPLORE_TEXT, MAX_STOPS, moveStop, PATH_TEXT, pathKinds, PRESENT_LABEL, presentingText, presentLab,
  REJOIN_TEXT, sizeOf, START_TEXT, stepText, stopLine, stopSaid, suggestPath, topAnswered, viewOf, warmth, YOUR_CARD_TEXT, GONE_TEXT,
  type PathKind, type Show, type Stop, type StopView, type Tally,
} from "./present";
import "./present.css";

/** Creative's `labsPresent` setting, followed live; off when Creative is not hosted. */
export function usePresentLab(): boolean {
  const [on, setOn] = useState(() => { try { return presentLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(presentLab(s))); } catch { return undefined; } }, []);
  return on;
}

const KIND_ICON = { card: "note", stack: "layers", lane: "list" } as const;
const REACTION_KEYS = Object.keys(LIVE_REACTION_MARKS) as LiveReactionLike[];
/** How long the room's answer stays up after the host ends the show. */
const FINALE_MS = 6000;
/** How long a reaction takes to rise over the stage. */
const RISE_MS = 2200;
/** A show written this long before the session started belongs to an earlier session (clocks differ a little). */
const SKEW_MS = 60_000;

// ---------------------------------------------------------------- the path sheet

type Choice = PathKind | "last";

/** Pick the stops: a ready-made path to start from, then move stops up and down or leave them out. */
export function PathSheet({ board, stacks, names, veiled, saved, onStart, onClose }: {
  board: Board; stacks?: Stacks; names?: ReadonlyMap<string, string>; veiled: boolean; saved: readonly Stop[] | null;
  onStart: (stops: Stop[]) => void; onClose: () => void;
}) {
  const last = useMemo(() => (saved ?? []).filter((s) => viewOf(s, board, stacks, names) !== null), [saved, board, stacks, names]);
  const [choice, setChoice] = useState<Choice>(last.length ? "last" : "cards");
  const [stops, setStops] = useState<Stop[]>(() => (last.length ? [...last] : suggestPath(board, "cards", stacks, veiled)));
  const pick = (c: Choice) => { setChoice(c); setStops(c === "last" ? [...last] : suggestPath(board, c, stacks, veiled)); };
  const items = [
    ...(last.length ? [{ value: "last" as Choice, label: "Last time" }] : []),
    ...pathKinds(board, veiled).map((k) => ({ value: k as Choice, label: PATH_TEXT[k] })),
  ];
  const capped = choice === "cards" && stops.length >= MAX_STOPS;
  return (
    <Dialog title={PRESENT_LABEL} sub="Everyone here follows along and can react as you go." width={520} onClose={onClose} class="show-sheet"
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" icon="play" disabled={stops.length === 0} onClick={() => onStart(stops)}>{START_TEXT}</Button>
      </>}>
      <Segmented items={items} value={choice} onChange={pick} label="Path" />
      {stops.length === 0
        ? <p class="muted show-path-empty">No stops left. Pick a path to start from.</p>
        : (
          <ol class="show-path" aria-label={`${stops.length} ${stops.length === 1 ? "stop" : "stops"}`}>
            {stops.map((s, i) => {
              const v = viewOf(s, board, stacks, names);
              return (
                <li key={`${s.k}:${s.id}`} class="show-path-row">
                  <span class="show-path-n" aria-hidden="true">{i + 1}</span>
                  <Icon name={KIND_ICON[s.k]} size={14} />
                  <span class="show-path-text">{stopLine(v)}</span>
                  <IconButton icon="up" label="Move up" size={14} disabled={i === 0} onClick={() => setStops(moveStop(stops, i, -1))} />
                  <IconButton icon="down" label="Move down" size={14} disabled={i === stops.length - 1} onClick={() => setStops(moveStop(stops, i, 1))} />
                  <IconButton icon="x" label="Leave out" size={14} onClick={() => setStops(stops.filter((_, j) => j !== i))} />
                </li>
              );
            })}
          </ol>
        )}
      {capped && <p class="muted show-path-note">A show holds up to {MAX_STOPS} stops.</p>}
    </Dialog>
  );
}

// ---------------------------------------------------------------- motion

/** Where a stop sits on the board behind the stage: the card, the stack's top card, or the lane. */
function boardSpot(box: HTMLElement | null, view: StopView | null): HTMLElement | null {
  if (!box || !view) return null;
  const id = view.k === "lane" ? null : view.cards[0]?.id;
  if (id) return box.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
  const lane = view.key.slice("lane:".length);
  return box.querySelector<HTMLElement>(`section.lane[data-lane="${CSS.escape(lane)}"]`);
}

const visible = (r: DOMRect | null | undefined): r is DOMRect => !!r && r.width > 0 && r.height > 0;

/**
 * Move `el` into its own place: from `from` (a rect on the board) when there is one, else in from the side the stop comes
 * from (`dir`, -1 or 1; 0 rises in place). Drawn before paint, so nothing flashes where it ends.
 */
function arrive(el: HTMLElement, from: DOMRect | null, dir: number): SpringAnimator {
  const to = el.getBoundingClientRect();
  const draw = ([x, y, k, o]: readonly number[]) => {
    el.style.transform = `translate(${x ?? 0}px, ${y ?? 0}px) scale(${k ?? 1})`;
    el.style.opacity = String(Math.max(0, Math.min(1, o ?? 1)));
  };
  const start = visible(from) && visible(to)
    ? [from.left + from.width / 2 - (to.left + to.width / 2), from.top + from.height / 2 - (to.top + to.height / 2), Math.max(0.15, Math.min(1, from.width / to.width)), 0.5]
    : [dir * 72, dir === 0 ? 14 : 0, 0.97, 0];
  draw(start);
  const a = springAnimator(start, SPRINGS.glide, draw, { tolerance: [0.5, 0.5, 0.001, 0.01] });
  a.to([0, 0, 1, 1], () => { el.style.transform = ""; el.style.opacity = ""; });
  return a;
}

/** Move `el` back into its place on the board (a rect), then `done`; at once under reduced motion. */
function leaveTo(el: HTMLElement, to: DOMRect | null, done: () => void): SpringAnimator | null {
  const from = el.getBoundingClientRect();
  if (!visible(to) || !visible(from) || reducedMotion()) { done(); return null; }
  const end = [to.left + to.width / 2 - (from.left + from.width / 2), to.top + to.height / 2 - (from.top + from.height / 2), Math.max(0.15, Math.min(1, to.width / from.width)), 0];
  const a = springAnimator([0, 0, 1, 1], SPRINGS.glide, ([x, y, k, o]) => {
    el.style.transform = `translate(${x ?? 0}px, ${y ?? 0}px) scale(${k ?? 1})`;
    el.style.opacity = String(Math.max(0, Math.min(1, o ?? 1)));
  }, { tolerance: [0.5, 0.5, 0.001, 0.01] });
  a.to(end, done);
  return a;
}

// ---------------------------------------------------------------- the stop on stage

function StopCards({ view, mine }: { view: StopView; mine: boolean }) {
  if (view.k === "card") {
    const c = view.cards[0];
    if (!c) return null;
    return (
      <article class={`show-card big ${sizeOf(c.text)}`}>
        {mine && <span class="show-yours"><Icon name="star" size={12} />{YOUR_CARD_TEXT}</span>}
        <p class="show-text"><RecordWords card={c} plain /></p>
        <RecordBlock card={c} />
        <span class="show-meta muted">{view.lane}{c.by ? ` · ${c.by}` : ""}</span>
      </article>
    );
  }
  if (view.k === "stack") {
    const shown = view.cards.slice(0, 5);
    return (
      <div class="show-stack">
        <h3 class="show-stack-name">{view.title}</h3>
        <div class="show-fan">
          {shown.map((c, i) => (
            <article key={c.id} class={`show-card ${sizeOf(c.text)}`} style={{ "--i": i, "--n": shown.length } as JSX.CSSProperties}>
              <p class="show-text"><RecordWords card={c} plain /></p>
              <RecordBlock card={c} look />
              {c.by && <span class="show-meta muted">{c.by}</span>}
            </article>
          ))}
        </div>
        <span class="show-meta muted">{view.lane} · {view.cards.length} cards that say the same thing</span>
      </div>
    );
  }
  const shown = view.cards.slice(0, 9);
  const more = view.cards.length - shown.length;
  return (
    <div class="show-lane">
      <h3 class="show-lane-title">{view.title}</h3>
      {shown.length === 0 ? <p class="muted">No cards in this lane yet.</p> : (
        <div class="show-grid">
          {shown.map((c, i) => (
            <article key={c.id} class="show-card small" style={{ "--i": i } as JSX.CSSProperties}>
              <p class="show-text"><RecordWords card={c} plain /></p>
              <RecordBlock card={c} look />
              {c.by && <span class="show-meta muted">{c.by}</span>}
            </article>
          ))}
        </div>
      )}
      {more > 0 && <span class="show-meta muted">and {more} more</span>}
    </div>
  );
}

/** One stop arriving: from the board when the show opens or is rejoined, from the side when the host moves on. */
function StopStage({ view, from, dir, mine, stageRef }: {
  view: StopView | null; from: DOMRect | null; dir: number; mine: boolean; stageRef: { current: HTMLElement | null };
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    stageRef.current = el;
    const a = arrive(el, from, dir);
    return () => { a.stop(); if (stageRef.current === el) stageRef.current = null; };
    // Each stop arrives once, as it mounts (its key is the stop).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a stop of the show, not a set of form fields
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
    <div ref={ref} class={`show-stop k-${view?.k ?? "gone"}`} role="group" aria-label="This stop" tabIndex={0}>
      {view ? <StopCards view={view} mine={mine} /> : <p class="show-gone muted">{GONE_TEXT}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- the show

/** The part of a room the show reads: who is here and whether they are exploring on their own. */
export interface ShowRoom {
  presence(): readonly { id: string; live?: Readonly<Record<string, unknown>> | null }[];
  subscribe(type: "presence", cb: () => void): () => void;
}

interface Rise { key: string; glyph: string; label: string; hue: number | null; x: number }

/** How many other people are exploring on their own, for the host. */
function useAsides(room: ShowRoom | null, me: string, on: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!room || !on) { setN(0); return; }
    const read = () => setN(room.presence().filter((p) => p.id !== me && asideOf(p.live)).length);
    read();
    return room.subscribe("presence", read);
  }, [room, me, on]);
  return n;
}

const editable = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");

/**
 * The show, for everyone with the lab on while it plays in the running session. The host moves it on and ends it;
 * everyone else watches, reacts, and may step out to explore the board on their own.
 */
export function PresentLayer({ live, room, show, board, stacks, names, me, lanesRef, onMove, onEnd }: {
  live: LiveSession; room: ShowRoom | null; show: Show; board: Board; stacks?: Stacks; names?: ReadonlyMap<string, string>; me: Person;
  lanesRef: { current: HTMLElement | null }; onMove: (step: number, spot: string | null) => void; onEnd: () => void;
}) {
  const snap = useLiveSession(live);
  const startedAt = snap?.state?.startedAt ?? null;
  const playing = show.on && snap?.phase === "live" && startedAt !== null && show.starts >= startedAt - SKEW_MS;
  const host = !!snap?.canControl;
  const total = show.stops.length;
  const views = useMemo(() => show.stops.map((s) => viewOf(s, board, stacks, names)), [show.stops, board, stacks, names]);
  const view = views[show.step] ?? null;
  const next = show.step + 1 < total ? views[show.step + 1] ?? null : null;
  const presenter = presentingText(show.by.name, show.by.id === me.id);

  // The room's answer, counted on this screen per stop, from the show's start.
  const [tally, setTally] = useState<Tally>(() => new Map());
  useEffect(() => { setTally(new Map()); }, [show.starts]);
  const [rises, setRises] = useState<Rise[]>([]);
  const seen = useRef<Set<string> | null>(null);
  const stepKey = view?.key ?? `gone:${show.step}`;
  useEffect(() => {
    const bursts = snap?.bursts ?? [];
    const had = seen.current;
    seen.current = new Set(bursts.map((b) => b.key));
    if (!had || !playing) return; // bursts already up when the show opened are not answers to this stop
    const fresh = bursts.filter((b) => !had.has(b.key));
    if (!fresh.length) return;
    setTally((t) => addReaction(t, stepKey, fresh.length));
    const now = Date.now();
    setRises((r) => [...r.slice(-24), ...fresh.map((b, i) => ({
      key: `${b.key}:${now}`, glyph: LIVE_REACTION_MARKS[b.kind].glyph, label: LIVE_REACTION_MARKS[b.kind].label, hue: b.me ? null : b.hue, x: 12 + ((now / 7 + i * 37 + b.key.length * 13) % 76),
    }))]);
  }, [snap?.bursts, playing, stepKey]);
  useEffect(() => {
    if (!rises.length) return;
    const t = setTimeout(() => setRises((r) => r.slice(1)), RISE_MS / 2);
    return () => clearTimeout(t);
  }, [rises]);

  // Exploring on your own: this screen only, and a presence key so the host can see how many have stepped out.
  const [aside, setAside] = useState(false);
  useEffect(() => { if (host || !playing) setAside(false); }, [host, playing]);
  useEffect(() => { setLiveExtra(live, ASIDE_KEY, aside && playing ? { aside: true } : null); }, [live, aside, playing]);
  useEffect(() => () => setLiveExtra(live, ASIDE_KEY, null), [live]);
  const asides = useAsides(room, me.id, host && playing);

  // Which way the last move went, and where the stop came from on the board when the stage opens or is rejoined.
  const lastStep = useRef<number | null>(null);
  const dir = lastStep.current === null || lastStep.current === show.step ? 0 : show.step > lastStep.current ? 1 : -1;
  const from = useRef<DOMRect | null>(null);
  const shown = playing && !aside;
  const opened = useRef(false);
  if (shown && !opened.current) from.current = boardSpot(lanesRef.current, view)?.getBoundingClientRect() ?? null;
  else if (dir !== 0) from.current = null;
  useEffect(() => { opened.current = shown; lastStep.current = shown ? show.step : null; });

  // Leaving a stop: the one before slides out the other way while the next comes in.
  const [leaving, setLeaving] = useState<{ view: StopView | null; key: string; dir: number } | null>(null);
  const prev = useRef<{ view: StopView | null; key: string } | null>(null);
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = shown ? { view, key: `${show.step}:${stepKey}` } : null;
    if (shown && before && before.key !== `${show.step}:${stepKey}` && dir !== 0 && !reducedMotion()) setLeaving({ ...before, dir });
  }, [shown, show.step, stepKey, view, dir]);

  // The board behind moves to the stop and marks it, so stepping out lands where the show is.
  useEffect(() => {
    if (!playing) return;
    const el = boardSpot(lanesRef.current, view);
    if (!el) return;
    el.classList.add("show-here");
    if (!aside) el.scrollIntoView({ block: "center", inline: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    return () => el.classList.remove("show-here");
  }, [playing, view, aside, lanesRef]);

  // The end of the show: the stops the room answered most, for a few seconds, on every screen that watched it.
  const [finale, setFinale] = useState<{ key: string; n: number; line: string }[] | null>(null);
  const was = useRef(playing);
  useEffect(() => {
    const before = was.current;
    was.current = playing;
    if (!before || playing || show.on) return;
    const top = topAnswered(tally).map((t) => ({ ...t, line: stopLine(views.find((v) => v?.key === t.key) ?? null) }));
    if (top.length) setFinale(top);
  }, [playing, show.on, tally, views]);
  useEffect(() => {
    if (!finale) return;
    const t = setTimeout(() => setFinale(null), FINALE_MS);
    return () => clearTimeout(t);
  }, [finale]);

  const stageRef = useRef<HTMLElement | null>(null);
  const away = useRef<SpringAnimator | null>(null);
  useEffect(() => () => away.current?.stop(), []);
  const explore = () => {
    const el = stageRef.current;
    const to = boardSpot(lanesRef.current, view)?.getBoundingClientRect() ?? null;
    if (!el) { setAside(true); return; }
    away.current?.stop();
    away.current = leaveTo(el, to, () => setAside(true));
  };
  const go = (step: number) => {
    if (!host || step < 0 || step >= total || step === show.step) return;
    const v = views[step] ?? null;
    onMove(step, v?.spot ?? null);
  };
  const react = (k: LiveReactionLike) => { live.react(k); };

  // Keys: the host moves the show; everyone else reacts with 1 to 5.
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing || editable(e.target)) return;
      if (host) {
        const to = e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && !(e.target instanceof HTMLButtonElement)) ? show.step + 1
          : e.key === "ArrowLeft" || e.key === "PageUp" ? show.step - 1
          : e.key === "Home" ? 0 : e.key === "End" ? total - 1 : null;
        if (to === null) return;
        e.preventDefault();
        go(to);
        return;
      }
      const n = Number(e.key);
      const k = Number.isInteger(n) && n >= 1 && n <= REACTION_KEYS.length ? REACTION_KEYS[n - 1] : undefined;
      if (!k || e.shiftKey) return;
      e.preventDefault();
      react(k);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const layer = useRef<HTMLElement>(null);
  const warm = warmth(tally.get(stepKey) ?? 0, snap?.people.length ?? 1);

  if (finale && !playing) return <Finale items={finale} onClose={() => setFinale(null)} />;
  if (!playing) return null;
  if (aside) {
    return (
      <section class="show-rejoin" aria-label={presenter}>
        <span class="show-rejoin-dot" aria-hidden="true" />
        <span class="show-rejoin-words">{presenter} · {stepText(show.step, total)}</span>
        <Button size="sm" kind="primary" icon="play" onClick={() => setAside(false)}>{REJOIN_TEXT}</Button>
      </section>
    );
  }
  return (
    <ShowFrame layerRef={layer} label={presenter} host={host} onEscape={explore}>
      <header class="show-top">
        <span class="show-live"><span class="show-live-dot" aria-hidden="true" /><span class="show-live-words" title={presenter}>{presenter}</span></span>
        <span class="show-count muted">{stepText(show.step, total)}</span>
        <span class="grow" />
        {host && asides > 0 && <span class="show-asides muted"><Icon name="eyeoff" size={12} />{asideText(asides)}</span>}
        {!host && <Button size="sm" kind="ghost" icon="map" onClick={explore}>{EXPLORE_TEXT}</Button>}
        {host && <Button size="sm" kind="ghost" icon="stop" onClick={onEnd}>{END_TEXT}</Button>}
      </header>
      <div class="show-stage" style={{ "--warm": warm.toFixed(3) } as JSX.CSSProperties}>
        {leaving && (
          <div key={`out:${leaving.key}`} class="show-stop leaving" style={{ "--dir": leaving.dir } as JSX.CSSProperties} aria-hidden="true"
            onAnimationEnd={() => setLeaving(null)}>
            {leaving.view ? <StopCards view={leaving.view} mine={false} /> : <p class="show-gone muted">{GONE_TEXT}</p>}
          </div>
        )}
        <StopStage key={`${show.step}:${stepKey}`} view={view} from={dir === 0 ? from.current : null} dir={dir}
          mine={!host && view?.k === "card" && !!view.cards[0]?.byId && view.cards[0]?.byId === me.id} stageRef={stageRef} />
        <div class="show-air" aria-hidden="true">
          {rises.map((r) => (
            <span key={r.key} class="show-rise" data-peer-hue={r.hue === null ? undefined : peerHue(r.hue)} data-me={r.hue === null ? "" : undefined}
              style={{ left: `${r.x}%` }}>{r.glyph}</span>
          ))}
        </div>
      </div>
      <footer class="show-foot">
        <ol class="show-dots" aria-label="Stops">
          {views.map((v, i) => {
            const heat = warmth(tally.get(v?.key ?? `gone:${i}`) ?? 0, snap?.people.length ?? 1);
            const style = { "--heat": heat.toFixed(3) } as JSX.CSSProperties;
            const cls = `show-dot${i === show.step ? " now" : i < show.step ? " past" : ""}`;
            return (
              <li key={i}>
                {host
                  ? <button type="button" class={cls} style={style} aria-current={i === show.step ? "step" : undefined} aria-label={`Go to stop ${i + 1}: ${stopLine(v)}`} onClick={() => go(i)} />
                  : <span class={cls} style={style} aria-hidden="true" />}
              </li>
            );
          })}
        </ol>
        {host ? (
          <div class="show-controls">
            <Button icon="left" disabled={show.step === 0} onClick={() => go(show.step - 1)}>Back</Button>
            <span class="show-next muted">{next !== null || show.step + 1 < total ? `Next: ${stopLine(next)}` : "Last stop"}</span>
            {show.step + 1 < total
              ? <Button kind="primary" icon="right" onClick={() => go(show.step + 1)}>Next</Button>
              : <Button kind="primary" icon="check" onClick={onEnd}>{END_TEXT}</Button>}
          </div>
        ) : (
          <fieldset class="show-react">
            <legend class="sr-only">React</legend>
            {REACTION_KEYS.map((k, i) => (
              <button key={k} type="button" class="show-react-btn" aria-label={LIVE_REACTION_MARKS[k].label} title={`${LIVE_REACTION_MARKS[k].label} (${i + 1})`} onClick={() => react(k)}>
                <span aria-hidden="true">{LIVE_REACTION_MARKS[k].glyph}</span>
              </button>
            ))}
          </fieldset>
        )}
      </footer>
      <p class="sr-only" role="status">{stopSaid(view, show.step, total)}</p>
    </ShowFrame>
  );
}

/** The window-wide frame of the show: it keeps the keyboard while it is up and gives it back when it goes. */
function ShowFrame({ layerRef, label, host, onEscape, children }: {
  layerRef: { current: HTMLElement | null }; label: string; host: boolean; onEscape: () => void; children: ComponentChildren;
}) {
  useFocusScope(layerRef as { current: HTMLElement }, { trap: true, onEscape, canEscape: () => !host, first: ".show-foot .btn.primary, .show-react-btn" });
  return <section ref={layerRef as { current: HTMLElement }} class="show-layer" aria-label={label} tabIndex={-1}>{children}</section>;
}

/** The room's answer as the show ends: the stops people reacted to most, counted on this screen. */
function Finale({ items, onClose }: { items: { key: string; n: number; line: string }[]; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useFocusScope(ref as { current: HTMLElement }, { onEscape: onClose, autofocus: false });
  return (
    <section ref={ref} class="show-finale" role="status" aria-label="The show is over">
      <h3>The room answered most to</h3>
      <ol>
        {items.map((t) => <li key={t.key}><span class="show-finale-line">{t.line}</span><span class="show-finale-n muted">{t.n === 1 ? "1 reaction" : `${t.n} reactions`}</span></li>)}
      </ol>
      <Button size="sm" kind="ghost" onClick={onClose}>Back to the board</Button>
    </section>
  );
}
