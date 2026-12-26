// From a line somewhere on the Dashboard to the thing itself on its card: the card shows it if it is folded away or further down,
// then the page scrolls there, the keyboard goes to it and it is marked for a moment.
import { useEffect } from "preact/hooks";
import { signal } from "@preact/signals";
import { SHOWN_MS } from "./gridctl";

/** A card (`where`, by what its rows are called in `AT`) and one row of it. */
interface Wanted { where: keyof typeof AT; id: string }
/** The attribute a row carries its id in, and what takes the keyboard there; the row itself when nothing is named. */
const AT = {
  notices: ["data-top"], questions: ["data-top"], goals: ["data-goal", ".gl-open"], dates: ["data-date"], duties: ["data-duty"], links: ["data-link"],
} as const satisfies Record<string, readonly [string, string?]>;
const wanted = signal<Wanted | null>(null);
/** How long a card may take to show it. */
const FRAMES = 30;

/** In a card: `show` puts the row on the page when it is asked for. */
export function useWanted(where: Wanted["where"], show: (id: string) => void): void {
  const w = wanted.value;
  useEffect(() => { if (w?.where === where) show(w.id); }, [w]);
}

/** False when it is not there after all. */
export async function goTo(where: Wanted["where"], id: string): Promise<boolean> {
  const [attr, inner]: readonly [string, string?] = AT[where], ask: Wanted = { where, id };
  wanted.value = ask;
  for (let i = 0; i < FRAMES && wanted.peek() === ask; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    const row = [...document.querySelectorAll<HTMLElement>(`.dash [${attr}]`)].find((e) => e.getAttribute(attr) === id);
    if (!row) continue;
    wanted.value = null;
    row.scrollIntoView?.({ block: "center" });
    (inner ? row.querySelector<HTMLElement>(inner) ?? row : row).focus({ preventScroll: true });
    row.setAttribute("data-found", "");
    setTimeout(() => row.removeAttribute("data-found"), SHOWN_MS);
    return true;
  }
  if (wanted.peek() === ask) wanted.value = null;
  return false;
}
