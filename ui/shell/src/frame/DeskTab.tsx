// Tab for the desk (labs.desktab; state/deskTab.ts, state/deskTabStore.ts), on screen: the next move as a faint ghost standing in
// the pane it would land in, with "Tab to finish, Esc to ignore" and the same two answers as buttons. One press does the move
// once and stops ("Done" shows where the ghost was for a moment before the next one may appear); a held Tab does nothing more,
// because each move needs its own press (a key repeat is ignored, and Tab must come up before it counts again).
//
// Tab and Esc are taken only while a ghost shows, only without modifiers, and never while the command bar or a dialog is open or a
// text field has the keyboard. Keys pressed inside an app's pane stay with the app (the shell never sees them), so then the ghost
// says to use its buttons, which the command bar also lists.
//
// Right after a move, the Done line offers Undo only when every step of it has a reverse the shell knows (state/deskTabUndo.ts);
// ⌘Z (Ctrl+Z elsewhere) does the same while it shows, under the same key rules. Otherwise it says the move can't be undone.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, isApplePlatform, useLeaving } from "@mini/kit";
import { stepWords } from "../state/deskTab";
import { deskTabBusy, deskTabDone, deskTabNext, deskTabProblem, deskTabUndo, deskTabUndone, finishDeskTab, ignoreDeskTab, undoDeskTab } from "../state/deskTabStore";
import { undoWords } from "../state/deskTabUndo";
import { LIFTABLE_REASONS, desktopHeld, lifted, liftsAtRest, occlude, occluded, snapshots, unliftableHeld } from "../state/occlusion";
import { overlapsAny, seamHoldWanted, type Box } from "../state/seamsOcclusion";
import { isRuntimeWindow, paletteOpen } from "../state/store";
import "./deskTab.css";

