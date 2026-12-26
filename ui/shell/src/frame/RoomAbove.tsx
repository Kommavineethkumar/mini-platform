// What stands above the panes comes and goes with a press: the line of a restored session (ResumeStrip.tsx) and a view docked
// under the top bar (BandDock.tsx), which also folds to its bar. The panes have their new height at once, and are seen to give the
// room or to take it back (paneSettle.ts `pushPanes`), while what went fades where it stood (motion.md § 5).
import { effect, signal } from "@preact/signals";
import { useEffect, useLayoutEffect } from "preact/hooks";
import { leaveRow } from "@mini/kit";
import { bandDock, bandDockItem } from "../state/bandDock";
import { leaveFrame, mayLeave } from "./paneLeave";
import { pushPanes } from "./paneSettle";
import { resumeShown } from "./ResumeStrip";

/** Counts the changes this window saw, so the panes move once each is drawn. */
const changed = signal(0);
let top: { stage: number; main: number } | null = null;

function tops(): typeof top {
  const stage = document.querySelector(".main > .panes"), main = stage?.parentElement;
  return stage && main ? { stage: stage.getBoundingClientRect().top, main: main.getBoundingClientRect().top } : null;
}

function fade(el: HTMLElement | null): void {
  const under = document.querySelector<HTMLElement>(".main > .room-above");
  if (!el || !under || !mayLeave()) return;
  const r = el.getBoundingClientRect();
  const copy = r.height > 0 && leaveRow(el, under, { x: r.left, y: r.top, w: r.width, h: r.height });
  if (copy) copy.style.zIndex = "auto";
}

export function RoomAbove() {
  useEffect(() => {
    let was = { strip: resumeShown.peek(), dock: bandDock.peek() };
    // Runs as the state changes, while the window is still drawn as it was.
    return effect(() => {
      const now = { strip: resumeShown.value, dock: bandDock.value };
      const same = was.strip === now.strip && !!was.dock === !!now.dock && !!was.dock?.folded === !!now.dock?.folded;
      if (!same) {
        top = tops();
        if (was.strip && !now.strip) fade(document.querySelector<HTMLElement>(".main > .resume-strip"));
        if (was.dock && !now.dock) fade(document.querySelector<HTMLElement>(".main > .band-dock"));
        if (was.dock && !was.dock.folded && (!now.dock || now.dock.folded)) leaveFrame(bandDockItem(was.dock).id);
        changed.value = changed.peek() + 1;
      }
      was = now;
    });
  }, []);
  const n = changed.value;
  useLayoutEffect(() => {
    const before = top, now = tops();
    top = null;
    if (!before || !now) return;
    // What the copies are placed against has moved as well; they stay where the eye left them.
    for (const c of document.querySelectorAll<HTMLElement>(".main > .room-above > *")) c.style.top = `${(parseFloat(c.style.top) || 0) + before.main - now.main}px`;
    pushPanes(document.querySelector<HTMLElement>(".main > .panes"), before.stage - now.stage);
  }, [n]);
  // Holds the copies that fade. It stands before the panes, so they move up over the fading words and the two are never read through each other.
  return <div class="room-above" style={{ display: "contents" }} aria-hidden="true" />;
}
