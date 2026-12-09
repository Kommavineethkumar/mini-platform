// "Copy as call" on controls outside the palette (Labs: `labs.copycall`, design hub frontier.html#copy-as-call, LABS-BUILT.md
// "Copy as call"). While ⌥ (Alt) is held, a control that runs a real action of the catalog tells its `mini call` line instead of
// doing: the top-bar action strip shows a small chip under the button the pointer or focus is on, with Copy, and the "More
// actions" menu writes the line under each item. ⌥C copies the focused control's line, and ⌥ with a click copies it instead of
// running the action. A control with no real action (More, Customize, a sidebar row's own menu verbs, which go to the app's
// frame as `sidebar.action` and have no command line) shows nothing: a line is never made up.
//
// A leaf: it imports the kit, state/ modules and palette/call.ts only, so MoreActions.tsx (which theme frames reach) may use it.
import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Button, Portal, useOverlayHold, useOverlayReady } from "@mini/kit";
import type { Manifest, TopbarAction } from "@mini/types";
import { labCopyCall } from "../state/labSignals";
import { schemaToFields } from "../state/schema";
import { toast } from "../state/store";
import { controlCallLine } from "./palette/call";
import "./callView.css";

/** True while ⌥ is held and someone is listening (a call-view control is on screen with the lab on). */
export const callHeld = signal(false);

let users = 0;
let unlisten: (() => void) | null = null;

function listen(): () => void {
  const sync = (e: KeyboardEvent) => {
    const held = e.key === "Alt" ? e.type === "keydown" : e.altKey;
    if (held !== callHeld.peek()) callHeld.value = held;
  };
  const drop = () => { callHeld.value = false; };
  window.addEventListener("keydown", sync, true);
  window.addEventListener("keyup", sync, true);
  window.addEventListener("blur", drop);
  return () => { window.removeEventListener("keydown", sync, true); window.removeEventListener("keyup", sync, true); window.removeEventListener("blur", drop); drop(); };
}

/** Whether call view is showing (lab on and ⌥ held). One shared set of key listeners, only while the lab is on and a user is mounted. */
export function useCallHeld(): boolean {
  const on = labCopyCall.value;
  useEffect(() => {
    if (!on) return;
    if (users++ === 0) unlisten = listen();
    return () => { if (--users === 0) { unlisten?.(); unlisten = null; } };
  }, [on]);
  return on && callHeld.value;
}

/** ⌥C as the palette reads it (the key's code, since ⌥C types "ç" on a Mac). */
export const isCopyCallKey = (e: KeyboardEvent): boolean => e.altKey && !e.metaKey && !e.ctrlKey && e.code === "KeyC";

/**
 * The `mini call` line a top-bar action runs, or null when its action is not one the app declares (then the press runs
 * nothing either). The input is what the button sends (`input` in the manifest), with placeholders for any required field
 * it leaves to the app's view.
 */
export function topbarCallLine(manifest: Pick<Manifest, "actions"> | undefined, a: TopbarAction): string | null {
  const def = manifest?.actions?.find((x) => x.id === a.action);
  if (!def) return null;
  return controlCallLine(def.id, schemaToFields(def.input), a.input);
}

/** Copy a line, saying so (the palette's words). */
export function copyCallLine(line: string): void {
  void navigator.clipboard.writeText(line).then(
    () => toast("Copied the call line.", { icon: "copy" }),
    () => toast("Mini could not copy that. Select the line and copy it.", { icon: "warn" }),
  );
}

/** Width the chip may take; it opens under its control with its right edge on the control's. */
const CHIP_MAX = 420;

/**
 * The chip under a control: "Run it from a terminal", the line, and Copy. A press on the chip keeps focus where it was, so the
 * control stays the focused one. Drawn in the overlay root, holding occlusion like a menu so a native page never covers it.
 */
export function CallChip({ line, anchor, id, title }: { line: string; anchor: DOMRect; id: string; title: string }) {
  useOverlayHold("menu");
  const ready = useOverlayReady();
  const right = Math.max(8, window.innerWidth - anchor.right);
  return (
    <Portal>
      <div class="mini-menu call-chip" role="group" aria-label={`Command line for ${title}`} data-ready={ready ? "1" : "0"} data-testid="call-chip"
        style={{ left: "auto", right, top: anchor.bottom + 6, maxWidth: Math.min(CHIP_MAX, window.innerWidth - 16) }}
        onMouseDown={(e) => e.preventDefault()}>
        <div class="lbl">Run it from a terminal</div>
        <div class="call-chip-row">
          <code id={id} class="call-chip-line">{line}</code>
          <Button size="sm" icon="copy" tabIndex={-1} label={`Copy the call line for ${title}`} onClick={() => copyCallLine(line)}>Copy</Button>
        </div>
      </div>
    </Portal>
  );
}
