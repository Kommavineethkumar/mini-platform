// Tips while you learn Creative (Labs, tips.ts): the tip on screen, beside the control it is about.
//
// One tip at a time. It waits for a quiet moment, points at the real control (which gets a soft ring in the session's
// colour), shows the move in a tiny looping picture, and goes when the person does the thing (turning into a tick that
// folds back into the control), when they close it, or after a while untouched. It never takes the keyboard. A screen
// reader hears it once, politely. Memory is this device's only.
import type { JSX, RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type LiveSession } from "@mini/sdk";
import { Icon, useLiveSession } from "@mini/kit";
import type { Board, Entry, Item } from "./model";
import {
  boardFacts, EMPTY_TIPS, markTipDone, markTipSeen, newlyDone, nextTip, parseTips, placeTip, serializeTips, setTipsOff, TIP_AFTER_HOLD_MS, TIP_DONE_MS,
  TIP_DONE_TEXT, TIP_FIRST_MS, TIP_GAP_MS, TIP_SEEN_MS, TIP_SHOW_MS, tipsLab, tipText, TIPS_KEY, TIPS_OFF_LABEL, TIPS_OFF_SAID, type TipFacts, type TipId, type TipMemory,
} from "./tips";
import "./tips.css";
import { onDevice } from "./kept";

/** Creative's `labsTips` setting, followed live; off when Creative is not hosted. */
export function useTipsLab(): boolean {
  const [on, setOn] = useState(() => { try { return tipsLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(tipsLab(s))); } catch { return undefined; } }, []);
  return on;
}

// ---------------------------------------------------------------- memory (this device)

const storage = () => onDevice;
let memory: TipMemory | null = null;
const heard = new Set<(m: TipMemory) => void>();
function readTips(): TipMemory {
  if (!memory) { try { memory = parseTips(storage()?.getItem(TIPS_KEY)); } catch { memory = EMPTY_TIPS; } }
  return memory;
}
function writeTips(next: TipMemory): void {
  if (next === readTips()) return;
  memory = next;
  try { storage()?.setItem(TIPS_KEY, serializeTips(next)); } catch { /* a full or refused store: the tips still keep to this view */ }
  for (const cb of heard) cb(next);
}
/** More › Show tips again. */
export function showTipsAgain(): void { writeTips(setTipsOff(readTips(), false)); }
/** Test hook: forget what this module read, so the next read is from storage. */
export function resetTipsForTest(): void { memory = null; }

/** What this device remembers about the tips, followed live (other windows too). */
export function useTipMemory(): TipMemory {
  const [m, setM] = useState(readTips);
  useEffect(() => {
    heard.add(setM);
    setM(readTips());
    const fromOther = (e: StorageEvent) => { if (e.key === TIPS_KEY) { memory = parseTips(e.newValue); setM(memory); } };
    window.addEventListener("storage", fromOther);
    return () => { heard.delete(setM); window.removeEventListener("storage", fromOther); };
  }, []);
  return m;
}

// ---------------------------------------------------------------- the pictures

/** A tiny picture of each move, looped twice and then still on its last frame (still at once with less motion). */
function TipDemo({ id }: { id: TipId }) {
  const body: Record<TipId, JSX.Element> = {
    add: (<>
      <rect class="td-card" x="6" y="5" width="32" height="20" rx="3" />
      <path class="td-ink td-l1" d="M11 11H31" /><path class="td-ink td-l2" d="M11 16H26" />
      <path class="td-caret" d="M27.5 14V18" />
    </>),
    move: (<>
      <rect class="td-lane" x="2" y="3" width="18" height="24" rx="3" /><rect class="td-lane" x="24" y="3" width="18" height="24" rx="3" />
      <rect class="td-card td-fill td-slide" x="5" y="9" width="12" height="9" rx="2" />
    </>),
    vote: (<>
      <rect class="td-card" x="4" y="6" width="36" height="18" rx="3" />
      <path class="td-ink" d="M9 12H24M9 17H19" />
      <path class="td-arrow" d="M33 19V12M30 15L33 12L36 15" />
    </>),
    live: (<>
      <circle class="td-card td-fill" cx="22" cy="20" r="5" />
      <path class="td-hand" d="M27 18L32 9" />
      <circle class="td-burst" cx="34" cy="7" r="2.5" />
    </>),
    screen: (<>
      <rect class="td-lane" x="8" y="2" width="28" height="17" rx="2" />
      <rect class="td-card td-fill td-lift" x="15" y="21" width="14" height="7" rx="1.5" />
    </>),
    group: (<>
      <rect class="td-card td-fill" x="20" y="9" width="17" height="12" rx="2" />
      <rect class="td-card td-fill td-pile" x="5" y="9" width="17" height="12" rx="2" />
    </>),
  };
  return <svg class={`tip-demo tip-demo-${id}`} viewBox="0 0 44 30" width="44" height="30" aria-hidden="true">{body[id]}</svg>;
}

