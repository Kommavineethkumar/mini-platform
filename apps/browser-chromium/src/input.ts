// DOM input → CDP `Input.dispatch*` parameters. Pure functions (unit tested).

export interface ModsLike { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }

/** CDP modifier bit field: Alt=1, Ctrl=2, Meta/Command=4, Shift=8. */
export function modifiers(e: ModsLike): number {
  return (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
}

const BUTTONS = ["left", "middle", "right", "back", "forward"] as const;
export type CdpButton = (typeof BUTTONS)[number] | "none";

export function buttonName(button: number): CdpButton {
  return BUTTONS[button] ?? "none";
}

export interface MouseLike extends ModsLike { button: number; buttons: number; detail: number }

export interface Point { x: number; y: number }

/** Mouse event at a point already converted to page CSS pixels. */
export function mouseParams(type: "mousePressed" | "mouseReleased" | "mouseMoved", e: MouseLike, p: Point): Record<string, unknown> {
  return {
    type,
    x: Math.round(p.x),
    y: Math.round(p.y),
    modifiers: modifiers(e),
    button: type === "mouseMoved" ? buttonName(firstPressed(e.buttons)) : buttonName(e.button),
    buttons: e.buttons,
    clickCount: type === "mouseMoved" ? 0 : Math.max(1, e.detail || 1),
  };
}

function firstPressed(buttons: number): number {
  // DOM `buttons` bits: 1 left, 2 right, 4 middle.
  if (buttons & 1) return 0;
  if (buttons & 4) return 1;
  if (buttons & 2) return 2;
  return -1;
}

export interface WheelLike extends ModsLike { deltaX: number; deltaY: number; deltaMode: number }

export function wheelParams(e: WheelLike, p: Point): Record<string, unknown> {
  const scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1; // lines / pages → px
  return { type: "mouseWheel", x: Math.round(p.x), y: Math.round(p.y), deltaX: e.deltaX * scale, deltaY: e.deltaY * scale, modifiers: modifiers(e) };
}

/** Canvas client coordinates → page CSS pixels (the page viewport is sized to the canvas box). */
export function toPage(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }, viewport: { width: number; height: number }): Point {
  const sx = rect.width ? viewport.width / rect.width : 1;
  const sy = rect.height ? viewport.height / rect.height : 1;
  return { x: (clientX - rect.left) * sx, y: (clientY - rect.top) * sy };
}

export interface KeyLike extends ModsLike { key: string; code: string; keyCode: number; repeat?: boolean }

/** Windows virtual key codes for keys whose `keyCode` browsers report as 0 or inconsistently. */
const VK: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, Pause: 19, CapsLock: 20, Escape: 27, " ": 32,
  PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  Insert: 45, Delete: 46, Meta: 91,
};

/**
 * keydown/keyup → `Input.dispatchKeyEvent` params. A printable key without Ctrl/Meta is sent as
 * `keyDown` with `text` (so it types); everything else as `rawKeyDown` (shortcuts, arrows, Enter
 * gets `text: "\r"` so forms submit).
 */
export function keyParams(kind: "down" | "up", e: KeyLike): Record<string, unknown> {
  const vk = e.keyCode || VK[e.key] || (e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) : 0);
  const base = { modifiers: modifiers(e), key: e.key, code: e.code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, autoRepeat: !!e.repeat };
  if (kind === "up") return { type: "keyUp", ...base };
  const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey;
  if (printable) return { type: "keyDown", ...base, text: e.key, unmodifiedText: e.key };
  if (e.key === "Enter") return { type: "keyDown", ...base, text: "\r", unmodifiedText: "\r" };
  return { type: "rawKeyDown", ...base };
}

/** Normalise what a person typed in the address bar into a URL. */
export function toUrl(input: string): string {
  const s = input.trim();
  if (!s) return "about:blank";
  if (/^(https?:|about:|data:|file:|chrome:)/i.test(s)) return s;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(s)) return `http://${s}`;
  if (/^[^\s]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(s)) return `https://${s}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(s)}`;
}

// ---------------------------------------------------------------- host.webview `input` events (CONTRACT § 3.6)
// What an app sends with `host.webview/input {id, events}` for an off-screen engine page. The host
// maps them to CDP; apps never talk to the engine. Same conversions as above, in the host's shape.

export type InputEvent =
  | { type: "mouse"; action: "down" | "up" | "move"; x: number; y: number; button: string; buttons: number; clickCount: number; modifiers: number }
  | { type: "wheel"; x: number; y: number; deltaX: number; deltaY: number; modifiers: number }
  | { type: "key"; action: "down" | "up"; key: string; code: string; keyCode: number; modifiers: number; repeat: boolean }
  | { type: "text"; text: string }
  | { type: "ime"; text: string; selectionStart?: number; selectionEnd?: number; commit?: boolean };

export function mouseInput(action: "down" | "up" | "move", e: MouseLike, p: Point): InputEvent {
  const m = mouseParams(action === "down" ? "mousePressed" : action === "up" ? "mouseReleased" : "mouseMoved", e, p);
  return { type: "mouse", action, x: m.x as number, y: m.y as number, button: m.button as string, buttons: e.buttons, clickCount: m.clickCount as number, modifiers: m.modifiers as number };
}

export function wheelInput(e: WheelLike, p: Point): InputEvent {
  const w = wheelParams(e, p);
  return { type: "wheel", x: w.x as number, y: w.y as number, deltaX: w.deltaX as number, deltaY: w.deltaY as number, modifiers: w.modifiers as number };
}

export function keyInput(kind: "down" | "up", e: KeyLike): InputEvent {
  const vk = e.keyCode || (keyParams(kind, e).windowsVirtualKeyCode as number);
  return { type: "key", action: kind, key: e.key, code: e.code, keyCode: vk, modifiers: modifiers(e), repeat: !!e.repeat };
}
