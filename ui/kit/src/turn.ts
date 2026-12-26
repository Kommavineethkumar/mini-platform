// "Try again", "Check again", Reload: the round arrow on the button goes round once, the way it points, when the button is pressed.
// Often nothing else is seen to happen (the same error comes back, the list was up to date), and then the turn says that it was asked.
import { play } from "./flight";
import { motionLevel } from "./motion";
import { toMs } from "./ms";

/** The icon that is an arrow going round. */
export const ROUND = "refresh";

/** Once round for the icon in the control that was pressed. It turns on the glyph, not on the button, so nothing around it moves. */
export function goRound(control: EventTarget | null): void {
  const icon = control instanceof Element ? control.querySelector("svg") : null;
  if (!icon || typeof icon.animate !== "function" || motionLevel() !== "full" || document.visibilityState === "hidden") return;
  const cs = getComputedStyle(icon);
  play(icon as unknown as HTMLElement, [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], { duration: toMs(cs.getPropertyValue("--dur-settle"), 320) * 1.5, easing: cs.getPropertyValue("--ease-settle").trim() || "cubic-bezier(.22,1,.36,1)" });
}

/** `onClick` of a control with that icon; every other control keeps its own. */
export function withRound(icon: string | undefined, onClick: ((e: MouseEvent) => void) | undefined): ((e: MouseEvent) => void) | undefined {
  return icon !== ROUND || !onClick ? onClick : (e) => { goRound(e.currentTarget); onClick(e); };
}
