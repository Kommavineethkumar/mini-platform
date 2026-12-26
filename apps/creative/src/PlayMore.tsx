// Playful sessions, part two (Labs, play.ts): a short note said at the card you are on, and the board's group moments.
//
//   - openSay / PlaySayBox: More › Say something opens one small field at the foot of the screen. While you write, three
//     dots in your colour sit on the card you are on for everyone; Enter puts your words there in a small bubble for a few
//     seconds. Escape closes it and takes the dots down. Nothing is kept.
//   - PlaySays: everyone's bubbles and dots, over the lanes, on the card each was said at. They take no pointer.
//   - PlayMoments: when the board reaches something together (everyone here has added a card, everyone has voted, 10, 25,
//     50 or 100 cards), one line at the top says so and a handful of small cards in everyone's colours pop out of it and
//     tumble away. Each moment once per visit, and never for what was already true when the board opened.
//
// Under reduced motion the dots keep still, the bubbles appear and go without moving, and a moment is its line alone. A
// screen reader hears each note and each moment once.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { motionLevel, peerHue } from "@mini/kit";
import type { LiveSession } from "@mini/sdk";
import { setLiveExtra } from "./liveExtra";
import { cue, momentCue, sayCue } from "./playSound";
import { cleanSay, MOMENT_MS, momentsOf, SAY_KEY, SAY_MAX, SAY_MS, sayOf, TYPING_MS, type Moment, type Say } from "./play";
import type { PlayRoom } from "./PlayLayer";
import { onPushed, tellShown } from "./momentLine";

const NO_MOMENTS: readonly Moment[] = [];

// ---------------------------------------------------------------- my own note

interface Mine { say: Say | null; since: number; timer: ReturnType<typeof setTimeout> | null; open: boolean; subs: Set<() => void> }
const mine = new WeakMap<LiveSession, Mine>();
function mineOf(live: LiveSession): Mine {
  let m = mine.get(live);
  if (!m) { m = { say: null, since: 0, timer: null, open: false, subs: new Set() }; mine.set(live, m); }
  return m;
}
const tell = (m: Mine) => { for (const f of [...m.subs]) f(); };

/** Share `say` (or take it down, null) and keep it for `ms`, after which it goes by itself. */
function share(live: LiveSession, say: Say | null, ms: number): void {
  const m = mineOf(live);
  if (m.timer) { clearTimeout(m.timer); m.timer = null; }
  m.say = say;
  m.since = Date.now();
  setLiveExtra(live, SAY_KEY, say);
  if (say) m.timer = setTimeout(() => { m.timer = null; m.say = null; setLiveExtra(live, SAY_KEY, null); tell(m); }, ms);
  tell(m);
}

/** The card I am on, as the live session knows it. */
function myCard(live: LiveSession): string | null {
  try { return live.snapshot().people.find((p) => p.me)?.focus ?? null; } catch { return null; }
}

/** Open the Say field (More › Say something). */
export function openSay(live: LiveSession): void {
  const m = mineOf(live);
  m.open = true;
  tell(m);
}

/** Follow my own note and whether the field is open. */
function useMine(live: LiveSession): Mine {
  const m = mineOf(live);
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    m.subs.add(f);
    return () => { m.subs.delete(f); };
  }, [m]);
  return m;
}

/** The field at the foot of the screen where a note is written. */
export function PlaySayBox({ live }: { live: LiveSession }) {
  const m = useMine(live);
  const input = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLElement | null>(null);
  const [text, setText] = useState("");
  const typedAt = useRef(0);

  useLayoutEffect(() => {
    if (!m.open) return;
    back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    input.current?.focus();
  }, [m.open]);

  const close = (said: boolean) => {
    m.open = false;
    setText("");
    typedAt.current = 0;
    if (!said && m.say?.text === null) share(live, null, 0);
    else tell(m);
    const to = back.current;
    back.current = null;
    if (to?.isConnected) to.focus();
  };

  if (!m.open) return null;
  return (
    <form class="play-saybox" data-still={motionLevel() === "full" ? undefined : ""} onSubmit={(e) => {
      e.preventDefault();
      const t = cleanSay(text);
      if (!t) return;
      share(live, { text: t, card: myCard(live), at: Date.now() }, SAY_MS);
      close(true);
    }}>
      <input ref={input} class="play-saybox-field" type="text" value={text} maxLength={SAY_MAX * 2} enterKeyHint="send"
        aria-label="Say something to the room" placeholder="Say something at your card" autoComplete="off"
        onInput={(e) => {
          const v = e.currentTarget.value;
          setText(v);
          const now = Date.now();
          if (!v.trim()) { if (m.say?.text === null) share(live, null, 0); typedAt.current = 0; return; }
          // The dots go up once and are refreshed every few seconds while writing goes on, not on every key.
          if (now - typedAt.current > 3000 || m.say?.text !== null) {
            typedAt.current = now;
            share(live, { text: null, card: myCard(live), at: now }, TYPING_MS);
          }
        }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(false); } }} />
      <button type="submit" class="play-saybox-send" disabled={!cleanSay(text)}>Say it</button>
    </form>
  );
}

