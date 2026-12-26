// The board comes back (Trail, Labs: Creative `labsTrail`; fromBoard.ts, docs/design/trail.md "The board comes back"). Under a
// session's title, one quiet line when the board it was put on has changed since: "From the board · 2 new cards and 1 card moved"
// with "Bring them in". Pressing it opens a small sheet (the kit's Popover as a dialog): the new cards as the stickies they were
// on the board, each ticked, under the lane they would land in, and the moves as "words → lane", each ticked. "Bring in 3" writes
// what is ticked in one step, offered back with Undo (undo.tsx); what was not ticked is set aside on this device and not offered
// again. Creative asks Canvas when the session opens, when the window comes back into focus, and each minute while it has it,
// only with the lab on; no answer keeps what was last known. Someone who can only look sees nothing.
//
// Motion: the line lands like a sticky put down (a small drop and a settle), once each time there is something new; the new cards
// drop into their lanes the same way once written, and a moved card lifts once where it lands. None of it with reduced motion
// or while the window is hidden. Kit tokens only (boardBack.css).
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Button, Checkbox, frameHidden, Icon, motionLevel, Popover, TRAIL_APP_ICON } from "@mini/kit";
import { mini, workFeedbackSource, type MiniLink, type WorkBoardNote } from "@mini/sdk";
import {
  BOARD_BACK_KEY, boardBackPlan, boardBackWords, bringInOps, keepBoardBack, readBoardBack, seenKey, sessionBoardOf, takeBackOps, type BoardBackPlan,
} from "./fromBoard";
import type { Item, Kind, Person } from "./model";
import type { Room } from "./rooms";
import type { Removed } from "./undo";
import { trailLab } from "./trail";
import "./boardBack.css";

/** How often Creative asks again while the window has the focus. */
export const BOARD_BACK_ASK_MS = 60_000;
const SHEET_WIDTH = 320;
const sheetWidth = (): number => Math.max(220, Math.min(SHEET_WIDTH, (typeof window === "undefined" ? SHEET_WIDTH : window.innerWidth) - 16));

const kvApi = () => { try { return mini.kv; } catch { return undefined; } };
const linkApi = (): MiniLink | undefined => { try { return (mini as { link?: MiniLink }).link; } catch { return undefined; } };
const labNow = (): boolean => { try { return trailLab(mini.settings); } catch { return false; } };
const moving = (): boolean => motionLevel() === "full" && !frameHidden();

