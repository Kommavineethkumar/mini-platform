import { Banner } from "@mini/kit";
import type { Loss } from "../core/app/keeps";

/** At most this many things are named; the rest are counted. */
const SHOWN = 4;

/** What people would stop seeing if this version took the place of the one they have (core/app/keeps.ts). */
export function LossNote({ losses }: { losses: readonly Loss[] }) {
  const more = losses.length - SHOWN;
  return (
    <Banner class="note" tone="warn" role="status" title="People would stop seeing some of what they put in">
      <ul class="bd-loss">
        {losses.slice(0, SHOWN).map((l) => <li key={l.what}>{l.what}</li>)}
        {more > 0 && <li key="more">{more} more</li>}
      </ul>
      It is hidden, not deleted: it shows again in a version that has it.
    </Banner>
  );
}