// ---------------------------------------------------------------- the notes over the lanes

interface Shown { id: string; name: string; hue: number | null; say: Say; seen: number }

/** Everyone's notes and writing dots, on the card each was said at. */
export function PlaySays({ live, room, me, host }: { live: LiveSession; room: PlayRoom; me: string; host: RefObject<HTMLElement> }) {
  const m = useMine(live);
  const [, bump] = useState(0);
  const arrived = useRef(new Map<string, number>());
  const [said, setSaid] = useState<{ seq: number; text: string } | null>(null);
  const announced = useRef(new Set<string>());

  useEffect(() => room.subscribe("presence", () => bump((n) => n + 1)), [room]);
  useEffect(() => {
    const el = host.current;
    const f = () => bump((n) => n + 1);
    el?.addEventListener("scroll", f, { capture: true, passive: true });
    window.addEventListener("resize", f);
    return () => { el?.removeEventListener("scroll", f, { capture: true }); window.removeEventListener("resize", f); };
  }, [host]);

  const now = Date.now();
  const list: Shown[] = [];
  if (m.say) list.push({ id: me, name: "You", hue: null, say: m.say, seen: m.since });
  const byId = new Map<string, Shown>();
  for (const p of room.presence()) {
    if (p.id === me) continue;
    const say = sayOf(p.live);
    if (!say) continue;
    // A peer's clock is not ours: a note lasts from when it reached this window.
    const key = `${p.id}:${say.at}:${say.text === null ? "" : "t"}`;
    let seen = arrived.current.get(key);
    if (seen === undefined) { seen = now; arrived.current.set(key, now); }
    const was = byId.get(p.id);
    if (!was || was.say.at < say.at) byId.set(p.id, { id: p.id, name: p.name, hue: p.hue, say, seen });
  }
  for (const s of byId.values()) if (now - s.seen < (s.say.text === null ? TYPING_MS : SAY_MS)) list.push(s);
  if (arrived.current.size > 64) arrived.current.clear();

  // Wake again when the next note should go.
  const nextGone = Math.min(...list.map((s) => s.seen + (s.say.text === null ? TYPING_MS : SAY_MS)));
  useEffect(() => {
    if (!Number.isFinite(nextGone)) return;
    const t = setTimeout(() => bump((n) => n + 1), Math.max(50, nextGone - Date.now() + 20));
    return () => clearTimeout(t);
  }, [nextGone]);

  // A screen reader hears each peer's note once.
  useEffect(() => {
    for (const s of list) {
      if (s.say.text === null || s.id === me) continue;
      const k = `${s.id}:${s.say.at}`;
      if (announced.current.has(k)) continue;
      announced.current.add(k);
      setSaid((w) => ({ seq: (w?.seq ?? 0) + 1, text: `${s.name} says: ${s.say.text}` }));
      cue(sayCue(s.hue), "say");
    }
  });

  const el = host.current;
  const box = el?.getBoundingClientRect();
  const perCard = new Map<string, number>();
  return (
    <>
      {el && box && list.length > 0 && (
        <div class="play-says" aria-hidden="true">
          {list.map((s) => {
            const card = s.say.card ? el.querySelector<HTMLElement>(`[data-card="${CSS.escape(s.say.card)}"]`) : null;
            const r = card?.getBoundingClientRect();
            const spot = s.say.card ?? "";
            const nth = perCard.get(spot) ?? 0;
            perCard.set(spot, nth + 1);
            const view = Math.min(box.bottom, window.innerHeight);
            const onCard = r && r.height > 0 && r.bottom > box.top && r.top < view;
            const x = onCard ? r.left - box.left + 10 : box.width / 2;
            const y = (onCard ? r.top - box.top + 6 : Math.max(48, view - box.top - 40)) - nth * 34;
            return (
              <span key={`${s.id}:${s.say.text === null ? "dots" : s.say.at}`} class="play-say" data-typing={s.say.text === null ? "" : undefined}
                data-centre={onCard ? undefined : ""} data-me={s.hue === null ? "" : undefined}
                data-peer-hue={s.hue === null ? undefined : peerHue(s.hue)} style={{ left: `${x}px`, top: `${y}px` }}>
                <b class="play-say-who">{s.name}</b>
                {s.say.text === null
                  ? <span class="play-dots"><i /><i /><i /></span>
                  : <span class="play-say-text">{s.say.text}</span>}
              </span>
            );
          })}
        </div>
      )}
      <span class="sr-only" aria-live="polite">{said && <span key={said.seq}>{said.text}</span>}</span>
    </>
  );
}

