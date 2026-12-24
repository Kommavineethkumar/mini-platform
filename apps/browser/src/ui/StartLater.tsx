// Read later, on the new tab page: up to three pages that are waiting, in the order the person chose for the list, and the way to all
// of them. Never in a private or an agent's tab (ui/Pages.tsx leaves it out there). A row opens its saved
// copy, or its page when there is none, in this tab, so only pages saved from this tab's own profile are shown: in another one they could open signed out.
import type { JSX } from "preact";
import { Icon } from "@mini/kit";
import { minutesLeftOf } from "../core/laterCopy";
import { minutesWords, orderLater, waitingLater } from "../core/readLater";
import { laterPrefs, readLater, shownName } from "../readLater";
import { placeOf } from "./common";
import { StartRow } from "./StartRow";

export const START_LATER_MAX = 3;

/** The pages to show; none when nothing waits. */
export const laterRows = (profile?: string) => orderLater(waitingLater(readLater.value).filter((x) => x.profile === profile), laterPrefs.value.order).slice(0, START_LATER_MAX);

export function StartLaterAll({ profile, onAll }: { profile?: string; onAll(): void }) {
  const waiting = waitingLater(readLater.value).length;
  return <button type="button" class="start-link" aria-label={`See all of Read later, ${waiting} waiting`} onClick={onAll}>See all{waiting > laterRows(profile).length ? ` ${waiting}` : ""}<Icon name="right" size={12} /></button>;
}

export function StartLater({ profile, onOpen, middle }: { profile?: string; onOpen(url: string, e: MouseEvent, copy?: string): void; middle(url: string): Pick<JSX.HTMLAttributes<HTMLButtonElement>, "onMouseDown" | "onAuxClick"> }) {
  return (
    <ul class="start-rows start-later">
      {laterRows(profile).map((x) => {
        const name = shownName(x);
        const place = placeOf(x.url, name);
        const left = minutesLeftOf(x), minutes = left ? `${left} min left` : minutesWords(x.minutes);
        return (
          <li key={x.id}>
            <StartRow class="start-later-row" {...middle(x.url)} url={x.url} title={name} onClick={(e) => onOpen(x.url, e, x.copyAt ? x.id : undefined)}
              detail={<><span>{place}</span>{minutes && <span class="m">{`${place ? " · " : ""}${minutes}`}</span>}</>} />
          </li>
        );
      })}
    </ul>
  );
}
