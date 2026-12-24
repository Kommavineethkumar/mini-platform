// Under a choice that is about teammates (handing an item over, a mention): what they say of themselves, "Leo says: Back on Monday",
// or, when they say nothing, that it is late or a weekend for them, "It is 23:40 for Priya." It informs and never stops anyone. About
// an item they handed over before they went, it also says who has it: "Sam has Launch plan."
import { useRef } from "preact/hooks";
import type { CollabScope } from "@mini/types";
import { covers } from "../state/awayHandedLogic";
import { entryOf } from "../state/itemDiscussions";
import type { DiscussedItem } from "../state/itemDiscussionsLogic";
import { statusClock, statusHint, statusOf } from "../state/teamStatus";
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
