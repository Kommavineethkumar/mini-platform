// What moves on the home page (docs/design/design-system/motion.md): a card that was answered fades where it stood and the page
// closes up over it, and so does a row that was dealt with; "Show 4 more" lets its rows in and slides what is under them. The kit's
// list motion does the work and answers a press only: what comes and goes by itself on Home (an agent that finished, a teammate's
// news) is simply there. Every part of the page names itself, so each is followed without knowing the others.
import { createContext } from "preact";
import type { RefObject } from "preact";
import { useContext, useRef } from "preact/hooks";
import { useRowMotion } from "../pages/common/hooks";

/** The column every part of Home stands in (Home.tsx). Null for a part drawn somewhere else: it is then left alone. */
export const HomeColumn = createContext<RefObject<HTMLElement> | null>(null);
const NOWHERE: RefObject<HTMLElement> = { current: null };

/**
 * The rows of the section called `name` (`HomeSection`), each with `data-flip-key`. `keys` is null while titles are held back (Mini is
 * locked, the person is presenting): what was on the page is not drawn again, not even as it goes. The first rows a page reads are
 * simply there.
 */
export function useHomeRows(name: string, keys: readonly string[] | null, layout = "", selector = `[data-home="${name}"] [data-flip-key]`): void {
  const page = useContext(HomeColumn) ?? NOWHERE, seen = useRef(false);
  if (!keys) seen.current = false;
  else if (keys.length) seen.current = true;
  useRowMotion(page, keys && seen.current ? keys : undefined, { selector, layout });
}

/** Several cards of one kind, each with `data-home-card={name}` and its key in `data-flip-key`. */
export function useHomeCards(name: string, keys: readonly string[] | null): void { useHomeRows(name, keys, "", `[data-home-card="${name}"]`); }

/** A card on the page: it carries `data-home-card={name}`. `id` says what it is about, and is null while there is none; `quiet` as above. */
export function useHomeCard(name: string, id: string | null | undefined | false, quiet = false): void {
  useHomeRows(name, quiet ? null : id ? [`${name}:${id}`] : [], "", `[data-home-card="${name}"]`);
}
