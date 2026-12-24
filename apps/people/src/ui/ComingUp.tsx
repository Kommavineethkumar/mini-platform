// The page when no one is open: the days that come next, in the order they come. It is what an address book never tells.
import type { ComponentChildren } from "preact";
import { Avatar } from "@mini/kit";
import { dayWords } from "../core/days";
import type { Coming } from "../types";
import { howSoon } from "./days";

export const COMING_DAYS = 30;
const MOST = 12;
const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
const what = (c: Coming) => (c.kind === "talk" ? "Talk again" : c.label);
export const dayShown = (c: Coming): string => { const [, month, day] = c.day.split("-").map(Number) as [number, number, number]; return dayWords({ month, day }); };

/** A "talk again by" that has passed says how far past it is: nothing happened that day. */
const soon = (c: Coming): string => (c.kind === "talk" && c.inDays < 0 ? (c.inDays === -1 ? "1 day past" : `${-c.inDays} days past`) : howSoon(c.inDays));

/** "Asha Rao, birthday tomorrow": the first of what comes, for the row in the list. */
export function soonSaid(list: Coming[]): string {
  const c = list[0];
  if (!c) return "";
  const more = list.length - 1;
  return `${c.name}: ${what(c).charAt(0).toLocaleLowerCase()}${what(c).slice(1)}${c.kind === "talk" && c.inDays < 0 ? "," : ""} ${soon(c)}${more ? `, and ${more} more` : ""}`;
}

export function ComingUp({ list, onOpen, back }: { list: Coming[]; onOpen: (id: string) => void; back?: ComponentChildren }) {
  return (
    <div class="pp-page pp-coming">
      <header class="pp-page-head">{back}<h1>Coming up</h1></header>
      {list.length === 0
        ? <p class="pp-quiet">No birthdays or days to remember in the next {COMING_DAYS} days. Pick someone from the list to see their card.</p>
        : (
          <ol class="pp-soon-list">
            {list.slice(0, MOST).map((c) => (
              <li key={`${c.id}-${c.kind}-${c.label}`}>
                <button type="button" class="pp-soon-row" onClick={() => onOpen(c.id)}>
                  <Avatar name={c.name} size={36} />
                  <span class="pp-soon-text"><bdi class="pp-row-name">{c.name}</bdi><span class="pp-row-under"><bdi>{what(c)}</bdi></span></span>
                  <span class="pp-soon-when"><span data-near={c.inDays <= 1 ? "" : undefined}>{capital(soon(c))}</span><span class="pp-quiet">{dayShown(c)}</span></span>
                </button>
              </li>
            ))}
          </ol>
        )}
    </div>
  );
}