/** A card just written drops in like a sticky put down; a moved one glows once where it lands. Nothing with reduced motion. */
function landCards(added: readonly string[], moved: readonly string[]): void {
  if (!moving() || typeof document === "undefined") return;
  let tries = 0;
  const left = new Set([...added, ...moved]);
  const look = () => {
    for (const id of [...left]) {
      const el = document.querySelector<HTMLElement>(`.creative-app [data-card="${CSS.escape(id)}"]`);
      if (!el?.animate) continue;
      left.delete(id);
      const i = added.indexOf(id);
      if (i >= 0) {
        el.animate(
          [
            { transform: "translateY(-18px) rotate(-3deg) scale(1.04)", opacity: 0 },
            { transform: "translateY(2px) rotate(0.6deg) scale(1)", opacity: 1, offset: 0.7 },
            { transform: "none", opacity: 1 },
          ],
          { duration: 420, delay: Math.min(i, 8) * 60, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" },
        );
      } else {
        el.animate([{ transform: "none" }, { transform: "translateY(-3px) scale(1.03)", offset: 0.4 }, { transform: "none" }], { duration: 520, easing: "cubic-bezier(.2,.8,.2,1)" });
      }
    }
    // The cards show once the room has the writes: look again for a second at most.
    if (left.size && ++tries < 60) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

export interface UseBoardBack {
  session: string;
  kind: Kind;
  room: Room<Item> | null;
  /** The session's room as read. */
  entries: readonly { id: string; value: unknown }[];
  readOnly: boolean;
  me: Person;
  /** Offer the bring-in back as one step (undo.tsx). */
  offerUndo: (room: Room<Item>, removed: Removed<Item>) => unknown;
  /** Taking it back left this many cards as they are, since somebody changed them meanwhile. */
  onKept?: (kept: number) => void;
}

/** The line under the title and its sheet; null while the lab is off, nothing changed on the board, or the session is view only. */
export function useBoardBack(o: UseBoardBack): JSX.Element | null {
  const [on, setOn] = useState(labNow);
  useEffect(() => { try { return mini.on("settings", (s) => setOn(trailLab(s))); } catch { return undefined; } }, []);
  const source = useMemo(() => { const link = linkApi(); return on && link ? workFeedbackSource(link) : null; }, [on]);
  useEffect(() => () => source?.rest(), [source]);

  // What Canvas last said is in the session's frames; an answer for an earlier ask or another session is dropped.
  const [notes, setNotes] = useState<{ session: string; list: readonly WorkBoardNote[] } | null>(null);
  const ask = useRef(0);
  const askNow = useCallback(() => {
    if (!source) return;
    const n = ++ask.current, session = o.session;
    void source.boardNotes(session).then((a) => {
      if (n !== ask.current || a.state !== "known") return;
      setNotes({ session, list: a.notes });
    }, () => undefined).finally(() => { if (n === ask.current) source.rest(); });
  }, [source, o.session]);
  useEffect(() => {
    if (!source) { setNotes(null); return; }
    askNow();
    const focused = () => typeof document === "undefined" || (document.visibilityState === "visible" && (document.hasFocus?.() ?? true));
    const timer = setInterval(() => { if (focused()) askNow(); }, BOARD_BACK_ASK_MS);
    const onFocus = () => askNow();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(timer); window.removeEventListener("focus", onFocus); };
  }, [source, askNow]);

  // What this device remembers of the session: the card words it has seen (hashed) and what was set aside.
  const [memory, setMemory] = useState<{ session: string; seen: Set<string>; aside: Set<string> } | null>(null);
  useEffect(() => {
    if (!on) { setMemory(null); return; }
    let live = true;
    const kv = kvApi();
    const session = o.session;
    const empty = () => ({ session, seen: new Set<string>(), aside: new Set<string>() });
    if (!kv) { setMemory(empty()); return; }
    void kv.get(BOARD_BACK_KEY).then((stored) => {
      const m = readBoardBack(stored).get(session);
      if (live) setMemory(m ? { session, seen: new Set(m.seen), aside: new Set(m.aside) } : empty());
    }, () => { if (live) setMemory(empty()); });
    return () => { live = false; };
  }, [on, o.session]);
  const keep = useCallback((m: { session: string; seen: Set<string>; aside: Set<string> }) => {
    const kv = kvApi();
    if (!kv) return;
    void kv.get(BOARD_BACK_KEY).then((stored) => kv.set(BOARD_BACK_KEY, keepBoardBack(stored, m.session, m.seen, m.aside))).catch(() => undefined);
  }, []);
  const { cards, lanes } = useMemo(() => sessionBoardOf(o.entries, o.kind), [o.entries, o.kind]);
  // Every card seen here is remembered, so one deleted or rewritten later is not offered back from the board.
  useEffect(() => {
    if (!memory || memory.session !== o.session) return;
    const fresh = cards.map((c) => seenKey(c.text)).filter((k) => !memory.seen.has(k));
    if (!fresh.length) return;
    const next = { ...memory, seen: new Set([...memory.seen, ...fresh]) };
    setMemory(next);
    keep(next);
  }, [cards, memory, o.session, keep]);

  const plan = useMemo<BoardBackPlan | null>(() => {
    if (!notes || notes.session !== o.session || !memory || memory.session !== o.session) return null;
    const p = boardBackPlan(notes.list, cards, o.kind, memory, lanes);
    return p.added.length || p.moved.length ? p : null;
  }, [notes, memory, cards, lanes, o.kind, o.session]);

  const [sheet, setSheet] = useState<{ x: number; y: number; w: number; opener: HTMLElement } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const words = plan ? boardBackWords(plan) : "";
  // The line lands again only when what it says changes.
  const [landing, setLanding] = useState(false);
  const said = useRef("");
  useEffect(() => {
    if (!words || words === said.current) { if (!words) said.current = ""; return; }
    said.current = words;
    if (!moving()) return;
    setLanding(true);
    const t = setTimeout(() => setLanding(false), 600);
    return () => clearTimeout(t);
  }, [words]);
  useEffect(() => { if (!plan) setSheet(null); }, [plan]);

  if (!on || !plan || !o.room || o.readOnly) return null;
  const room = o.room;
  const all = [...plan.added.map((a) => a.note), ...plan.moved.map((m) => m.key)];
  const close = () => {
    const opener = sheet?.opener;
    setSheet(null);
    requestAnimationFrame(() => { if (opener?.isConnected && (!document.activeElement || document.activeElement === document.body)) opener.focus({ preventScroll: true }); });
  };
  const open = (e: MouseEvent) => {
    if (sheet) { close(); return; }
    const el = e.currentTarget as HTMLElement;
    const r = el.getBoundingClientRect();
    setPicked(new Set(all));
    setSheet({ x: Math.round(r.left), y: Math.round(r.bottom) + 6, w: sheetWidth(), opener: el });
    askNow();
  };
  const toggle = (key: string, v: boolean) => setPicked((p) => { const n = new Set(p); if (v) n.add(key); else n.delete(key); return n; });
  const bringIn = async () => {
    if (busy || room.readOnly) return;
    const chosen = new Set(all.filter((k) => picked.has(k)));
    const { ops, added, moved } = bringInOps(plan, chosen, (id) => room.get(id)?.value, o.me, Date.now());
    // What was not ticked is set aside here, so it is not offered again.
    if (memory) {
      const next = { ...memory, aside: new Set([...memory.aside, ...all.filter((k) => !chosen.has(k))]) };
      setMemory(next);
      keep(next);
    }
    setSheet(null);
    if (!ops.length) return;
    setBusy(true);
    try {
      await room.batch(ops);
      const n = added.length + moved.length;
      o.offerUndo(room, {
        text: `Brought in ${n} from the board`, items: [],
        restore: async () => {
          const { ops: back, kept } = takeBackOps(room, { added, moved }, o.me.id);
          if (kept > 0) o.onKept?.(kept);
          return back.length > 0 && room.batch(back).then(() => true, () => false);
        },
      });
      landCards(added.map((c) => c.id), moved.map((m) => m.card));
    } catch {
      // Nothing was written: the line stays, so it can be tried again.
    } finally {
      setBusy(false);
    }
  };
  const count = all.filter((k) => picked.has(k)).length;
  const label = "From the board";
  return (
    <div class={`board-back${landing ? " landing" : ""}`}>
      <p class="board-back-line" role="status">
        <span class="board-back-mark" aria-hidden="true"><Icon name={TRAIL_APP_ICON.canvas} size={12} /></span>
        <span class="board-back-words">{label} · {words}</span>
        <Button kind="ghost" size="sm" class="board-back-open" haspopup="dialog" expanded={!!sheet} busy={busy} onClick={open}>Bring them in</Button>
      </p>
      {sheet && (
        <Popover x={sheet.x} y={sheet.y} width={sheet.w} label={label} role="dialog" modal onClose={close}>
          <div class="board-back-sheet">
            <p class="board-back-head" aria-hidden="true">{label}</p>
            {plan.added.length > 0 && (
              <ul class="board-back-notes" aria-label="New on the board">
                {plan.added.map((a, i) => (
                  <li key={a.note} class="board-back-note" style={{ "--i": i } as JSX.CSSProperties}>
                    <Checkbox checked={picked.has(a.note)} onChange={(v) => toggle(a.note, v)} label={<span class="board-back-paper">{a.text}</span>} sub={`New in ${a.laneTitle}`} />
                  </li>
                ))}
              </ul>
            )}
            {plan.moved.length > 0 && (
              <ul class="board-back-moves" aria-label="Moved on the board">
                {plan.moved.map((m) => (
                  <li key={m.key} class="board-back-move">
                    <Checkbox checked={picked.has(m.key)} onChange={(v) => toggle(m.key, v)} label={<span class="board-back-move-words ell">{m.text}</span>} sub={`Moved to ${m.toTitle}`} />
                  </li>
                ))}
              </ul>
            )}
            <div class="board-back-acts">
              <Button kind="ghost" size="sm" onClick={close}>Not now</Button>
              <Button kind="primary" size="sm" disabled={count === 0} onClick={() => { void bringIn(); }}>{count === 0 ? "Bring in" : `Bring in ${count}`}</Button>
            </div>
          </div>
        </Popover>
      )}
    </div>
  );
}

