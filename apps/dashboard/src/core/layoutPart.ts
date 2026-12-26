// The Dashboard's part of a shareable layout (docs/superpowers/specs/2026-11-21-shareable-layouts-design.md, `@mini/types/layoutBundle`):
// `{items: [{widget, size?}], customs?: Record<id, SharedCustomWidget>}`, the same shape the Portal accepts as the team layout.
// Carries built-in widgets, app widgets, pinned actions, and custom widget definitions (with secret-looking input keys stripped).
// Never carries a tile's style, a tile's personal input, countdowns, pins from other apps, or Team links (those stay on this Dashboard).
import { cleanDashboardPart, cleanSharedCustom, type DashboardPart, type SharedCustomWidget } from "@mini/types/layoutBundle";
import { builtinSpec } from "./builtins";
import { MAX_CUSTOMS, MAX_ITEMS, refKey, uid } from "./doc";
import { isPin } from "./pins";
import { parseTeamLayout, teamDoc } from "./orgPolicy";
import type { CustomWidget, Doc, Instance, WidgetDecl } from "./types";

/** This dashboard as a layout part, and how many widgets could not travel (Team links, countdowns, pins, or broken custom refs). Null when nothing can. */
export function dashboardPartOf(doc: Doc | null): { part: DashboardPart | null; left: number } {
  if (!doc) return { part: null, left: 0 };
  let left = 0;
  const items: { widget: string; size: string }[] = [];
  const customs: Record<string, SharedCustomWidget> = {};
  for (const i of doc.items) {
    const spec = i.ref.t === "builtin" ? builtinSpec(i.ref.id) : undefined;
    if (isPin(i.ref) || spec?.team || spec?.own) { left++; continue; }
    if (i.ref.t === "custom") {
      const def = doc.customs[i.ref.id];
      const cleaned = def ? cleanSharedCustom(def.id, def) : null;
      if (!cleaned) { left++; continue; }
      customs[cleaned.id] = cleaned;
      items.push({ widget: `custom:${cleaned.id}`, size: i.size });
      continue;
    }
    items.push({ widget: refKey(i.ref), size: i.size });
  }
  const raw = Object.keys(customs).length ? { items, customs } : { items };
  return { part: cleanDashboardPart(raw), left };
}

/**
 * A received part as this person's own dashboard: its widgets (including shared custom widgets) at its sizes, an app widget
 * whose app is not installed here left out (named in `skipped`). Pinned actions keep the label they had. The person's own
 * custom widgets, countdowns and pins stay, after the shared ones, and shared custom widget IDs are remapped on collision so
 * recipient custom widgets are never overwritten. The doc is the person's (`edited`), not a team layout.
 */
export function docFromPart(part: unknown, available: WidgetDecl[], keep: Doc | null): { doc: Doc; skipped: string[] } | null {
  const clean = cleanDashboardPart(part);
  const team = clean && parseTeamLayout({ layout: clean });
  if (!team) return null;
  const built = teamDoc(team, available);
  const placed = new Set(built.items.map((i) => refKey(i.ref)));
  const skipped = team.items.filter((t) => !placed.has(refKey(t.ref))).map((t) => (t.ref.t === "app" ? t.ref.app : refKey(t.ref)));
  const mineCustoms: Record<string, CustomWidget> = { ...(keep?.customs ?? {}) };
  const mergedCustoms: Record<string, CustomWidget> = { ...mineCustoms };
  const remap = new Map<string, string>();
  for (const [cid, def] of Object.entries(built.customs)) {
    if (Object.keys(mergedCustoms).length >= MAX_CUSTOMS) break;
    let targetId = cid;
    if (mineCustoms[targetId]) {
      targetId = uid("c");
      remap.set(cid, targetId);
    }
    mergedCustoms[targetId] = { ...def, id: targetId };
  }
  const sharedItems: Instance[] = built.items.flatMap((i) => {
    if (i.ref.t === "custom") {
      const nextId = remap.get(i.ref.id) ?? i.ref.id;
      if (!mergedCustoms[nextId]) return [];
      return [{ ...i, id: uid(), ref: { t: "custom" as const, id: nextId } }];
    }
    return [{ ...i, id: uid() }];
  });
  // The person's own custom widgets, countdowns and pins stay after the shared ones.
  const mine = (keep?.items ?? []).filter((i) => (i.ref.t === "custom" ? !!mineCustoms[i.ref.id] : isPin(i.ref) || (i.ref.t === "builtin" && !!builtinSpec(i.ref.id)?.own)));
  const items: Instance[] = [...sharedItems, ...mine].slice(0, MAX_ITEMS);
  return { doc: { v: 1, items, customs: mergedCustoms, edited: true, seeded: keep?.seeded ?? [], ...(keep?.inboxSeen ? { inboxSeen: keep.inboxSeen } : {}) }, skipped };
}
