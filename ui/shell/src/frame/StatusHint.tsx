// Under a choice that is about teammates (handing an item over, a mention): what they say of themselves, "Leo says: Back on Monday".
// It informs and never stops anyone. About an item they handed over before they went, it also says who has it: "Sam has Launch plan."
import type { CollabScope } from "@mini/types";
import { covers } from "../state/awayHandedLogic";
import { entryOf } from "../state/itemDiscussions";
import type { DiscussedItem } from "../state/itemDiscussionsLogic";
import { statusHint } from "../state/teamStatus";

/** At most this many lines: the choice stays the thing on show. */
const SHOWN = 2;

export function StatusHint({ scope, people, item }: { scope: CollabScope; /** What the choice is about. */ item?: DiscussedItem; people: readonly { id: string; name: string }[] }) {
  const entry = item && entryOf(item);
  const says = people.flatMap((p) => { const s = statusHint(scope, p), who = s && covers(entry, p.id, scope.self?.id); return s ? [who ? `${s}. ${who}` : s] : []; });
  // Always there, so that a screen reader hears what comes into it.
  return <div class="idisc-says" role="status">{says.slice(0, SHOWN).map((s) => <p key={s}>{s}</p>)}</div>;
}
