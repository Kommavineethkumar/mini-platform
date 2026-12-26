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
let top: number | null = null;

const stageTop = () => document.querySelector(".main > .panes")?.getBoundingClientRect().top ?? null;

function fade(el: HTMLElement | null): void {
  const shell = el?.closest<HTMLElement>(".shell");
  if (!el || !shell || !mayLeave()) return;
  const r = el.getBoundingClientRect();
  // Beside the stage and not in it: the stage moves up under it.
  if (r.height > 0) leaveRow(el, shell, { x: r.left, y: r.top, w: r.width, h: r.height });
}

export function RoomAbove() {
  useEffect(() => {
    let was = { strip: resumeShown.peek(), dock: bandDock.peek() };
    // Runs as the state changes, while the window is still drawn as it was.
    return effect(() => {
      const now = { strip: resumeShown.value, dock: bandDock.value };
      const same = was.strip === now.strip && !!was.dock === !!now.dock && !!was.dock?.folded === !!now.dock?.folded;
      if (!same) {
        top = stageTop();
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
    const before = top, now = stageTop();
    top = null;
    if (before !== null && now !== null) pushPanes(document.querySelector<HTMLElement>(".main > .panes"), before - now);
  }, [n]);
  return null;
}
