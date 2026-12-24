// Calm when the connection drops (Labs, `labsSteady`; steady.ts has the words and the rules). Three things:
//
// - The pill at the top of the board. While the link is down it says how many of your changes are kept here; past a
//   while it stops looking busy and says they are safe. Coming back it says "Sending 3 changes", then "Back online ·
//   3 sent", with a button to the cards that came in while you were away.
// - Marks on the cards: a dashed edge on a card whose change is waiting, which turns solid and fades as each one lands,
//   one after another; a soft glow, once, on the cards that came in from others while you were away.
// - The two-versions sheet: when your change and someone else's to the same card can't both stand, both versions side by
//   side (the words that differ lit), and a plain choice. Nothing of yours is dropped without you seeing it.
//
// Motion is opacity, outline and transform only; under reduced motion the marks and the sheet simply show.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Card, Person } from "./model";
import {
  arrivedWhileAway, backSaid, BACK_MS, BACK_NEW_MS, choicesOf, type Choice, type Clash, clashLine, clashOf, clashTitle,
  DROP_REST_MS, DROP_SHOW_MS, type Drop, freshWords, landed, MARK_MS, noteWaiting, type Phase, phaseAt, pillWords,
  planOf, queueClash, settledSaid, startDrop, steadyLab, SYNC_GIVE_UP_MS, TICK_GAP_MS, waitingCards, wordsDiff,
} from "./steady";
import "./steady.css";

/** How long after the link is back a screen reader hears what happened: long enough for the board to catch up. */
const SAY_AFTER_MS = 600;

/** Follows Creative's Labs switch. */
export function useSteadyLab(): boolean {
  const [on, setOn] = useState(() => { try { return steadyLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(steadyLab(s))); } catch { return undefined; } }, []);
  return on;
}

interface EntryLike { id: string; value: unknown; pending?: boolean }

/** What Steady needs of the room: its conflicts, and two writes. */
export interface SteadyRoom {
  subscribe(event: "conflict", cb: (e: { id: string; mine: unknown; theirs: { value?: unknown; by?: string } }) => void): () => void;
  patch(id: string, fields: Partial<Card>, base: Card): Promise<unknown>;
  update(id: string, value: Card): Promise<unknown>;
  readonly readOnly?: boolean;
}

export interface SteadyProps {
  room: SteadyRoom;
  entries: readonly EntryLike[];
  /** The link to the session is down right now (no delay: Steady waits its own short moment before showing anything). */
  offline: boolean;
  me: Person;
  peers: readonly { id: string; name: string }[];
  laneName: (id: string) => string;
  /** Card ids whose clash this sheet is showing: Session's own error line stays quiet for them. */
  quiet?: { current: Set<string> };
  /** For tests: the clock. */
  now?: () => number;
}

type Mark = "waiting" | "sent" | "arrived" | "clash";

