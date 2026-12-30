// Session helper (Labs, helper.ts): the helper's line above the board. Its face is Mini's own bot face (the kit's
// BotAvatar), never a person's: it thinks for a moment before it speaks, and its words unfold one at a time. A note about
// cards lights those cards on the board; a theme can be stacked with one press. Everything it writes is a note in the
// session, so everyone reads the same words, and every note says who asked.
import type { JSX } from "preact";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { BotAvatar, Button, IconButton, MenuItem, MenuSep, Popover, motionLevel, type BotAvatarState } from "@mini/kit";
import { mini } from "@mini/sdk";
import {
  agoText, askedNoteId, earlierLabel, earlierOf, sinceOf, sinceText, eventNoteId, groupsOf, groupsText, helperLab, HELPER_ID, lastActivity, laneNames, notesOf, oldNotes,
  otherSide, PHASE_SAID, promptText, quietDue, quietKey, sumText, whyText, writerOf,
  type HelperIn, type HelperMode, type HelperNote, type NoteGroup, type NoteKind, type NoteWhy, type PhaseEnd,
} from "./helper";
import { oneLine, RULES_ID, stackId, stackNameId, type Board, type CardView, type Entry, type Item, type Kind, type Person } from "./model";
import type { Room } from "./rooms";
import type { Stacks } from "./stacks";
import { focusLost, useKeepFocus } from "./keepFocus";
import "./helper.css";

