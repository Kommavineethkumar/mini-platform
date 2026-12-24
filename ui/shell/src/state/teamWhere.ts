// Where a team action goes, as an approval card says it. The team's actions belong to Platform tools, a name no person works in: the
// card's Where names the workspace or project the call is for ("Launch in Design team · Ben"). Words only: the request, its offers and
// what a yes is bound to stay as they are.
import type { ApprovalRequest, Context, ContextsTree } from "@mini/types";
import { placeOf } from "./placeWords";
import type { ApprovalCard } from "./trustModel";

const TEAM = "platform.team.";

/** The place a team action was asked in, by the ids on the request itself. Null for any other action, and for a place that cannot be named in full. */
function placeIn(tree: ContextsTree | null | undefined, r: Pick<ApprovalRequest, "action" | "detail">): string | null {
  const d = r.detail as { context?: unknown } | null | undefined, c = d && typeof d === "object" ? (d.context as Context | null | undefined) : null;
  if (!r.action?.startsWith(TEAM) || !c || typeof c !== "object" || !c.account) return null;
  const place = placeOf(tree, c);
  return place && (place.kind === "project") === !!c.project ? place.full : null;
}

/** The card with the team's place in front of its Where, in place of the app's own name. */
export function saysTeamPlace(card: ApprovalCard, r: Pick<ApprovalRequest, "action" | "detail">, tree: ContextsTree | null | undefined): ApprovalCard {
  const app = (r.detail as { appName?: unknown } | null | undefined)?.appName, place = typeof app === "string" && app ? placeIn(tree, r) : null, was = card.where.text;
  if (!place || (was !== app && !was.startsWith(`${app} · `))) return card;
  const { unknown: _, ...where } = card.where;
  return { ...card, where: { ...where, text: place + was.slice((app as string).length) } };
}
