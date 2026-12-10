// The Windows window backdrop (Settings › Appearance): the shell keeps the choice (`appearance.backdrop`) and tells the
// desktop, which saves its own copy because the main window must be created transparent for Mica or Acrylic: a change
// shows at the next start. The desktop answers every message with `window.__MINI_SHELL__.backdrop({saved, wanted,
// active, override})` so the settings row can say what the window shows now and why (crates/mini-desktop/src/
// window_state.rs `Backdrop::state_script`). Only the Windows desktop takes part; elsewhere this does nothing.
import { effect, signal } from "@preact/signals";
import { backdropPref, isWindowBackdrop, type WindowBackdrop } from "./appearance";
import { isDesktop, postDesktop } from "./popWindows";

export interface BackdropState {
  /** The choice the desktop has saved for the next start. */
  saved: WindowBackdrop;
  /** What this start asked for (the saved choice, or the override). */
  wanted: WindowBackdrop;
  /** What the window shows: `none` when the system could not draw `wanted`. */
  active: WindowBackdrop;
  /** `MINI_WINDOWS_BACKDROP`, when it overrides the choice for this launch. */
  override: WindowBackdrop | null;
}

/** The desktop's last answer; null until it has answered (or anywhere but the Windows desktop). */
export const backdropState = signal<BackdropState | null>(null);

export function parseBackdropState(raw: unknown): BackdropState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isWindowBackdrop(r.saved) || !isWindowBackdrop(r.wanted) || !isWindowBackdrop(r.active)) return null;
  if (r.override !== null && !isWindowBackdrop(r.override)) return null;
  return { saved: r.saved, wanted: r.wanted, active: r.active, override: r.override };
}

/** Called by the desktop. Exposed as `window.__MINI_SHELL__.backdrop`. */
export function receiveBackdropState(raw: unknown): boolean {
  const s = parseBackdropState(raw);
  if (!s) return false;
  backdropState.value = s;
  return true;
}

/** One plain sentence for the settings row: what the window shows now, against what was chosen. */
export function backdropNote(s: BackdropState | null, chosen: WindowBackdrop): string | null {
  if (!s) return null;
  const name = (b: WindowBackdrop) => (b === "mica" ? "Mica" : b === "acrylic" ? "Acrylic" : "no backdrop");
  if (s.override) return `MINI_WINDOWS_BACKDROP is set: this launch uses ${name(s.override)} whatever is chosen here.`;
  if (s.wanted !== "none" && s.active === "none") return `This PC can't draw ${name(s.wanted)}, so the window is opaque.`;
  if (chosen !== s.wanted) return "Takes effect the next time Mini starts.";
  return null;
}

const isWindowsDesktop = () =>
  isDesktop() && (window as Window & { __MINI__?: { platform?: string } }).__MINI__?.platform === "windows";

let installed = false;

export function installWindowBackdrop(): void {
  const w = typeof window === "undefined" ? undefined : (window as Window & { __MINI_SHELL__?: Record<string, unknown> });
  if (installed || !w) return;
  installed = true;
  const hook = () => { w.__MINI_SHELL__ = Object.assign(w.__MINI_SHELL__ ?? {}, { backdrop: receiveBackdropState }); };
  hook();
  // main.tsx replaces `__MINI_SHELL__` after the imports ran: add ours again once it did.
  queueMicrotask(hook);
  setTimeout(hook, 0);
  if (!isWindowsDesktop()) return;
  // Every value the shell holds (the person's choice, or one synced from another device) is the desktop's next start.
  effect(() => postDesktop({ type: "window", op: "backdrop", value: backdropPref.value }));
}