// ---------------------------------------------------------------- where each tip points

const visible = (el: Element | null | undefined): el is HTMLElement => {
  if (!(el instanceof HTMLElement) || !el.isConnected || el.closest("[hidden]")) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 || r.height > 0;
};
const cardEl = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`.card[data-card="${CSS.escape(id)}"]`);

function anchorOf(id: TipId, root: HTMLElement, board: Board, me: string): HTMLElement | null {
  const cards = board.lanes.flatMap((l) => l.cards);
  switch (id) {
    case "add": return [...root.querySelectorAll<HTMLElement>("section.lane .lane-add textarea")].find(visible) ?? null;
    case "move": {
      const mine = cards.filter((c) => c.card.by?.id === me).sort((a, b) => b.card.at - a.card.at);
      for (const c of mine) { const el = cardEl(root, c.id); const more = el?.querySelector<HTMLElement>(".card-more button"); if (visible(more)) return more; if (visible(el)) return el; }
      return null;
    }
    case "vote": {
      // Someone else's card first: voting for your own idea is not the move to learn.
      const order = [...cards.filter((c) => c.card.by?.id !== me), ...cards.filter((c) => c.card.by?.id === me)];
      for (const c of order) { const v = cardEl(root, c.id)?.querySelector<HTMLElement>("button.vote:not([disabled])"); if (visible(v)) return v; }
      return null;
    }
    case "live": return [...root.querySelectorAll<HTMLElement>(".live-bar .live-hand")].find(visible) ?? null;
    case "screen": {
      const top = [...cards].sort((a, b) => b.votes - a.votes);
      for (const c of top) { const more = cardEl(root, c.id)?.querySelector<HTMLElement>(".card-more button"); if (visible(more)) return more; }
      return null;
    }
    case "group": {
      const lane = board.lanes.find((l) => l.cards.length >= 2 && l.cards.length === Math.max(...board.lanes.map((x) => x.cards.length)));
      for (const c of lane?.cards.slice(1) ?? []) { const el = cardEl(root, c.id); if (visible(el)) return el; }
      return null;
    }
  }
}

// ---------------------------------------------------------------- the tip

const FIELD = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
/** Not a quiet moment: typing, or a menu, dialog or sheet open anywhere in the app. Sitting in the very empty box a tip is
 *  about is quiet: that is the moment it helps. */
function noisy(doc: Document, about: HTMLElement | null): boolean {
  const a = doc.activeElement;
  if (a instanceof HTMLElement && a.matches(FIELD) && !(a === about && (a as HTMLTextAreaElement).value === "")) return true;
  return doc.querySelector('.mini-menu, .mini-dialog, .mini-sheet, [role="menu"], [role="dialog"], [role="alertdialog"]') !== null;
}

/** `done`: the person did the thing, so the tip shows a tick as it goes. */
type Shown = { id: TipId; text: string; phase: "in" | "done" | "out"; done?: true };

export interface SessionTipsProps {
  root: RefObject<HTMLElement>;
  ready: boolean;
  readonly: boolean;
  board: Board;
  entries: readonly Entry<Item>[];
  me: string;
  live: LiveSession | null;
  running: boolean;
  host: boolean;
  onScreen: boolean;
  stacksOn: boolean;
  votesLeft: number | null;
  /** Something else has the person's attention (a menu of the session, a writing round, a card on screen, catch-up). */
  busy: boolean;
  onSaid?: (text: string) => void;
}

