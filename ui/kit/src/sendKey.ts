// Ctrl+Enter (Command+Return on a Mac) in a text box of a dialog or a side sheet presses its main button. Enter starts a new line
// there, so without this the hand has to leave the keys to send three words. Boxes of one line answer Enter themselves (`onEnter`).
// A few dialogs had it, each written for itself; one that answers the key first keeps its own answer.
import { ariaKeyShortcuts, formatShortcut, modPressed } from "./platform";

const KEYS = "Mod+Enter";

/** The main button at the foot of `layer`, when it can be pressed. One that deletes is not one a key should reach by habit. */
function mainButton(layer: Element): HTMLButtonElement | null {
  const b = layer.querySelector<HTMLButtonElement>(":scope > .df .btn.primary");
  return b && !b.disabled && b.getAttribute("aria-disabled") !== "true" ? b : null;
}

/** The keydown handler of a dialog or sheet. */
export function sendsWithMod(e: KeyboardEvent): void {
  if (e.key !== "Enter" || !modPressed(e) || e.shiftKey || e.altKey || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  const main = (e.target as Element).tagName === "TEXTAREA" ? mainButton(e.currentTarget as Element) : null;
  if (!main) return;
  e.preventDefault();
  if (!e.repeat) main.click();
}

/** Its focus handler: once the keyboard is in a text box, the button says which keys press it. */
export function sayMainKey(e: FocusEvent): void {
  if ((e.target as Element).tagName !== "TEXTAREA") return;
  const main = (e.currentTarget as Element).querySelector<HTMLButtonElement>(":scope > .df .btn.primary");
  if (!main) return;
  if (!main.title) main.title = formatShortcut(KEYS);
  const said = ariaKeyShortcuts(formatShortcut(KEYS));
  if (said && !main.hasAttribute("aria-keyshortcuts")) main.setAttribute("aria-keyshortcuts", said);
}
