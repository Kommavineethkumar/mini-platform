// Glance-safe (Labs, `labs.glance`): the live audience for the main window, from what you picked (state here), the Presenting switch
// and the lock (state/audience.ts), and how long the window has had no input. The model is state/glanceSafe.ts. While the audience is
// anything but "just you", the shell's shared privacy step treats the window as presenting (`shieldFromGlance` in state/audience.ts),
// so private sidebar rows, widgets, the menu bar popover and the notch island step down with the in-window surfaces. Everything
// stays on this device: the two preferences are in localStorage, nothing is sent anywhere.

import { computed, effect, signal } from "@preact/signals";
import { watchFrameBusy } from "../frame/frameBusy";
import { labGlance } from "./labSignals";
import { lockedNow, presenting, setPresenting, shieldFromGlance } from "./audience";
import { GLANCE_PREFS_DEFAULT, GLANCE_PREFS_KEY, decideAudience, parseGlancePrefs, shields, tapTarget, type Audience, type GlancePrefs, type GlanceState } from "./glanceSafe";

/** What you picked here. Sharing is not stored here: it is the Presenting switch. Not kept across restarts. */
export const glanceManual = signal<"you" | "beside" | "away">("you");
/** The desktop's word that the screen is being captured (`__MINI_SHELL__.screenShared(bool)`). No desktop sends it yet. */
export const screenShared = signal(false);
/** No input in the window for the chosen time. Set by the tick, cleared by the next input. */
export const idleAway = signal(false);

function readPrefs(): GlancePrefs {
  try { return parseGlancePrefs(JSON.parse(globalThis.localStorage?.getItem(GLANCE_PREFS_KEY) ?? "null")); }
  catch { return { ...GLANCE_PREFS_DEFAULT }; }
}
export const glancePrefs = signal<GlancePrefs>(readPrefs());

function savePrefs(p: GlancePrefs): void {
  glancePrefs.value = p;
  try { globalThis.localStorage?.setItem(GLANCE_PREFS_KEY, JSON.stringify(p)); } catch { /* private mode or full: the choice lasts this session */ }
}

const CALM: GlanceState = { audience: "you", reasons: [] };

/** The audience and why, or "just you" with the lab off. */
export const glanceState = computed<GlanceState>(() => {
  if (!labGlance.value) return CALM;
  const awayAfterMs = glancePrefs.value.awayAfterMin * 60_000;
  return decideAudience({
    manual: glanceManual.value, presenting: presenting.value, screenShared: screenShared.value, locked: lockedNow.value,
    idleMs: idleAway.value ? awayAfterMs : 0, awayAfterMs,
  });
});

/** The audience alone: a string, so readers redraw only when it changes. */
export const glanceAudience = computed<Audience>(() => glanceState.value.audience);

/** Presenting was turned on by picking Sharing here (not by the person in Settings or the band), so only then does Glance turn it off again. */
let startedPresenting = false;

/** Pick an audience. Sharing turns Presenting on. Back to just you turns it off. Beside and Away end it only when picking Sharing here
 *  turned it on: a Presenting you switched on yourself stays on (the window is still sharing, which is quieter than beside). */
export function setGlanceAudience(a: Audience): void {
  if (a === "sharing") { glanceManual.value = "you"; if (!presenting.peek()) { setPresenting(true); startedPresenting = true; } }
  else {
    glanceManual.value = a;
    if (presenting.peek() && (a === "you" || startedPresenting)) setPresenting(false);
    startedPresenting = false;
  }
  if (a !== "you" && glancePrefs.peek().lastRaised !== a) savePrefs({ ...glancePrefs.peek(), lastRaised: a });
  // Coming back: the idle mark goes with it, so "just you" means just you until the next quiet spell.
  if (a === "you") { idleAway.value = false; lastInput = Date.now(); }
}

/** The band chip's one tap: back to just you, or to the last quieter audience you picked. */
export function tapGlance(): void {
  setGlanceAudience(tapTarget(glanceAudience.peek(), glancePrefs.peek().lastRaised));
}