export function SessionTips({ root, ready, readonly, board, entries, me, live, running, host, onScreen, stacksOn, votesLeft, busy, onSaid }: SessionTipsProps) {
  const mem = useTipMemory();
  const snap = useLiveSession(live);
  const fromBoard = useMemo(() => boardFacts(board, me), [board, me]);
  const stacked = useMemo(() => entries.some((e) => e.value.t === "stack" && e.value.by.id === me), [entries, me]);

  // Raised a hand or reacted: the hand is in the live snapshot; a reaction is a press of the bar's React.
  const [liveDone, setLiveDone] = useState(false);
  useEffect(() => { if (snap?.me.hand) setLiveDone(true); }, [snap?.me.hand]);
  useEffect(() => {
    const el = root.current;
    if (!el || liveDone) return;
    const press = (e: Event) => { if ((e.target as Element | null)?.closest?.(".live-hand, .live-react-open, .react-choice")) setLiveDone(true); };
    el.addEventListener("click", press, true);
    return () => el.removeEventListener("click", press, true);
  }, [root, liveDone]);

  // One of my cards changed lane while I was here.
  const lanes = useRef(new Map<string, string>());
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    if (moved) return;
    for (const l of board.lanes) for (const c of l.cards) {
      if (c.card.by?.id !== me) continue;
      const was = lanes.current.get(c.id);
      if (was !== undefined && was !== l.lane.id) { setMoved(true); return; }
      lanes.current.set(c.id, l.lane.id);
    }
  }, [board, me, moved]);

  const facts: TipFacts = {
    ready, readonly, mine: fromBoard.mine, cards: board.cards, moved, voted: fromBoard.voted,
    ...(running && !fromBoard.voted && fromBoard.otherVoter ? { voterFirst: fromBoard.otherVoter } : {}),
    votesLeft, live: running, liveDone, host: running && host, onScreen, stacksOn, crowded: fromBoard.crowdedLane !== undefined, stacked,
  };
  const factsNow = useRef(facts);
  factsNow.current = facts;

  // What the person did is kept as done, shown or not, so it is never taught.
  const doneKey = newlyDone(mem, facts).join(" ");
  useEffect(() => {
    if (!doneKey) return;
    let m = readTips();
    for (const id of doneKey.split(" ") as TipId[]) m = markTipDone(m, id);
    writeTips(m);
  }, [doneKey]);

  const [shown, setShown] = useState<Shown | null>(null);
  const shownNow = useRef(shown);
  shownNow.current = shown;
  const anchor = useRef<HTMLElement | null>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const readyAt = useRef<number | null>(null);
  if (ready && readyAt.current === null) readyAt.current = Date.now();
  if (!ready) readyAt.current = null;
  const lastEnd = useRef(0);

  const unlight = () => { anchor.current?.removeAttribute("data-tip-lit"); };
  const finish = useCallback((how: "out" | "gone") => {
    const s = shownNow.current;
    if (!s) return;
    unlight();
    lastEnd.current = Date.now();
    if (how === "gone") { anchor.current = null; setShown(null); return; }
    setShown({ ...s, phase: "out" });
  }, []);
  useEffect(() => () => unlight(), []);

  // A quiet moment, the right tip: show it beside its control.
  const candidate = nextTip(mem, facts);
  useEffect(() => {
    if (shown || !candidate) return;
    const el = root.current;
    if (!el) return;
    const tick = () => {
      if (shownNow.current || busy) return;
      const now = Date.now();
      if (readyAt.current === null || now - readyAt.current < TIP_FIRST_MS) return;
      if (lastEnd.current && now - lastEnd.current < TIP_GAP_MS) return;
      const id = nextTip(readTips(), factsNow.current);
      if (!id) return;
      const at = anchorOf(id, el, board, me);
      if (!at || noisy(el.ownerDocument, at)) return;
      anchor.current = at;
      at.setAttribute("data-tip-lit", "");
      setShown({ id, text: tipText(id, factsNow.current), phase: "in" });
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [shown, candidate, busy, root, board, me]);

  // Done while it shows: a tick, then it folds into the control.
  const id = shown?.id;
  const doneNow = shown?.phase === "in" && id !== undefined && (mem.done.includes(id) || newlyDone(mem, facts).includes(id));
  useEffect(() => {
    if (!doneNow) return;
    unlight();
    setShown((s) => (s ? { ...s, phase: "done", done: true } : s));
  }, [doneNow]);
  useEffect(() => {
    if (shown?.phase !== "done") return;
    const t = setTimeout(() => finish("out"), TIP_DONE_MS);
    return () => clearTimeout(t);
  }, [shown?.phase, finish]);
  // Tips turned off in another window: this one goes too.
  useEffect(() => { if (mem.off && shownNow.current?.phase === "in") finish("out"); }, [mem.off, finish]);

  // Counted as shown once it has been in view a moment, said once, and gone after a while unless held.
  const [held, setHeld] = useState(false);
  const late = useRef(false);
  useEffect(() => { late.current = false; }, [shown?.id]);
  useEffect(() => {
    if (shown?.phase !== "in") return;
    const which = shown.id;
    const seen = setTimeout(() => writeTips(markTipSeen(readTips(), which)), TIP_SEEN_MS);
    return () => clearTimeout(seen);
  }, [shown?.id, shown?.phase]);
  useEffect(() => {
    if (shown?.phase !== "in" || busy) return;
    if (held) return;
    const t = setTimeout(() => finish("out"), late.current ? TIP_AFTER_HOLD_MS : TIP_SHOW_MS);
    return () => { clearTimeout(t); late.current = true; };
  }, [shown?.id, shown?.phase, held, busy, finish]);

  // Folding away ends on the fold's animationend; with motion off there may be none.
  useEffect(() => {
    if (shown?.phase !== "out") return;
    const t = setTimeout(() => { anchor.current = null; setShown(null); }, TIP_DONE_MS);
    return () => clearTimeout(t);
  }, [shown?.phase]);

  // While something else has the person's attention the tip waits out of sight, and its control is not ringed for it.
  const resting = busy && shown?.phase === "in";
  useEffect(() => {
    if (shown?.phase !== "in") return;
    if (resting) unlight(); else anchor.current?.setAttribute("data-tip-lit", "");
  }, [resting, shown?.id, shown?.phase]);

  // Follow the control as the board scrolls and moves; a control that leaves the screen takes its tip with it.
  useLayoutEffect(() => {
    if (!shown || shown.phase === "out" || resting) return;
    let frame = 0;
    let lost = 0;
    const place = () => {
      const a = anchor.current;
      const b = bubble.current;
      if (b && a && visible(a)) {
        lost = 0;
        const r = a.getBoundingClientRect();
        const p = placeTip({ left: r.left, top: r.top, width: r.width, height: r.height }, { width: b.offsetWidth, height: b.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
        b.style.left = `${p.left}px`;
        b.style.top = `${p.top}px`;
        b.dataset.side = p.side;
        b.style.setProperty("--tip-notch", `${p.notch}px`);
      } else if (++lost > 2) { finish("gone"); return; }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [shown?.id, shown?.phase === "out", resting, finish]);

  const close = () => {
    // Keep the keyboard somewhere sensible if it was on the tip.
    if (bubble.current?.contains(document.activeElement)) (anchor.current ?? root.current)?.focus({ preventScroll: true });
    finish("out");
  };
  const off = () => { close(); writeTips(setTipsOff(readTips(), true)); onSaid?.(TIPS_OFF_SAID); };
  // The polite line stays in the page, so a tip's words are heard as they arrive.
  return (
    <>
      <div class="sr-only creative-tip-said" aria-live="polite">{shown?.phase === "in" ? `Tip: ${shown.text}` : ""}</div>
      {shown && <div
        ref={bubble} class={`creative-tip ${shown.phase}${resting ? " resting" : ""}`} data-tip={shown.id} role="note" aria-label="Tip"
        onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}
        onFocusIn={() => setHeld(true)} onFocusOut={() => setHeld(false)}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }}
        onAnimationEnd={(e) => { if (e.animationName === "creative-tip-fold" && e.target === e.currentTarget) { anchor.current = null; setShown(null); } }}
      >
        {!shown.done ? (
          <>
            <div class="tip-body">
              <TipDemo id={shown.id} />
              <p class="tip-text">{shown.text}</p>
            </div>
            <div class="tip-acts">
              <button type="button" class="tip-off" onClick={off}>{TIPS_OFF_LABEL}</button>
              <button type="button" class="tip-close" onClick={close}>Got it</button>
            </div>
          </>
        ) : (
          <p class="tip-done"><span class="tip-tick" aria-hidden="true"><Icon name="check" size={14} /></span>{TIP_DONE_TEXT}</p>
        )}
      </div>}
    </>
  );
}
