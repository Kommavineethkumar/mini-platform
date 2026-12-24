// Under a choice that is about teammates (handing an item over, a mention): what they say of themselves, "Leo says: Back on Monday".
// It informs and never stops anyone.
import type { CollabScope } from "@mini/types";
import { statusHint } from "../state/teamStatus";

/** At most this many lines: the choice stays the thing on show. */
const SHOWN = 2;

export function StatusHint({ scope, people }: { scope: CollabScope; people: readonly { id: string; name: string }[] }) {
  const says = people.map((p) => statusHint(scope, p)).filter(Boolean);
  // Always there, so that a screen reader hears what comes into it.
  return <div class="idisc-says" role="status">{says.slice(0, SHOWN).map((s) => <p key={s}>{s}</p>)}</div>;
}
