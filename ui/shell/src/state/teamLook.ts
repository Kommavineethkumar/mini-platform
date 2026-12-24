// Whose workspace this is, as it looks: the organisation's name, colour and logo (DECISIONS D120). They come with the
// contexts tree; the shell draws them where it names a team (frame/sidebar/TeamMark.tsx) and tells each app the one its
// view belongs to (`team`, CONTRACT § 5). A personal workspace has none. The person's accent is never changed by it.
import type { Context, ContextsTree, OrgNode, TeamLook } from "@mini/types";

const HEX = /^#[0-9a-f]{6}$/i;

/** What an organisation chose, checked again here: the tree comes from a server someone else runs. */
export function lookOf(org: Pick<OrgNode, "name" | "color" | "logoSvg">): TeamLook {
  const logo = org.logoSvg?.trim();
  return { name: org.name, ...(org.color && HEX.test(org.color) ? { color: org.color } : {}), ...(logo && /^<(svg|\?xml)[\s/>]/.test(logo) ? { logoSvg: logo } : {}) };
}

/** The look of the organisation a context belongs to; null in a personal workspace and for one that is no longer in the tree. */
export function teamLook(ctx: Context | null | undefined, tree: ContextsTree | null | undefined): TeamLook | null {
  if (!ctx?.account || !ctx.org) return null;
  const org = tree?.accounts.find((a) => a.id === ctx.account)?.orgs.find((o) => o.id === ctx.org);
  return org ? lookOf(org) : null;
}

/** One line that is the same for the same look, to tell a change from a repeat. */
export const teamWire = (t: TeamLook | null): string => (t ? JSON.stringify([t.name, t.color ?? "", t.logoSvg ?? ""]) : "");

/** The logo as an address for `<img>`: a picture runs no script and loads nothing, whatever the SVG holds. */
export const logoSrc = (svg: string): string => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
