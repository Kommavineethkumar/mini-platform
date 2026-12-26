// Motion for what changes live in Voice (docs/design/design-system/motion.md). A talk goes on by itself: Mini hears, thinks and answers.
// So nothing here travels: what is new only fades in where it stands. What the person's own press changed makes room (useMakesRoom).
// The round button and the line that says "Listening" never go out while they change: whether Mini is recording can always be seen.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { arrive, settle } from "@mini/kit";

/** How far what must stay readable dims before it comes up as the next state. */
const DIM = { scale: 1, opacity: 0.35 } as const;

/** What stays on screen from one turn of a talk to the next, and what each turn brings: the words, and the buttons under them. */
const STAYS = ".talk-head .orb, .state-line, .talk-head .title";
const BRINGS = ".quote, .said, .btns, .wd-keep, .err-steps";

/** The talk card in `page` goes on to its next `turn`. Not on first paint, and not for the words that are still being heard. */
export function useTurn(page: RefObject<HTMLElement | null>, turn: string): void {
  const last = useRef(turn);
  useLayoutEffect(() => {
    if (last.current === turn) return;
    last.current = turn;
    const card = page.current?.querySelector(":scope > .talk-card");
    if (!card) return;
    for (const el of card.querySelectorAll<HTMLElement>(STAYS)) settle(el, DIM);
    for (const el of card.querySelectorAll<HTMLElement>(BRINGS)) if (!el.parentElement?.closest(BRINGS)) arrive(el);
  }, [turn]);
}

/** A row this young when it is first drawn was just said or just came in; an older one was only read from what is kept. */
const YOUNG_MS = 10_000;

/** A row of a list: `at` is when it was said, `says` how it stands now ("Sending", an answer), which changes by itself. */
export interface NewsRow { key: string; at: number; says: string }

/**
 * What came into a list by itself fades in: a new row, or, in a row that was there, the `parts` that say how it stands. Rows carry
 * `data-flip-key`. A row that a press added or took away is useListMotion's: `arrive` leaves alone what already moves.
 */
export function useNews(list: RefObject<HTMLElement | null>, rows: readonly NewsRow[], parts: string): void {
  const had = useRef<ReadonlyMap<string, string> | null>(null);
  useLayoutEffect(() => {
    const before = had.current;
    had.current = new Map(rows.map((r) => [r.key, r.says]));
    if (!before || !list.current) return;
    const drawn = new Map([...list.current.querySelectorAll<HTMLElement>(":scope > [data-flip-key]")].map((el) => [el.dataset.flipKey, el]));
    for (const r of rows) {
      const el = drawn.get(r.key), was = before.get(r.key);
      if (!el || was === r.says) continue;
      if (was === undefined) { if (Date.now() - r.at < YOUNG_MS) arrive(el); }
      else for (const part of el.querySelectorAll<HTMLElement>(parts)) arrive(part);
    }
  }, [rows.map((r) => `${r.key}\u0002${r.says}`).join("\u0001")]);
}
