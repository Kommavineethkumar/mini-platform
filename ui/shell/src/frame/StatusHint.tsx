// Under a choice that is about teammates (handing an item over, a mention): what they say of themselves, "Leo says: Back on Monday",
// or, when they say nothing, that it is late or a weekend for them, "It is 23:40 for Priya." It informs and never stops anyone. About
// an item they handed over before they went, it also says who has it: "Sam has Launch plan."
import { useRef } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Person } from "@mini/sdk/conversations";
import type { CollabScope } from "@mini/types";
import { covers } from "../state/awayHandedLogic";
import { entryOf } from "../state/itemDiscussions";
import type { DiscussedItem } from "../state/itemDiscussionsLogic";
import { coverFor, statusClock, statusHint, statusOf } from "../state/teamStatus";
import { isAway } from "../state/teamStatusLogic";
import { oddHourHint } from "../state/teamZone";
import "./statusHint.css";

/** A time that was said stays as it was for this long: a screen reader hears what comes in here, and should not hear every minute. */
const HOLD_MS = 10 * 60_000;

/** One line at most, so that the choice stays the thing on show: somebody who is away, then what else they say, then the hour. */
export function StatusHint({ scope, people, item }: { scope: CollabScope; /** What the choice is about. */ item?: DiscussedItem; people: readonly { id: string; name: string }[] }) {
  const entry = item && entryOf(item), held = useRef({ who: "", line: "", at: 0 });
  const says = people.flatMap((p) => { const s = statusHint(scope, p), who = s && covers(entry, p.id, scope.self?.id), said = statusOf(p.id); return s && said ? [{ line: who ? `${s}. ${who}` : s, away: isAway(said) }] : []; });
  const hour = says.length ? "" : oddHourHint(scope, people), who = people.map((p) => p.id).join(" "), now = statusClock.value, was = held.current;
  if (was.who !== who || !was.line || !hour || now - was.at >= HOLD_MS) held.current = { who, line: hour, at: now };
  const line = (says.find((s) => s.away) ?? says[0])?.line ?? held.current.line;
  // Always there, so that a screen reader hears what comes into it.
  return <div class="idisc-says" role="status">{line && <p key={line}>{line}</p>}</div>;
}

/** The most that are offered at once: more people away than this is no choice to read through. */
const OFFERED = 3;
/**
 * Under that line: whoever covers for somebody chosen who is away, in one press ("Choose Ben instead"). Nothing is chosen or sent by
 * itself. Not when the one who covers is chosen already. `does`: what the press leads to, as the button is read out ("Hand it to").
 * `not`: people it is no use to choose, by user id.
 */
export function CoverInstead({ scope, people, not, does, disabled, onChoose }: { scope: CollabScope; people: readonly Person[]; not?: ReadonlySet<string>; does: string; disabled?: boolean; onChoose: (cover: Person, was: Person) => void }) {
  const all = people.flatMap((was) => { const c = coverFor(scope, was.address.slice(5)), address = c && (`user:${c.id}` as const); return c && address && !not?.has(c.id) && !people.some((p) => p.address === address) ? [{ was, cover: { address, name: c.name } }] : []; }).slice(0, OFFERED);
  if (!all.length) return null;
  return <div class="idisc-covers">{all.map(({ was, cover }) => (
    <Button key={was.address} size="sm" label={`${does} ${cover.name}, who covers for ${was.name}`} disabled={disabled} onClick={() => onChoose(cover, was)}>{all.length > 1 ? `Choose ${cover.name} instead of ${was.name}` : `Choose ${cover.name} instead`}</Button>
  ))}</div>;
}
