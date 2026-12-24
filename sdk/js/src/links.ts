// `mini.links` (labs, CONTRACT § 3.8 "Went to"): the places this app's own items were sent to with "Send to…", to show beside an item and
// open again.
//
//   const went = await mini.links.of({ view: "main", params: { noteId } });   // the item's `back`, as it is sent
//   went.map((l) => <button onClick={l.open}>{l.kind ? `${l.kind} in ${l.app}` : l.app}</button>)
//
// Empty while the lab is off, while the person presents, in an older Mini and for an item that never went anywhere. Only this app's own
// sends are answered; what the person sent from the launcher is not.
import { backIds, parseLinkAnswers, type WentTo } from "@mini/types/links";
import type { IntentBack } from "@mini/types";

export interface WentToLink extends WentTo { /** Open what was made there, or the app it went to. Call it from a press. */ open: () => void }
export interface MiniLinks { /** Where the item `back` opens went, the latest first. Never rejects. */ of(back: IntentBack): Promise<WentToLink[]> }

type Requester = (type: string, payload: Record<string, unknown>, timeoutMs: number) => Promise<Record<string, unknown>>;
const WAIT_MS = 4000;

export function makeLinks(request: Requester, post: (payload: { handle: string }) => void): MiniLinks {
  return {
    async of(back) {
      const ids = backIds(back);
      if (!ids.length) return [];
      const r = await request("links.of", { ids }, WAIT_MS).catch(() => null);
      return parseLinkAnswers(r?.links).map(({ handle, ...l }) => ({ ...l, open: () => post({ handle }) }));
    },
  };
}