export function Steady({ room, entries, offline, me, peers, laneName, quiet, now: clock = Date.now }: SteadyProps) {
  const now = clock();
  const pill = useRef<HTMLSpanElement>(null);
  const [, wake] = useState(0);
  const drop = useRef<Drop | null>(null);
  const shown = useRef(false);
  const done = useRef<{ at: number; sent: number; fresh: string[]; people: string[] } | null>(null);
  const lands = useRef(new Map<string, number>());
  const [clashes, setClashes] = useState<Clash[]>([]);
  const [said, setSaid] = useState("");

  // The drop: when it began, what was on the board, every card that waited, when it came back.
  if (offline && !drop.current) { drop.current = startDrop(now, entries); shown.current = false; done.current = null; lands.current.clear(); }
  if (drop.current) {
    drop.current = noteWaiting(drop.current, entries);
    if (offline && drop.current.back !== undefined) drop.current = { ...drop.current, back: undefined };
    if (!offline && drop.current.back === undefined) drop.current = { ...drop.current, back: now };
  }
  const d = drop.current;
  const waiting = d ? waitingCards(entries) : [];
  const waitingNow = new Set(waiting);
  const clashed = useMemo(() => new Set(clashes.map((c) => c.id)), [clashes]);
  let phase: Phase = d ? phaseAt({ offline, since: d.at, now, waiting: waiting.length, back: d.back, shown: shown.current }) : "steady";
  if (phase === "reconnecting" || phase === "resting") shown.current = true;
  // Back and nothing left to send: count once what was sent and what came in, then let the pill say it for a moment.
  if (d && phase === "back" && !done.current) {
    const fresh = arrivedWhileAway(d.before, entries, me.id);
    done.current = { at: now, sent: landed(d, entries, clashed).length, fresh: fresh.ids, people: fresh.people };
  }
  // Back: what others added keeps arriving for a moment (the board reloads after the queue is sent), so the count of
  // new cards grows until the pill goes.
  if (d && phase === "back" && done.current) {
    const fresh = arrivedWhileAway(d.before, entries, me.id);
    if (fresh.ids.length > done.current.fresh.length) done.current = { ...done.current, fresh: fresh.ids, people: fresh.people };
  }
  const out = done.current;
  if (d && phase === "back" && out && now - out.at >= (out.fresh.length ? BACK_NEW_MS : BACK_MS)) {
    drop.current = null;
    phase = "steady";
  }
  // Cards that landed while the link was coming back tick in one after another.
  if (d && !offline) {
    for (const id of d.waited) if (!waitingNow.has(id) && !lands.current.has(id)) lands.current.set(id, now + lands.current.size * TICK_GAP_MS);
  }

  // Wake at the next moment something changes by itself (shown, resting, given up sending, gone, a mark ending).
  useEffect(() => {
    const at: number[] = [];
    if (d && offline) at.push(d.at + DROP_SHOW_MS, d.at + DROP_REST_MS);
    if (d && d.back !== undefined && phase === "sending") at.push(d.back + SYNC_GIVE_UP_MS);
    if (out && phase === "back") at.push(out.at + (out.fresh.length ? BACK_NEW_MS : BACK_MS));
    for (const t of lands.current.values()) at.push(t + MARK_MS);
    const next = at.filter((t) => t > now).sort((a, b) => a - b)[0];
    if (next === undefined) return;
    // Effects run after paint, a little after this render read the clock: wait from the clock as it reads now.
    const t = setTimeout(() => wake((n) => n + 1), Math.max(0, next - clock()) + 5);
    return () => clearTimeout(t);
  });

  // Back: said once to a screen reader.
  // Said a moment after the link is back, once the board has caught up, so it is said once and right.
  const sayFor = useRef<number | null>(null);
  const outNow = useRef(out);
  outNow.current = out;
  const sayAt = out && phase === "back" && shown.current ? out.at : null;
  useEffect(() => {
    if (sayAt === null || sayFor.current === sayAt) return;
    const t = setTimeout(() => {
      sayFor.current = sayAt;
      const o = outNow.current;
      if (o) setSaid(backSaid(o.sent, o.fresh.length, o.people));
    }, SAY_AFTER_MS);
    return () => clearTimeout(t);
  }, [sayAt]);

  // Two versions of a card: the room says so; the sheet asks.
  const names = useRef(peers);
  names.current = peers;
  // Whether each clash came out of a drop (said "while you were offline") or happened live ("at the same moment").
  const fromDrop = useRef(new Map<string, boolean>());
  useLayoutEffect(() => room.subscribe("conflict", (e) => {
    const c = clashOf(e, (id) => names.current.find((p) => p.id === id)?.name ?? (id === me.id ? me.name : undefined));
    if (!c) return;
    quiet?.current.add(c.id);
    fromDrop.current.set(c.id, drop.current !== null);
    setClashes((list) => queueClash(list, c));
  }), [room, me.id, me.name, quiet]);
  const clash = clashes[0];
  const [busy, setBusy] = useState(false);
  const [failedChoice, setFailedChoice] = useState(false);
  const choose = useCallback(async (c: Clash, choice: Choice) => {
    const plan = planOf(c, choice, me, Date.now());
    setBusy(true);
    setFailedChoice(false);
    try {
      if (plan.do === "patch") await room.patch(plan.id, plan.fields, plan.base);
      else if (plan.do === "add") await room.update(globalThis.crypto.randomUUID(), plan.card);
      setClashes((list) => list.filter((x) => x !== c));
      quiet?.current.delete(c.id);
      setSaid(settledSaid(c, choice));
    } catch {
      // A new clash on the same card arrives as its own event and replaces this one; anything else can be tried again.
      setFailedChoice(true);
    } finally { setBusy(false); }
  }, [room, me, quiet]);

  // The marks on the cards: set on the cards' own elements, so no card code changes.
  const marks = new Map<string, { mark: Mark; i: number }>();
  if (d && (phase === "reconnecting" || phase === "resting" || phase === "sending")) waiting.forEach((id, i) => { marks.set(id, { mark: "waiting", i }); });
  let tick = 0;
  for (const [id, at] of lands.current) if (now < at + MARK_MS && !waitingNow.has(id)) marks.set(id, { mark: "sent", i: tick++ });
  if (out && phase === "back") out.fresh.forEach((id, i) => { if (now < out.at + MARK_MS * 2) marks.set(id, { mark: "arrived", i }); });
  if (clash) marks.set(clash.id, { mark: "clash", i: 0 });
  if (!d) lands.current.clear();
  const key = [...marks].map(([id, m]) => `${id}:${m.mark}:${m.i}`).join("|");
  useLayoutEffect(() => {
    const root = pill.current?.closest(".creative-app") ?? pill.current?.parentElement;
    if (!root) return;
    for (const el of root.querySelectorAll<HTMLElement>("[data-steady]")) {
      const id = el.dataset.card;
      if (!id || !marks.has(id)) { delete el.dataset.steady; el.style.removeProperty("--steady-i"); }
    }
    for (const [id, m] of marks) {
      const el = root.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
      if (!el) continue;
      if (el.dataset.steady !== m.mark) el.dataset.steady = m.mark;
      el.style.setProperty("--steady-i", String(Math.min(m.i, 12)));
    }
  });
  // Gone with the lab or the session: no mark stays behind.
  useEffect(() => () => {
    const root = pill.current?.closest(".creative-app");
    for (const el of root?.querySelectorAll<HTMLElement>("[data-steady]") ?? []) { delete el.dataset.steady; el.style.removeProperty("--steady-i"); }
  }, []);
  void key;

  const showFresh = () => {
    const root = pill.current?.closest(".creative-app");
    const first = out?.fresh.map((id) => root?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)).find(Boolean);
    first?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    first?.focus({ preventScroll: true });
    if (out && done.current === out) { done.current = { ...out, at: Date.now() - BACK_NEW_MS + MARK_MS }; wake((n) => n + 1); }
  };

  // The pill keeps its last words while it fades, so it never changes text on the way out.
  const last = useRef<{ phase: Phase; words: string; fresh: number }>({ phase: "steady", words: "", fresh: 0 });
  if (phase !== "steady") last.current = { phase, words: pillWords(phase, { waiting: waiting.length, sent: out?.sent ?? 0, fresh: out?.fresh.length ?? 0 }), fresh: phase === "back" ? out?.fresh.length ?? 0 : 0 };
  const view = last.current;
  const on = phase !== "steady";
  const busyLook = view.phase === "reconnecting" || view.phase === "sending";
  return (
    <>
      <span ref={pill} class="creative-reconnect steady-pill" data-shown={on ? "true" : undefined} data-state={view.phase} data-steady-pill="">
        <span aria-hidden="true" class="steady-pill-face">
          {busyLook ? <span class="steady-dots"><i /><i /><i /></span> : <Icon name={view.phase === "resting" ? "cloudoff" : "check"} size={12} />}
          <span key={view.words} class="steady-pill-words">{view.words}</span>
        </span>
        {view.fresh > 0 && (
          <button type="button" class="steady-fresh" tabIndex={on ? 0 : -1} onClick={showFresh}>{freshWords(view.fresh)}</button>
        )}
      </span>
      <span class="sr-only" role="status">{said}</span>
      {clash && (
        <ClashSheet key={clash.id} clash={clash} more={clashes.length - 1} laneName={laneName} offline={fromDrop.current.get(clash.id) === true}
          busy={busy} failed={failedChoice} readOnly={room.readOnly === true} onChoose={(choice) => void choose(clash, choice)} />
      )}
    </>
  );
}