/** Creative's `labsHelper` setting, followed live; off when Creative is not hosted. */
export function useHelperLab(): boolean {
  const [on, setOn] = useState(() => { try { return helperLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(helperLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** How long the helper thinks before it speaks: long enough to see, short enough never to wait on. */
const THINK_MS = 650;
/** How long after a part ends the helper sums it up: the board settles first (cards turning over, counts showing). */
const SETTLE_MS = 1400;
/** How long the cards a theme is about stay lit after a press. */
const LIT_MS = 2600;
/** The menu's width, as Session's. */
const MENU_WIDTH = 236;

export const HELPER_FAILED = "The helper's note was not saved";
const AWAY_FAILED = "The helper did not leave";
const MODE_FAILED = "The helper's setting was not changed";
const STACK_FAILED = "The cards were not stacked";

export interface SessionHelperProps {
  room: Room<Item>;
  helper: HelperIn;
  entries: readonly Entry<Item>[];
  board: Board;
  kind: Kind;
  /** Vote counts are hidden: the helper never says them. */
  veiled: boolean;
  /** A writing round is on: the helper reads no cards until it ends. */
  roundOn: boolean;
  /** When the current or last writing round started, so its end is summed up once. */
  roundStarts: number | null;
  /** The live session has ended. */
  ended: boolean;
  me: Person;
  readOnly: boolean;
  /** Who is here, by id: the helper's own notes are written by one of their screens. */
  here: readonly string[];
  /** Card stacks, when that lab is on: a theme can then be stacked with a press. */
  stacks?: Stacks | undefined;
  /** The card on screen in a live session, the helper's first pick for "the other side". */
  spot: string | null;
  track: <T>(p: Promise<T>) => Promise<T>;
  failed: (what: string) => (e: unknown) => void;
  /** The screen's one status line, for what a press did. */
  said: (text: string) => void;
}

/** The note a press or an event writes, with the old notes cleared so a session never fills up. */
function noteOps(id: string, note: HelperNote, entries: readonly Entry<Item>[]) {
  const stale = oldNotes(notesOf(entries)).filter((n) => n !== id);
  return [{ op: "set" as const, id, value: note as Item }, ...stale.map((n) => ({ op: "del" as const, id: n }))];
}

/** The card the helper takes the other side of: the one on screen, else the one the keyboard was last on, else the one
 *  with the most votes (when they are not hidden), else the newest. */
function otherTarget(board: Board, spot: string | null, last: string | null, veiled: boolean): CardView | null {
  const all = board.lanes.flatMap((l) => l.cards);
  const by = (id: string | null) => (id ? all.find((c) => c.id === id) ?? null : null);
  const picked = by(spot) ?? by(last);
  if (picked) return picked;
  if (!veiled) {
    const top = [...all].sort((a, b) => b.votes - a.votes || a.card.at - b.card.at)[0];
    if (top && top.votes > 0) return top;
  }
  return [...all].sort((a, b) => b.card.at - a.card.at)[0] ?? null;
}

/** Light the cards a theme is about, on this screen only. Returns how to put the light out. */
function light(ids: readonly string[], scroll: boolean, visit = false): () => void {
  const els = ids.flatMap((id) => [...document.querySelectorAll<HTMLElement>(`.creative-app .card[data-card="${CSS.escape(id)}"]`)]);
  els.forEach((el, i) => { el.classList.add("helper-lit"); el.style.setProperty("--hl", String(i)); });
  if (scroll && els[0]) els[0].scrollIntoView({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  const away = visit ? tour(els) : null;
  return () => { away?.(); els.forEach((el) => { el.classList.remove("helper-lit", "helper-touched"); el.style.removeProperty("--hl"); }); };
}

/** How long the helper's face stays at each card it visits, and how long it takes to go home. */
const VISIT_MS = 520;
const HOME_MS = 360;
const tourMs = (n: number): number => VISIT_MS * (n + 0.6) + HOME_MS;

/**
 * The helper leaves its seat and goes to the cards it talks about: a small copy of its face glides from the line to
 * each card's corner in turn and taps it, then floats home. It is drawn in the agent colour with the word "Helper" so it
 * never reads as a person's cursor, it is only on the screen that pressed, and it does not travel under Reduce Motion.
 * Returns how to call it back early.
 */
function tour(cards: readonly HTMLElement[]): (() => void) | null {
  const seat = document.querySelector<HTMLElement>(".creative-app .helper-strip .helper-face");
  const app = seat?.closest<HTMLElement>(".creative-app");
  const face = seat?.firstElementChild;
  if (!seat || !app || !face || cards.length === 0 || motionLevel() !== "full") return null;
  const g = document.createElement("div");
  g.className = "helper-guide";
  g.setAttribute("aria-hidden", "true");
  g.append(face.cloneNode(true));
  const tag = document.createElement("span");
  tag.className = "helper-guide-tag";
  tag.textContent = "Helper";
  g.append(tag);
  const at = (r: DOMRect, x: number, y: number) => g.style.setProperty("translate", `${Math.round(r.left + x)}px ${Math.round(r.top + y)}px`);
  const home = () => at(seat.getBoundingClientRect(), 0, 0);
  home();
  app.append(g);
  seat.classList.add("helper-away");
  const timers: ReturnType<typeof setTimeout>[] = [];
  cards.forEach((el, i) => {
    timers.push(setTimeout(() => {
      cards[i - 1]?.classList.remove("helper-touched");
      const r = el.getBoundingClientRect();
      at(r, r.width - 18, -14);
      el.classList.add("helper-touched");
    }, VISIT_MS * (i + 0.5)));
  });
  const back = () => { home(); g.classList.add("going"); };
  const gone = () => { g.remove(); seat.classList.remove("helper-away"); };
  timers.push(setTimeout(() => { cards.at(-1)?.classList.remove("helper-touched"); back(); }, VISIT_MS * (cards.length + 0.6)));
  timers.push(setTimeout(gone, tourMs(cards.length)));
  return () => { for (const t of timers) clearTimeout(t); gone(); };
}

export function SessionHelper(p: SessionHelperProps) {
  const { room, helper, entries, board, kind, veiled, roundOn, me, readOnly, track, failed, said } = p;
  const notes = useMemo(() => notesOf(entries), [entries]);
  const [thinking, setThinking] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  // A note put away is this screen's choice only; the next note shows again.
  const [putAway, setPutAway] = useState<string | null>(null);
  const latest = notes[0] ?? null;
  const shown = latest && latest.id !== putAway ? latest : null;
  // Notes that were already there when this screen opened the session do not unfold again.
  const seen = useRef<Set<string> | null>(null);
  if (seen.current === null) seen.current = new Set(notes.map((n) => n.id));
  const fresh = shown !== null && !seen.current.has(shown.id);
  // A new note is read out on every screen: it came in silence, also for the person who asked.
  const [heard, setHeard] = useState("");
  useEffect(() => {
    if (!shown) return;
    if (!seen.current?.has(shown.id)) setHeard(`Helper: ${[shown.value.text, ...(shown.value.asks ?? [])].join(" ")}`);
    seen.current?.add(shown.id);
  }, [shown]);
  // The notes under the one on show lie as a small stack behind the line; "Earlier" fans them out.
  const earlier = useMemo(() => earlierOf(notes, shown?.id ?? null), [notes, shown]);
  const [open, setOpen] = useState(false);
  const earlierId = useId();
  useEffect(() => { if (earlier.length === 0) setOpen(false); }, [earlier.length]);

  // "Put this note away" goes with its note, and Ask is off while the helper thinks: the keyboard stays on this line.
  const strip = useRef<HTMLElement>(null);
  const toActions = () => strip.current?.querySelector<HTMLElement>(".helper-actions button:not(:disabled)")?.focus({ preventScroll: true });
  useKeepFocus(strip, toActions);
  const asked = useRef(false);
  useLayoutEffect(() => {
    if (thinking || !asked.current) return;
    asked.current = false;
    if (focusLost()) toActions();
  }, [thinking]);

  // "Ago" moves on by itself.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  // The card the keyboard was last on, for "the other side".
  const lastCard = useRef<string | null>(null);
  useEffect(() => {
    const on = (e: FocusEvent) => { const id = (e.target as Element | null)?.closest?.<HTMLElement>(".card[data-card]")?.dataset.card; if (id) lastCard.current = id; };
    document.addEventListener("focusin", on);
    return () => document.removeEventListener("focusin", on);
  }, []);

  // Everything the helper writes goes through here: the newest board, the newest notes.
  const now_ = useRef(p);
  now_.current = p;
  const write = useCallback((id: string, kindOf: NoteKind, why: NoteWhy, body: Pick<HelperNote, "text" | "card" | "groups" | "asks">): Promise<void> => {
    const { room: r, entries: es, me: self } = now_.current;
    const note: HelperNote = { t: "helpnote", kind: kindOf, why, by: self, at: Date.now(), ...body };
    if (note.card === undefined) delete note.card;
    if (!note.groups?.length) delete note.groups;
    if (!note.asks?.length) delete note.asks;
    return track(r.batch(noteOps(id, note, es)));
  }, [track]);

  /** What a press asks of the helper: it thinks for a moment, then writes its note. */
  const ask = useCallback((what: NoteKind) => {
    setMenu(null);
    setPutAway(null);
    const { board: b, kind: k, veiled: v, stacks: st, me: self, spot } = now_.current;
    const at = Date.now();
    let body: Pick<HelperNote, "text" | "card" | "groups" | "asks">;
    if (what === "groups") {
      const groups = groupsOf(b, st?.under);
      body = { text: groupsText(groups, laneNames(b)), groups };
    } else if (what === "sum") {
      body = { text: sumText({ board: b, kind: k, veiled: v, groups: groupsOf(b, st?.under) }) };
    } else if (what === "other") {
      const card = otherTarget(b, spot, lastCard.current, v);
      if (!card) return;
      const turn = notesOf(now_.current.entries).filter((n) => n.value.kind === "other" && n.value.card === card.id).length;
      const side = otherSide(card, turn);
      body = { text: side.text, card: card.id, asks: side.asks };
    } else {
      body = { text: promptText(b, k, v, `${self.id}:${at}`) };
    }
    asked.current = true;
    setThinking(true);
    const wait = motionLevel() === "off" ? 0 : THINK_MS;
    setTimeout(() => {
      void write(askedNoteId(at, self.id), what, "asked", body).then(() => said("The helper answered."), failed(HELPER_FAILED)).finally(() => setThinking(false));
    }, wait);
  }, [write, failed, said]);

  const setMode = (mode: HelperMode) => {
    setMenu(null);
    if (mode === helper.mode) return;
    void track(room.update(HELPER_ID, { ...helper, mode })).catch(failed(MODE_FAILED));
  };
  const sendAway = () => {
    setMenu(null);
    const ops = [{ op: "del" as const, id: HELPER_ID }, ...notes.map((n) => ({ op: "del" as const, id: n.id }))];
    void track(room.batch(ops)).then(() => said("The helper left the session."), failed(AWAY_FAILED));
  };

  // ---------------------------------------------------------------- riding along

  const writes = !readOnly && writerOf(helper, p.here.includes(me.id) ? p.here : [...p.here, me.id]) === me.id;
  // A quiet room: one prompt per lull, written by one screen.
  const last = useMemo(() => lastActivity(entries), [entries]);
  const due = writes ? quietDue(helper, last, Date.now(), roundOn) : null;
  useEffect(() => {
    if (due === null) return;
    const id = eventNoteId("quiet", quietKey(last));
    const t = setTimeout(() => {
      const c = now_.current;
      if (c.room.get(id) || c.roundOn) return;
      void write(id, "prompt", "quiet", { text: promptText(c.board, c.kind, c.veiled, id) }).catch(() => { /* a quiet prompt that did not land is not worth a line */ });
    }, Math.max(0, due - Date.now()));
    return () => clearTimeout(t);
  }, [due, last, write]);

  // A part's end: summed up once, a moment after, so the board has settled.
  const rulesAt = useMemo(() => { for (const e of entries) if (e.id === RULES_ID && e.value.t === "rules") return e.value.at; return 0; }, [entries]);
  const before = useRef({ roundOn, veiled, ended: p.ended });
  // Kept past the render that saw the end: a card that lands while the board settles does not take the sum away.
  const settling = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(settling.current), []);
  useEffect(() => { if (!writes || helper.mode !== "along") clearTimeout(settling.current); }, [writes, helper.mode]);
  useEffect(() => {
    const was = before.current;
    before.current = { roundOn, veiled, ended: p.ended };
    if (!writes || helper.mode !== "along") return;
    const end: [PhaseEnd, string] | null =
      was.roundOn && !roundOn && p.roundStarts !== null ? ["round", `round:${p.roundStarts.toString(36)}`]
      : was.veiled && !veiled ? ["votes", `votes:${rulesAt.toString(36)}`]
      : !was.ended && p.ended ? ["live", `live:${last.toString(36)}`]
      : null;
    if (!end) return;
    const id = eventNoteId("phase", end[1]);
    clearTimeout(settling.current);
    settling.current = setTimeout(() => {
      const c = now_.current;
      if (c.room.get(id) || c.board.cards === 0) return;
      const groups = groupsOf(c.board, c.stacks?.under);
      void write(id, "sum", "phase", { text: sumText({ board: c.board, kind: c.kind, veiled: c.veiled, groups, ended: PHASE_SAID[end[0]] }), groups }).catch(() => { /* as above */ });
    }, motionLevel() === "off" ? 0 : SETTLE_MS);
  }, [roundOn, veiled, p.ended, writes, helper.mode, p.roundStarts, rulesAt, last, write]);

  // ---------------------------------------------------------------- drawing

  const state: BotAvatarState = thinking ? "thinking" : "idle";
  const idleLine = helper.mode === "along"
    ? "Riding along. I'll offer a prompt if the room goes quiet, and sum up when a part of the session ends."
    : "Here when you ask.";
  const target = useMemo(() => otherTarget(board, p.spot, lastCard.current, veiled), [board, p.spot, veiled]);
  const canRead = !roundOn && board.cards > 0;

  return (
    <section ref={strip} class={`helper-strip${thinking ? " thinking" : ""}${open ? " open" : ""}`} aria-label="Session helper"
      data-under={open ? undefined : String(Math.min(earlier.length, 2))}>
      <span class="sr-only helper-heard" role="status">{heard}</span>
      <span class="helper-face"><BotAvatar seed={`creative-helper:${kind}`} state={state} size="md" /></span>
      <div class="helper-body">
        <p class="helper-head">
          <strong>Helper</strong><span class="helper-tag">Bot</span>
          <span class="muted">{shown ? ` · ${whyText(shown.value)} · ${agoText(shown.value.at, now)}` : thinking ? " · Thinking" : ""}</span>
        </p>
        {thinking ? <p class="helper-thinking muted" aria-hidden="true"><span /><span /><span /></p>
          : shown ? <NoteView key={shown.id} note={shown.value} fresh={fresh} board={board} roundOn={roundOn} stacks={readOnly ? undefined : p.stacks} room={room} me={me} track={track} failed={failed} said={said} />
          : <p class="helper-idle muted">{idleLine}</p>}
      </div>
      <span class="helper-actions">
        {!readOnly && (
          <Button size="sm" kind="ghost" icon="wand" haspopup="menu" expanded={menu !== null} disabled={thinking}
            onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: r.right - MENU_WIDTH, y: r.bottom + 4 }); }}>
            Ask
          </Button>
        )}
        {earlier.length > 0 && (
          <button type="button" class="helper-earlier-toggle" aria-expanded={open} aria-controls={earlierId} onClick={() => setOpen(!open)}>
            {open ? "Hide earlier" : earlierLabel(earlier.length)}
          </button>
        )}
        {shown && <IconButton icon="x" label="Put this note away" onClick={() => setPutAway(shown.id)} />}
      </span>
      {open && (
        <ol id={earlierId} class="helper-earlier" aria-label="Earlier notes">
          {earlier.map((n, i) => (
            <li key={n.id} style={{ "--ei": String(i) } as JSX.CSSProperties}>
              <span class="helper-earlier-why muted">{whyText(n.value)} · {agoText(n.value.at, now)}</span>
              <span class="helper-earlier-text">{n.value.text}</span>
              {n.value.asks && n.value.asks.length > 0 && <span class="helper-earlier-asks muted">{n.value.asks.join(" ")}</span>}
            </li>
          ))}
        </ol>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Ask the helper" onClose={() => setMenu(null)}>
          {canRead && <MenuItem icon="layers" agent onClick={() => ask("groups")}>Find cards that say the same</MenuItem>}
          {canRead && <MenuItem icon="list" agent onClick={() => ask("sum")}>Sum up so far</MenuItem>}
          {canRead && target && <MenuItem icon="split" agent sub={`“${oneLine(target.card.text, 28)}”`} onClick={() => ask("other")}>Argue the other side</MenuItem>}
          <MenuItem icon="zap" agent onClick={() => ask("prompt")}>Give us a prompt</MenuItem>
          {roundOn && <MenuItem disabled sub="So nobody's words show early">Reads the cards after the round</MenuItem>}
          <MenuSep />
          <MenuItem check={helper.mode === "along"} sub="Speaks up when it's quiet" onClick={() => setMode("along")}>Ride along</MenuItem>
          <MenuItem check={helper.mode === "asked"} onClick={() => setMode("asked")}>Only when asked</MenuItem>
          <MenuSep />
          <MenuItem icon="logout" onClick={sendAway}>Send the helper away</MenuItem>
        </Popover>
      )}
    </section>
  );
}

/**
 * Under a prompt, what came of it, live: the count of cards written since ticks up as people write, with who wrote them.
 * The helper's face gives a small nod each time the count grows, on every screen.
 */
function SinceLine({ board, at, round }: { board: Board; at: number; round: boolean }) {
  const since = useMemo(() => sinceOf(board, at), [board, at]);
  const was = useRef(since.n);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (since.n > was.current) {
      setBump((b) => b + 1);
      const face = document.querySelector<HTMLElement>(".creative-app .helper-strip .helper-face");
      if (face && motionLevel() === "full") { face.classList.remove("helper-nod"); void face.offsetWidth; face.classList.add("helper-nod"); }
    }
    was.current = since.n;
  }, [since.n]);
  const text = sinceText(since, round);
  return (
    <p class="helper-since" aria-live="polite">
      {text ? <span key={bump} class={bump > 0 ? "helper-since-tick" : undefined}>{text}</span> : <span class="muted">No cards yet since this prompt</span>}
    </p>
  );
}

