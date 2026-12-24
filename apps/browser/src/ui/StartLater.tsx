// Read later, on the new tab page: up to three pages that are waiting, in the order the person chose for the list, and the way to all
// of them. No row when nothing waits; never in a private or an agent's tab (ui/Pages.tsx leaves it out there). A row opens its saved
// copy, or its page when there is none, in this tab, so only pages saved from this tab's own profile are shown: in another one they could open signed out.
import type { JSX } from "preact";
import { Icon } from "@mini/kit";
import { minutesLeftOf } from "../core/laterCopy";
import { minutesWords, orderLater, waitingLater } from "../core/readLater";
import { laterPrefs, readLater, shownName } from "../readLater";
import { SiteBadge, placeOf } from "./common";
import "./ReadLater.css";

export const START_LATER_MAX = 3;

export function StartLater({ profile, onOpen, onAll, middle }: { profile?: string; onOpen(url: string, e: MouseEvent, copy?: string): void; onAll(): void; middle(url: string): JSX.HTMLAttributes<HTMLButtonElement> }) {
  const waiting = waitingLater(readLater.value);
  const rows = orderLater(waiting.filter((x) => x.profile === profile), laterPrefs.value.order).slice(0, START_LATER_MAX);
  if (!rows.length) return null;
  return (
    <section class="start-picks" aria-labelledby="start-later-title" data-flip-key="later">
      <div class="start-picks-head">
        <span id="start-later-title" class="start-picks-title">Read later</span>
        <button type="button" class="start-link" aria-label={`See all of Read later, ${waiting.length} waiting`} onClick={onAll}>See all{waiting.length > rows.length ? ` ${waiting.length}` : ""}<Icon name="right" size={12} /></button>
      </div>
      <ul class="start-later">
        {rows.map((x) => {
          const name = shownName(x);
          const place = placeOf(x.url, name);
          const left = minutesLeftOf(x), minutes = left ? `${left} min left` : minutesWords(x.minutes);
          return (
            <li key={x.id}>
              <button type="button" class="start-later-row" {...middle(x.url)} title={`${name}\n${x.url}`} onClick={(e) => onOpen(x.url, e, x.copyAt ? x.id : undefined)}>
                <SiteBadge url={x.url} title={name} />
                <span class="n" dir="auto">{name}</span>
                <span class="d"><span>{place}</span>{minutes && <span class="m">{`${place ? " · " : ""}${minutes}`}</span>}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