function Words({ from, next }: { from: string; next: string }) {
  const pieces = wordsDiff(from, next);
  return <>{pieces.map((p, i) => (p.changed ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}

/** Both versions, side by side, and the choice. Not a dialog: the board stays usable around it. */
function ClashSheet({ clash, more, laneName, offline, busy, failed, readOnly, onChoose }: {
  clash: Clash; more: number; laneName: (id: string) => string; offline: boolean; busy: boolean; failed: boolean; readOnly: boolean; onChoose: (c: Choice) => void;
}) {
  const title = clashTitle(clash);
  const choices = choicesOf(clash, laneName);
  const [picked, setPicked] = useState<Choice | null>(null);
  const pick = (c: Choice) => { setPicked(c); onChoose(c); };
  const theirs = clash.kind === "gone" ? null : clash.theirs;
  return (
    <section class="steady-clash" aria-label={title} data-picked={picked ?? undefined} data-kind={clash.kind}>
      <header class="steady-clash-head">
        <Icon name="refresh" size={14} />
        <h2>{title}</h2>
        {more > 0 && <span class="steady-clash-more">{more === 1 ? "1 more after this" : `${more} more after this`}</span>}
      </header>
      <p class="steady-clash-line">{clashLine(clash, laneName, offline)}</p>
      <div class="steady-clash-pair">
        {theirs ? (
          <figure class="steady-version theirs">
            <figcaption>On the board now · {laneName(theirs.lane)}</figcaption>
            <p><Words from={clash.mine.text} next={theirs.text} /></p>
          </figure>
        ) : (
          <figure class="steady-version theirs gone">
            <figcaption>On the board now</figcaption>
            <p class="muted">Removed</p>
          </figure>
        )}
        <figure class="steady-version mine">
          <figcaption>Yours · {laneName(clash.mine.lane)}</figcaption>
          <p>{theirs ? <Words from={theirs.text} next={clash.mine.text} /> : clash.mine.text}</p>
        </figure>
      </div>
      <div class="steady-clash-actions">
        {readOnly ? <span class="muted">You can only look at this session now, so theirs stays.</span> : choices.map((c, i) => (
          <Button key={c.id} size="sm" kind={i === 1 ? "primary" : ""} disabled={busy} busy={busy && picked === c.id} onClick={() => pick(c.id)}>{c.label}</Button>
        ))}
        {failed && <span class="steady-clash-failed" role="status">That didn’t go through. Try again.</span>}
      </div>
    </section>
  );
}
