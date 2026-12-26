// The Dashboard's part of a shareable layout (docs/superpowers/specs/2026-11-21-shareable-layouts-design.md, `@mini/types/layoutBundle`):
// `{items: [{widget, size?}]}`, the same shape the Portal accepts as the team layout. Which widgets, in what order, at what size:
// never a widget's style, its input, a custom widget a countdown or something pinned from another app (those stay on this Dashboard). A widget of
// the team's (Team links) stays too: the Portal takes only the built-in widgets it knows by name in a team layout, and refuses the whole
// layout for one it does not.
import { cleanDashboardPart, type DashboardPart } from "@mini/types/layoutBundle";
import { builtinSpec } from "./builtins";
import { MAX_ITEMS, refKey, uid } from "./doc";
import { isPin } from "./pins";
import { parseTeamLayout, teamDoc } from "./orgPolicy";
import type { Doc, Instance, WidgetDecl } from "./types";

/** This dashboard as a layout part, and how many widgets could not travel (custom widgets, Team links, and what was pinned here). Null when nothing can. */
export function dashboardPartOf(doc: Doc | null): { part: DashboardPart | null; left: number } {
  if (!doc) return { part: null, left: 0 };
  let left = 0;
  const items: { widget: string; size: string }[] = [];
  for (const i of doc.items) {
    const spec = i.ref.t === "builtin" ? builtinSpec(i.ref.id) : undefined;
    if (i.ref.t === "custom" || isPin(i.ref) || spec?.team || spec?.own) { left++; continue; }
    items.push({ widget: refKey(i.ref), size: i.size });
  }
  return { part: cleanDashboardPart({ items }), left };
}

/**
 * A received part as this person's own dashboard: its widgets at its sizes, an app widget whose app is not installed here left out
 * (named in `skipped`). Pinned actions keep the label they had. The person's own custom widgets, countdowns and pins stay, after the shared ones. The doc is
 * the person's (`edited`), not a team layout.
 */
export function docFromPart(part: unknown, available: WidgetDecl[], keep: Doc | null): { doc: Doc; skipped: string[] } | null {
  const clean = cleanDashboardPart(part);
  const team = clean && parseTeamLayout({ layout: clean });
  if (!team) return null;
  const built = teamDoc(team, available);
  const placed = new Set(built.items.map((i) => refKey(i.ref)));
  const skipped = team.items.filter((t) => !placed.has(refKey(t.ref))).map((t) => (t.ref.t === "app" ? t.ref.app : refKey(t.ref)));
  // The person's custom widgets and pins never travel, so they are kept, after the shared ones (Undo on the Dashboard lasts only while it is open).
  const mine = (keep?.items ?? []).filter((i) => (i.ref.t === "custom" ? !!keep?.customs[i.ref.id] : isPin(i.ref) || (i.ref.t === "builtin" && !!builtinSpec(i.ref.id)?.own)));
  const items: Instance[] = [...built.items.map((i) => ({ ...i, id: uid() })), ...mine].slice(0, MAX_ITEMS);
  return { doc: { v: 1, items, customs: keep?.customs ?? {}, edited: true, seeded: keep?.seeded ?? [], ...(keep?.inboxSeen ? { inboxSeen: keep.inboxSeen } : {}) }, skipped };
}