export function setAwayAfter(min: number): void {
  savePrefs(parseGlancePrefs({ ...glancePrefs.peek(), awayAfterMin: min }));
  idleAway.value = false;
  lastInput = Date.now();
}

/** `window.__MINI_SHELL__.screenShared(on)`. Only a real boolean counts. */
export function receiveScreenShared(raw: unknown): boolean {
  if (typeof raw !== "boolean") return false;
  screenShared.value = raw;
  return true;
}

// ---------------------------------------------------------------- input and the idle tick

/** Pointer, keys, wheel, touch and the window gaining or losing focus (a click into an app frame blurs it) count, and so does typing or
 *  scrolling inside an app frame, which the frame says itself (`shell.busy`, from trusted input only). No other message from an app frame
 *  does: a chatty app would keep Mini from ever reading as away, and failing toward "away" only hides more. */
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus", "blur"] as const;
export const GLANCE_TICK_MS = 5_000;
let lastInput = Date.now();

/** Input arrived: note the time and leave away at once if the tick had set it. */
export function noteGlanceInput(now = Date.now()): void {
  lastInput = now;
  if (idleAway.peek()) idleAway.value = false;
}

/** The tick: away once there has been no input for the chosen time (never with the setting at Never). */
export function glanceTick(now = Date.now()): void {
  const after = glancePrefs.peek().awayAfterMin * 60_000;
  const away = after > 0 && now - lastInput >= after;
  if (idleAway.peek() !== away) idleAway.value = away;
}

let wired = false;
let stop: (() => void) | null = null;
/** Once in the main window: follow input, tick, hand the shield to the shared privacy step, and mark the root for the CSS. */
export function wireGlance(target: Pick<Window, "addEventListener" | "removeEventListener"> = window): () => void {
  if (wired && stop) return stop;
  wired = true;
  // The lab may have been off for a long while, when nothing followed input: count from now, not from the last press before that.
  lastInput = Date.now();
  idleAway.value = false;
  const onInput = () => noteGlanceInput();
  for (const e of ACTIVITY) target.addEventListener(e, onInput, { passive: true } as AddEventListenerOptions);
  const quietFrames = watchFrameBusy(onInput);
  const timer = setInterval(() => { if (labGlance.peek()) glanceTick(); }, GLANCE_TICK_MS);
  // Presenting turned off by anyone (the band, Settings) is no longer Glance's to turn off.
  const offOwn = effect(() => { if (!presenting.value) startedPresenting = false; });
  const offShield = effect(() => { shieldFromGlance.value = shields(glanceAudience.value); });
  const offRoot = effect(() => {
    const a = glanceAudience.value, root = globalThis.document?.documentElement;
    if (!root) return;
    if (a === "you") delete root.dataset.glance; else root.dataset.glance = a;
  });
  stop = () => {
    for (const e of ACTIVITY) target.removeEventListener(e, onInput);
    clearInterval(timer);
    quietFrames();
    offShield(); offRoot(); offOwn();
    // Let go of everything Glance set, so nothing stays redacted or half-set: the audience is just you, the root mark goes, a choice
    // is dropped, and Presenting goes off only if picking Sharing turned it on (the person's own Presenting stays).
    globalThis.document?.documentElement.removeAttribute("data-glance");
    shieldFromGlance.value = false;
    glanceManual.value = "you"; idleAway.value = false;
    if (startedPresenting && presenting.peek()) setPresenting(false);
    startedPresenting = false;
    wired = false; stop = null;
  };
  return stop;
}

/** Follow the lab: listen, tick and shield only while it is on. Turning it off lets go of all of it (see `wireGlance`). Returns its stop. */
export function followGlanceLab(target?: Pick<Window, "addEventListener" | "removeEventListener">): () => void {
  return effect(() => (labGlance.value ? wireGlance(target) : undefined));
}

/** Test hook. */
export function resetGlanceForTest(): void {
  stop?.();
  startedPresenting = false;
  glanceManual.value = "you"; screenShared.value = false; idleAway.value = false;
  glancePrefs.value = { ...GLANCE_PREFS_DEFAULT };
  lastInput = Date.now();
}
