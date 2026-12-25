// A long list of shared chats and questions, narrowed to what waits for the person, what is their own, or what they follow.
// It is a view on this device: nothing is written, and nobody is told. docs/design/agent-shared-chats.md
import { Chip, ChipGroup } from "@mini/kit";
import type { TeamAsk } from "../../core/team/asks";
import type { SharedChat } from "../../core/team/shared";
import { askNeeds } from "./Asks";
import type { AskDesk } from "./askDesk";
import type { TeamHost } from "./useTeamChats";

export type Only = "me" | "own" | "follow";
/** A list this short is read at a glance. */
const FROM = 8;
const NAMES: readonly [Only, string][] = [["me", "For you"], ["own", "Yours"], ["follow", "You follow"]];

/** Something in it is this person's to do next: a step they are on or asked to do, or, in their own, what a teammate or their agent waits with. */
const chatNeeds = (host: TeamHost, r: SharedChat) => host.onMe(r) > 0 || host.asked.some((a) => a.chat.id === r.id)
  || (r.by.id === host.me?.id && (host.tips(r).waiting.length > 0 || host.turnedDown(r) > 0 || host.doing(r)?.is === "waiting"));

export const chatIs = (only: Only, host: TeamHost, r: SharedChat): boolean => only === "me" ? chatNeeds(host, r) : only === "own" ? r.by.id === host.me?.id : host.watchers(r).some((p) => p.id === host.me?.id);
export const askIs = (only: Only, desk: AskDesk, a: TeamAsk): boolean => only === "me" ? !!askNeeds(desk, a) : only === "own" && a.by.id === desk.me?.id;

/** What the list says when nothing is left of it. */
export const emptyOnly = (only: Only): string => only === "me" ? "Nothing here waits for you." : only === "own" ? "You have nothing shared here." : "You follow no chat here.";

export function OnlyChips({ host, desk, only, onOnly }: { host: TeamHost; desk: AskDesk; only: Only | undefined; onOnly: (only: Only | undefined, stays: boolean) => void }) {
  const all = host.rows.length + desk.asks.length;
  const count = (k: Only) => host.rows.filter((r) => chatIs(k, host, r)).length + desk.asks.filter((a) => askIs(k, desk, a)).length;
  // One that would show nothing, or everything, is no help. The one that is on stays, so it can be put off.
  const chips = NAMES.map(([k, name]) => ({ k, name, n: count(k) })).filter(({ k, n }) => k === only || (all >= FROM && n > 0 && n < all));
  if (!chips.length) return null;
  return <ChipGroup label="Show only">{chips.map(({ k, name, n }) => <Chip key={k} pressed={k === only} onClick={() => onOnly(k === only ? undefined : k, all >= FROM && n > 0 && n < all)}>{k === "me" && n ? `${name} (${n})` : name}</Chip>)}</ChipGroup>;
}
