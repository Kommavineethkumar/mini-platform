// The "Restored 3 panes: Browser, Editor, Agent · 12 tabs" strip under the top bar, and the one-time hand-off after a restore
// (announce once, focus the active pane: finding F-9). The strip never takes focus and never hides on a timer (WCAG 2.2.1):
// it goes when the person dismisses it, first acts in a pane, or leaves the restored context.
import { computed, signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { IconButton } from "@mini/kit";
import { announce } from "../state/announce";
import { launchRestoreRetired, restoreEvent } from "../state/restoreFocus";
import { countsAsInteraction, restoredTabCount, resumeSummary, resumeVisible } from "../state/resumeModel";
import { entries as sidebarRows } from "../state/sidebar";
import { resumeInfo, resumeStripEnabled } from "../state/store";
import { focusFrontView, focusOrigin } from "./focusReturn";
import { openWhatsNew, whatsNew } from "../state/whatsNew";

export const resumeDismissed = signal(false);
export const resumeShown = computed(() => !launchRestoreRetired.value && resumeVisible({ enabled: resumeStripEnabled.value, dismissed: resumeDismissed.value, info: resumeInfo.value }));

let handledSeq = 0;
/** Focus the shell puts on the active pane itself lands before this; blurs inside it are not the person acting. */
let settleUntil = 0;
const SETTLE_MS = 3000;
/** How long after a release (or a press inside an app frame) the strip waits before it closes when no click arrives. */
export const RELEASE_MS = 400;

export function dismissResume(): void { resumeDismissed.value = true; }

export function ResumeStrip() {
  const ev = restoreEvent.value;
  // Announce once and focus the active pane, whether or not the strip is shown. A short delay lets the live region settle.
  useEffect(() => {
    if (!ev || ev.seq === handledSeq) return;
    handledSeq = ev.seq;
    settleUntil = Date.now() + SETTLE_MS;
    let movingFocus = !focusOrigin();
    const interactions = ["pointerdown", "keydown", "focusin"] as const;
    const leaveFocus = () => {
      movingFocus = false;
      for (const type of interactions) document.removeEventListener(type, leaveFocus, true);
    };
    if (movingFocus) for (const type of interactions) document.addEventListener(type, leaveFocus, true);
    const t = setTimeout(() => {
      if (restoreEvent.peek()?.seq !== ev.seq) return;
      announce(ev.announcement);
      focusFrontView(2500, () => movingFocus && restoreEvent.peek()?.seq === ev.seq && !focusOrigin());
    }, 250);
    return () => { clearTimeout(t); leaveFocus(); };
  }, [ev?.seq]);

  const shown = resumeShown.value;
  // First interaction with a pane: a click on its chrome, or focus moving into an app frame after the settle window.
  // Closing the strip moves every pane up by the strip's height, so it never closes while a button is held: the press would be
  // released over a different control and the click lost. A press in the shell's own page closes it once the click has been
  // delivered (or, with no click, shortly after the release); a press inside an app frame cannot be seen ending from here, so
  // it waits out an ordinary click.
  useEffect(() => {
    if (!shown) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pressed = false;
    const later = (ms: number) => { clearTimeout(timer); timer = setTimeout(dismissResume, ms); };
    const onDown = (e: Event) => { if ((e.target as Element | null)?.closest?.(".pane")) pressed = true; };
    const onUp = () => { if (pressed) later(RELEASE_MS); };
    const onDone = () => { if (pressed) { pressed = false; later(0); } };
    const onBlur = () => setTimeout(() => {
      if (document.activeElement instanceof HTMLIFrameElement && countsAsInteraction(Date.now(), settleUntil)) later(RELEASE_MS);
    }, 0);
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("click", onDone, true);
    document.addEventListener("pointercancel", onDone, true);
    window.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("click", onDone, true);
      document.removeEventListener("pointercancel", onDone, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [shown]);

  // A hidden strip need not subscribe to every sidebar tab update.
  if (!shown) return null;
  const sum = resumeSummary(resumeInfo.value, restoredTabCount(sidebarRows.value, resumeInfo.value?.appIds));
  if (!sum) return null;
  return (
    <div class="resume-strip" role="group" aria-label="Session restored"
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); dismissResume(); focusFrontView(500); } }}>
      <span class="resume-text" data-cut-tip="">{sum.text}</span>
      {/* UPD-06: after Mini came back on a new version, what changed is one press away. */}
      {whatsNew.value && <button type="button" class="resume-off resume-new" onClick={openWhatsNew}>What’s new in {whatsNew.value.to}</button>}
      <button type="button" class="resume-off" aria-label="Turn off the restored session strip" onClick={() => { resumeStripEnabled.value = false; }}>Don’t show this</button>
      <IconButton icon="x" label="Dismiss restored session summary" onClick={() => { dismissResume(); focusFrontView(500); }} />
    </div>
  );
}