// ---------------------------------------------------------------- group moments

/** The few entries a moment needs to read: cards and votes, and who wrote them. */
type Readable = { value: unknown };
const byOf = (v: unknown): string | null => {
  const { by, last } = v as { by?: { id?: unknown }; last?: unknown };
  // An action brought in from last time carries a name, but nobody wrote it now.
  return !last && typeof by?.id === "string" ? by.id : null;
};

/** How many small cards pop out of a moment's line. */
const BITS = 18;

/**
 * The board's group moments. `ready` is false while the board is still loading, so what the board already had is never
 * celebrated as new; only a change to the board (a card, a vote) can start one, not someone leaving.
 */
export function PlayMoments({ entries, cards, here, hues, veiled, ready, base = true, extra = NO_MOMENTS }: {
  entries: readonly Readable[]; cards: number; here: readonly string[]; hues: readonly (number | null)[]; veiled: boolean; ready: boolean;
  /** Whether Playful sessions' own moments count (its lab is on). Off, only `extra` and pushed moments show. */
  base?: boolean;
  /** Moments other features find true of the board now (Occasions, occasions.ts), each celebrated once like these. */
  extra?: readonly Moment[];
}) {
  const seen = useRef<Set<string> | null>(null);
  const [now, setNow] = useState<(Moment & { key: number; still: boolean; hues: (number | null)[] }) | null>(null);
  const [said, setSaid] = useState<{ seq: number; text: string } | null>(null);
  const keyRef = useRef(0);
  const facts = useMemo(() => {
    const wrote = new Set<string>(), voted = new Set<string>();
    for (const e of entries) {
      const t = (e.value as { t?: unknown } | null)?.t;
      const id = byOf(e.value);
      if (id === null) continue;
      if (t === "card") wrote.add(id);
      else if (t === "vote") voted.add(id);
    }
    return { wrote, voted };
  }, [entries]);
  const latest = useRef({ here, hues, veiled, cards });
  latest.current = { here, hues, veiled, cards };

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const baseWas = useRef(base);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const show = (first: Moment) => {
    const l = latest.current;
    const key = ++keyRef.current;
    setNow({ ...first, key, still: motionLevel() !== "full", hues: [...l.hues] });
    setSaid((w) => ({ seq: (w?.seq ?? 0) + 1, text: first.text }));
    cue(momentCue(l.hues), "celebrate");
    tellShown(first);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; setNow((w) => (w?.key === key ? null : w)); }, MOMENT_MS);
  };

  useEffect(() => {
    if (!ready) return;
    const l = latest.current;
    const own = base ? momentsOf({ cards: l.cards, wrote: facts.wrote, voted: facts.voted, here: l.here, veiled: l.veiled }) : [];
    const all = [...own, ...extra];
    const before = seen.current;
    if (!before) { seen.current = new Set(all.map((x) => x.id)); return; }
    // Turning Playful sessions on part way through counts what the board already had as seen, not as news.
    if (baseWas.current !== base) { baseWas.current = base; for (const x of all) before.add(x.id); return; }
    const fresh = all.filter((x) => !before.has(x.id));
    for (const x of all) before.add(x.id);
    const first = fresh[0];
    if (first) show(first);
  }, [facts, ready, base, extra]);

  // A timed moment (the clock going past midnight, say) shows when it comes, once per visit like the rest.
  useEffect(() => onPushed((m) => {
    const before = seen.current;
    if (!before || before.has(m.id)) return;
    before.add(m.id);
    show(m);
  }), []);

  return (
    <>
      {now && (
        <div key={now.key} class="play-moment" data-still={now.still ? "" : undefined} aria-hidden="true">
          <span class="play-moment-line"><span class="play-moment-spark">{now.mark ?? "✦"}</span>{now.text}</span>
          {!now.still && (
            <span class="play-bits">
              {Array.from({ length: BITS }, (_, i) => {
                const h = now.hues.length ? now.hues[i % now.hues.length] : null;
                // Spread round a half circle below the line, each a little different, the same every time.
                const a = -170 + (i * 160) / (BITS - 1) + ((i * 37) % 11) - 5;
                const d = 70 + ((i * 53) % 60);
                return <i key={i} data-peer-hue={h === null || h === undefined ? undefined : peerHue(h)} data-me={h === null || h === undefined ? "" : undefined}
                  style={{ "--a": `${a}deg`, "--d": `${d}px`, "--s": `${((i * 29) % 5) * 40 - 80}deg`, "--k": i % 4 }} />;
              })}
            </span>
          )}
        </div>
      )}
      <span class="sr-only" aria-live="polite">{said && <span key={said.seq}>{said.text}</span>}</span>
    </>
  );
}