/** Words that unfold one at a time, when the note is new to this screen. */
function Unfold({ text, fresh }: { text: string; fresh: boolean }) {
  if (!fresh) return <>{text}</>;
  const words = text.split(/(\s+)/);
  let i = 0;
  return (
    <>
      <span class="sr-only">{text}</span>
      <span aria-hidden="true">{words.map((w, k) => (/^\s+$/.test(w) ? w : <span key={k} class="helper-word" style={{ "--wi": String(i++) } as JSX.CSSProperties}>{w}</span>))}</span>
    </>
  );
}

function NoteView({ note, fresh, board, roundOn, stacks, room, me, track, failed, said }: {
  note: HelperNote; fresh: boolean; board: Board; roundOn: boolean; stacks?: Stacks | undefined; room: Room<Item>; me: Person;
  track: <T>(p: Promise<T>) => Promise<T>; failed: (what: string) => (e: unknown) => void; said: (text: string) => void;
}) {
  const cards = useMemo(() => new Map(board.lanes.flatMap((l) => l.cards.map((c) => [c.id, c] as const))), [board]);
  const lit = useRef<(() => void) | null>(null);
  // A pressed light (and the helper's visit) runs its course; a hover's light goes when the pointer does.
  const pinned = useRef(false);
  const out = () => { lit.current?.(); lit.current = null; pinned.current = false; };
  const unhover = () => { if (!pinned.current) out(); };
  useEffect(() => out, []);
  const hold = (ids: readonly string[], scroll: boolean, ms?: number) => {
    if (ms === undefined && pinned.current) return;
    out();
    const here = ids.filter((id) => cards.has(id));
    // A press (not a hover) sends the helper's face over to the cards.
    const off = light(here, scroll, ms !== undefined);
    lit.current = off;
    if (ms) {
      pinned.current = true;
      setTimeout(() => { if (lit.current === off) out(); }, Math.max(ms, tourMs(here.length)));
    }
  };
  const stackGroup = (g: NoteGroup) => {
    if (!stacks) return;
    const here = g.cards.filter((id) => cards.get(id)?.card.lane === g.lane);
    const top = stacks.under.get(here[0] ?? "") ?? here[0];
    if (!top || here.length < 2) return;
    const at = Date.now();
    const going = here.filter((id) => id !== top && stacks.under.get(id) !== top).flatMap((id) => [id, ...(stacks.piles.get(id) ?? [])]);
    if (going.length === 0) { said("Those cards are already in one stack."); return; }
    const ops: { op: "set"; id: string; value: Item }[] = going.map((id) => ({ op: "set", id: stackId(id), value: { t: "stack", card: id, onto: top, by: me, at } }));
    if (!room.get(stackNameId(top))) ops.push({ op: "set", id: stackNameId(top), value: { t: "stackname", card: top, name: g.name, by: me, at } });
    void track(room.batch(ops)).then(() => said(`Stacked ${going.length + 1} cards as ${g.name}.`), failed(STACK_FAILED));
  };
  const about = note.card ? cards.get(note.card) : undefined;
  const groups = (note.groups ?? []).filter((g) => g.cards.filter((id) => cards.has(id)).length >= 2);
  return (
    <div class={`helper-note ${note.kind}${fresh ? " fresh" : ""}`}>
      <p class="helper-text"><Unfold text={note.text} fresh={fresh} /></p>
      {note.kind === "prompt" && <SinceLine board={board} at={note.at} round={roundOn} />}
      {note.asks && note.asks.length > 0 && (
        <ol class="helper-asks">
          {note.asks.map((q, i) => <li key={q} style={{ "--ai": String(i) } as JSX.CSSProperties}>{q}</li>)}
        </ol>
      )}
      {about && <button type="button" class="helper-chip" onClick={() => hold([about.id], true, LIT_MS)} onMouseEnter={() => hold([about.id], false)} onMouseLeave={unhover}>Show the card</button>}
      {groups.length > 0 && (
        <ul class="helper-groups" aria-label="Themes">
          {groups.map((g, i) => {
            const n = g.cards.filter((id) => cards.has(id)).length;
            return (
              <li key={`${g.lane}:${g.cards[0]}`} style={{ "--gi": String(i) } as JSX.CSSProperties}>
                <button type="button" class="helper-chip" aria-label={`${g.name}, ${n === 1 ? "1 card. Show it" : `${n} cards. Show them`}`}
                  onClick={() => hold(g.cards, true, LIT_MS)} onMouseEnter={() => hold(g.cards, false)} onMouseLeave={unhover} onFocus={() => hold(g.cards, false)} onBlur={unhover}>
                  <span class="helper-chip-name">{g.name}</span><span class="helper-chip-n">{n}</span>
                </button>
                {stacks && <Button size="sm" kind="ghost" icon="layers" onClick={() => stackGroup(g)}>Stack them</Button>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
