// What polls and look backs both do before they write: read the room `asked` once more, so nothing is written over what a teammate
// just said. Apart from askedRoom.ts, which every window loads.
import type { CollabScope } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { askedRoom, readAskedAgain } from "./askedRoom";
import { NotKept } from "./firstStepsStore";

export const AWAY = "Mini cannot reach your team right now. Try again when you are connected.";
/** What the room holds now. Throws `NotKept` when the team is out of reach. */
export async function freshAsked(scope: CollabScope): Promise<ReadonlyMap<string, CoreEntry>> {
  await readAskedAgain(scope);
  const r = askedRoom.peek();
  if (r?.scope.key !== scope.key || r.status !== "ready") throw new NotKept(AWAY);
  return r.entries;
}
