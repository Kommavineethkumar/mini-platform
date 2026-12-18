// Unfold (lab `labs.unfold`): Mini's opening. index.html plays it before the first frame, from a copy of the switch kept in
// localStorage (`mini.unfold`), because the switch itself is a core setting and the host has not answered by then. This
// keeps the copy in step with the switch, and plays the opening at once when the person turns the switch on, so Labs
// shows what it does without a restart. The motion is frame/unfold.css; docs/design/unfold.md says why it moves as it does.
//
// On macOS the desktop plays the opening itself, from Mini's Dock tile (crates/mini-desktop unfold_dock.rs), before this page
// exists; so this also tells the desktop the switch, the motion setting and the theme's warm colour for the next start. When
// the switch is turned on there, the desktop plays it at once the same way (the window steps aside, the flower flies from the
// Dock over the desktop and the window comes back under it), and asks this page for its own only where it cannot.
import { effect, signal } from "@preact/signals";
import { getMotion, onMotion, type MotionPref } from "@mini/kit";
import { labUnfold, labsKnown } from "./labSignals";
import { isDesktop, postDesktop } from "./popWindows";
import { themePackPref } from "./themePack";

/** The localStorage key index.html reads before the first frame: "1" while the switch is on. */
export const UNFOLD_KEY = "mini.unfold";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

/** Write the switch where index.html can read it before the host answers. */
export function mirrorUnfold(on: boolean, store: Storage | undefined): void {
  if (!store) return;
  try {
    if (on) store.setItem(UNFOLD_KEY, "1");
    else store.removeItem(UNFOLD_KEY);
  } catch { /* private mode or full storage: the opening just does not play */ }
}

/** index.html's player (`window.__MINI_UNFOLD__`), when the page has one. */
function player(): (() => boolean) | undefined {
  const p = (globalThis as { __MINI_UNFOLD__?: unknown }).__MINI_UNFOLD__;
  return typeof p === "function" ? (p as () => boolean) : undefined;
}

/** Play the opening now (a preview). False when it cannot: no player, motion off, or one is already playing. */
export function playUnfold(): boolean {
  try { return player()?.() === true; } catch { return false; }
}

function localStore(): Storage | undefined {
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}

/** What the desktop keeps for the next start's opening from the Dock; `play` asks it to play the opening now. */
export type DockNote = { type: "window"; op: "unfold"; on: boolean; motion: MotionPref; warm?: string; play?: true };

/** Whether the desktop plays the opening itself, from the Dock (a Mini window on macOS). */
export function dockPlays(): boolean {
  try { return isDesktop() && document.documentElement.classList.contains("mini-macos"); } catch { return false; }
}

/** `#rrggbb` (lower case) from a colour the theme wrote as `#rgb` or `#rrggbb`; undefined for anything else. */
export function warmHex(css: string | undefined): string | undefined {
  const v = (css ?? "").trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  return undefined;
}

export function dockNote(on: boolean, motion: MotionPref, warm: string | undefined): DockNote {
  const w = warmHex(warm);
  return w ? { type: "window", op: "unfold", on, motion, warm: w } : { type: "window", op: "unfold", on, motion };
}

/** The theme's warm colour for the opening (`x-unfold`), as the page has it now. */
function themeWarm(): string | undefined {
  try { return getComputedStyle(document.documentElement).getPropertyValue("--x-unfold"); } catch { return undefined; }
}

const motion = signal<MotionPref>(getMotion());
onMotion((p) => { motion.value = p; });

let started = false;
/**
 * Follow the switch in the main window: copy it for the next launch, and play the opening when it is turned on here. The
 * first read of the switches only copies it (the launch already played, or not, from the copy). Idempotent.
 */
export function startUnfold(
  store: Storage | undefined = localStore(),
  play: () => boolean = playUnfold,
  send: (note: DockNote) => void = postDesktop,
  warm: () => string | undefined = themeWarm,
  dock: () => boolean = dockPlays,
): () => void {
  if (started) return () => {};
  started = true;
  let last: boolean | undefined;
  let sent = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = effect(() => {
    if (!labsKnown.value) return;
    const on = labUnfold.value;
    const m = motion.value;
    void themePackPref.value; // a new theme may bring a new warm colour
    mirrorUnfold(on, store);
    // Turned on here: play it now, from the Dock where the desktop can (it falls back to this page's own), else here.
    const fromDock = last === false && on && dock();
    if (last === false && on && !fromDock) play();
    last = on;
    // After the theme has been applied to the page, so its colour can be read.
    clearTimeout(timer);
    timer = setTimeout(() => {
      const note = dockNote(on, m, warm());
      const key = JSON.stringify(note);
      if (fromDock) { sent = key; send({ ...note, play: true }); }
      else if (key !== sent) { sent = key; send(note); }
    }, 0);
  });
  return () => { stop(); clearTimeout(timer); started = false; };
}
