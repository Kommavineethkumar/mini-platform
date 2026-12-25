// Before there is anyone: the box to type in is the first page itself, with what the app is for above it. Someone who opens
// People for the first time types one line and has a card, without a screen in between.
import { sayDate } from "@mini/sdk/days";
import "./first.css";

/** What a line can be: a name, a day and a thing to remember. The box reads each of them. */
export const FIRST_LINE = `Maya, birthday ${sayDate(12, "May")}, met at the climbing gym`;

export function FirstWords() {
  return (
    <header class="pp-first">
      <h1>Keep the people you know in one place</h1>
      <p>Begin with one person and one line. They stay on this device, and the Agent looks someone up only when you ask.</p>
    </header>
  );
}

/** The keyboard goes to the box, once it is drawn. */
export const focusBox = (root: HTMLElement | null): void => { requestAnimationFrame(() => root?.querySelector<HTMLElement>(".pp-typed textarea")?.focus()); };