/** What a key press means for the ghost: finish, ignore, or nothing (leave the key alone). Pure, for tests. */
export function deskTabKey(
  e: Pick<KeyboardEvent, "key" | "repeat" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "isComposing" | "defaultPrevented">,
  armed: boolean,
  blocked: boolean,
): "finish" | "ignore" | null {
  if (blocked || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  if (e.key === "Escape") return e.repeat ? null : "ignore";
  // One press, one move: a held Tab repeats, and a repeat never runs another.
  if (e.key === "Tab") return e.repeat || !armed ? null : "finish";
  return null;
}

/**
 * ⌘Z (Ctrl+Z elsewhere) means Undo for the Done line only when it offers Undo and the keyboard is not in a field, a pane, the
 * command bar or a dialog (`blocked`): there ⌘Z is theirs. Pure, for tests.
 */
export function deskTabUndoKey(
  e: Pick<KeyboardEvent, "key" | "repeat" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "isComposing" | "defaultPrevented">,
  mac: boolean,
  offered: boolean,
  blocked: boolean,
): boolean {
  if (!offered || blocked || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey) return false;
  if (e.key.toLowerCase() !== "z") return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/** Where the keyboard is: in a pane (an app frame has it, so Tab and Esc go to the app), or in the shell. */
const keyboardInPane = (): boolean => typeof document !== "undefined" && document.activeElement?.tagName === "IFRAME";

/** Something open over the desk that owns Tab and Esc while it is up: a dialog, a menu. */
const OPEN_OVER = ".mini-dialog, [aria-modal='true'], [role='dialog']:not([inert]), [role='menu']:not([inert]), .mini-menu:not([inert])";
/**
 * The command bar, a dialog, a menu or a text field has the keyboard: Tab and Esc are theirs. On the ghost's own buttons Tab moves
 * between Finish and Ignore as it does between any two buttons (Enter presses the one it is on); Esc still ignores from there.
 */
export function keysBlocked(key: string): boolean {
  if (paletteOpen.peek()) return true;
  if (typeof document === "undefined") return true;
  if (document.querySelector(OPEN_OVER)) return true;
  const a = document.activeElement as HTMLElement | null;
  if (!a) return false;
  if (a.closest(".desktab")) return key === "Tab";
  if (a.closest("[contenteditable]:not([contenteditable='false'])")) return true;
  return a.tagName === "IFRAME" || a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable;
}

/** The pane's place on screen, or null when it cannot be measured (the ghost then floats at the foot of the window). */
function paneBox(id: string | null): { x: number; y: number; w: number } | null {
  if (!id || typeof document === "undefined") return null;
  const el = document.querySelector<HTMLElement>(`iframe[data-item="${CSS.escape(id)}"]`);
  const r = el?.getBoundingClientRect();
  // A pane the window has no room for keeps its frame parked at its last place, which can be past the window's edge.
  if (!r || r.width < 40 || r.height < 40 || r.left >= window.innerWidth || el?.closest(".fl-host[data-hidden]")) return null;
  return { x: r.left, y: r.bottom, w: r.width };
}

/** The reason the ghost holds occlusion with (in LIFTABLE_REASONS, its box in OVERLAY_BOX_SELECTOR). */
export const DESK_TAB_HOLD = "desk-tab";

/** Hold occlusion while the ghost overlaps a native page and the seam's at-rest rule allows it; true while it does. */
function useDeskTabHold(overPage: boolean): boolean {
  const release = useRef<(() => void) | null>(null);
  const pics = snapshots.value;
  const wanted = seamHoldWanted({
    overPage, ledgerOpen: false, canLift: liftsAtRest() && LIFTABLE_REASONS.has(DESK_TAB_HOLD), holding: release.current !== null,
    unliftableHeld: unliftableHeld.value, idle: !occluded.value && !desktopHeld.value && !pics, liftedNow: lifted.value !== null, picturesUp: !!pics?.pages.length,
  });
  useLayoutEffect(() => {
    if (wanted && !release.current) release.current = occlude("desk-tab"); // DESK_TAB_HOLD, spelled out for frame/popups.audit.test.ts
    else if (!wanted && release.current) { release.current(); release.current = null; }
  }, [wanted]);
  useEffect(() => () => { release.current?.(); release.current = null; }, []);
  return wanted;
}

let lastPane: string | null = null;
const MAC = isApplePlatform();

export function DeskTabMount() {
  if (isRuntimeWindow) return null;
  const next = deskTabNext.value;
  const done = deskTabDone.value;
  const problem = deskTabProblem.value;
  if (next) lastPane = next.pane;
  if (!next && !done && !problem) return null;
  return <DeskTabGhost />;
}

function DeskTabGhost() {
  const next = deskTabNext.value;
  const done = deskTabDone.value;
  const busy = deskTabBusy.value;
  const problem = deskTabProblem.value;
  const [, setTick] = useState(0);
  const [inPane, setInPane] = useState(keyboardInPane());
  const ref = useRef<HTMLElement>(null);
  const leaving = useLeaving(ref);

  // Follow the window's size and where the keyboard is, so the ghost stays in its pane and its hint stays true.
  useEffect(() => {
    const re = () => { setTick((n) => n + 1); requestAnimationFrame(() => setTick((n) => n + 1)); }; // and once the panes have taken their new places
    const focus = () => setTimeout(() => setInPane(keyboardInPane()), 0);
    window.addEventListener("resize", re);
    window.addEventListener("blur", focus);
    window.addEventListener("focus", focus);
    document.addEventListener("focusin", focus);
    return () => {
      window.removeEventListener("resize", re);
      window.removeEventListener("blur", focus);
      window.removeEventListener("focus", focus);
      document.removeEventListener("focusin", focus);
    };
  }, []);

  // Tab and Esc, while a ghost shows (Tab must come up before another Tab counts), and ⌘Z while the Done line offers Undo.
  useEffect(() => {
    let armed = true;
    const down = (e: KeyboardEvent) => {
      const blocked = keysBlocked(e.key);
      if (deskTabUndoKey(e, MAC, !!deskTabDone.peek() && !!deskTabUndo.peek()?.ok && !deskTabBusy.peek(), blocked)) {
        e.preventDefault();
        e.stopPropagation();
        void undoDeskTab();
        return;
      }
      // A Tab still held from the press that finished, or pressed while the move runs, is that same press: it runs nothing more
      // and does not walk the focus away either.
      if (e.key === "Tab" && !blocked && !(e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) && ((e.repeat && !armed) || deskTabBusy.peek())) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (!deskTabNext.peek() || deskTabBusy.peek()) return;
      const act = deskTabKey(e, armed, blocked);
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      if (act === "finish") { armed = false; void finishDeskTab(); }
      else ignoreDeskTab();
    };
    const up = (e: KeyboardEvent) => { if (e.key === "Tab") armed = true; };
    const blur = () => { armed = true; };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
    };
  }, []);

  const box = paneBox(next?.pane ?? lastPane);

  // A native page (a real web view) draws over the shell, so a ghost over one holds occlusion by the same rule as a living
  // seam's count at rest: only where the desktop lifts the shell over live pages (macOS), never while something that needs
  // pictures holds, so the page is never frozen into a picture for as long as a ghost shows. Elsewhere the ghost stays under
  // the page and the command bar's "Finish the repeated move" does the same.
  const [overPage, setOverPage] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    const b = el?.getBoundingClientRect();
    const me: Box[] = b ? [{ x: b.left, y: b.top, w: b.width, h: b.height }] : [];
    const pages: Box[] = [...document.querySelectorAll("iframe[data-native]")].map((f) => {
      const r = f.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    });
    const over = overlapsAny(me, pages);
    if (over !== overPage) setOverPage(over);
  });
  useDeskTabHold(overPage);
  const style = box ? { "--dt-x": `${Math.round(box.x)}px`, "--dt-y": `${Math.round(box.y)}px`, "--dt-w": `${Math.round(box.w)}px` } : undefined;
  const cls = `desktab${box ? "" : " desktab-float"}`;

  if (!next) {
    // The store says these aloud itself (state/deskTabStore.ts), so none is a live region here.
    const undo = deskTabUndo.value;
    const undone = deskTabUndone.value;
    return (
      <div class={cls} style={style} data-done={done ? "" : undefined} data-stopped={done ? undefined : ""} ref={leaving}>
        <p class="desktab-label">Repeat with Tab</p>
        {done ? <p class="desktab-done">{undone ? "Undone" : "Done"}: {done}</p> : <p class="desktab-problem">{problem}</p>}
        {done && !undone && undo?.ok && (
          <div class="desktab-acts">
            <Button size="sm" kind="ghost" disabled={busy} title={`${undoWords(undo)} (${MAC ? "⌘Z" : "Ctrl+Z"})`} onClick={() => { void undoDeskTab(); }}>Undo</Button>
            <span class="desktab-hint">{busy ? "Undoing…" : `${undoWords(undo)}. ${MAC ? "⌘Z" : "Ctrl+Z"} works too.`}</span>
          </div>
        )}
        {done && !undone && undo && !undo.ok && <p class="desktab-note">It can't be undone: {undo.why}.</p>}
      </div>
    );
  }
  const sg = next.suggestion;
  return (
    <section class={cls} style={style} aria-labelledby="desktab-t" aria-describedby="desktab-hint" data-busy={busy ? "" : undefined} ref={leaving}>
      <p class="desktab-label" id="desktab-t">Repeat with Tab{sg.size > 1 ? `, ${sg.size} steps` : ""}</p>
      <ol class="desktab-steps">
        {sg.steps.map((s, i) => (
          <li key={`${s.kind}${i}`} class="desktab-ghost">{stepWords(s, sg.changes, i)}</li>
        ))}
      </ol>
      <p class="desktab-hint" id="desktab-hint">
        {busy ? "Finishing…" : inPane ? "Finish or Ignore: the pane has the keyboard, so Tab and Esc stay with it." : "Tab to finish, Esc to ignore"}
      </p>
      {problem && <p class="desktab-problem">{problem}</p>}
      <div class="desktab-acts">
        <Button size="sm" kind="primary" disabled={busy} onClick={() => { void finishDeskTab(); }}>Finish</Button>
        <Button size="sm" kind="ghost" disabled={busy} onClick={() => { ignoreDeskTab(); }}>Ignore</Button>
      </div>
      <p class="desktab-note">One move, then it stops. It repeats only what you did, and never sends, deletes, posts or approves.</p>
    </section>
  );
}
