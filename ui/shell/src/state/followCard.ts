// One live card kept in sight in the top bar (Labs: Live cards for websites, `labs.sitecards`; docs/design/live-cards.md): the pure
// half. The card is drawn as an activity of the shell's own, made here in the window and put straight into the registry
// (islandActivities.ts), so what a page says never goes through the host, to a paired device or into the menu bar's popover.
import type { ActivityEventBody } from "@mini/sdk/activities";
import type { LiveCard, LiveData } from "./siteCard";

/** The registry's owner name for it. No app has this id: a press is answered by the shell (`shellActivities`). */
export const FOLLOW_OWNER = "core.livecard";
export const FOLLOW_ID = "card";
export const FOLLOW_KEY = `${FOLLOW_OWNER}/${FOLLOW_ID}`;
export const STOP_FOLLOW = "stop";
/** How often the page is read again, and how long a card is followed at most: what an app's activity gets too. */
export const FOLLOW_MS = 15_000;
export const FOLLOW_MAX_MS = 8 * 60 * 60_000;

const cut = (s: string, max: number): string => { const c = [...s]; return c.length > max ? `${c.slice(0, max - 1).join("").trimEnd()}…` : s; };

/** The one fact the band has room for. */
export function shortFact(d: LiveData): string {
  if (d.kind === "metric") return cut(d.unit ? `${d.value} ${d.unit}` : d.value, 24);
  if (d.kind === "progress") return `${Math.round((d.progress.value / d.progress.max) * 100)}%`;
  return cut(d.items[0]?.title ?? "", 24);
}
function rows(d: LiveData): { label: string; value: string }[] {
  if (d.kind === "metric") return [{ label: cut(d.caption ?? d.unit ?? "Now", 32), value: cut(d.unit && d.caption ? `${d.value} ${d.unit}` : d.value, 80) }];
  if (d.kind === "progress") return [{ label: cut(d.progress.label ?? "Now", 32), value: shortFact(d) }];
  return d.items.slice(0, 4).map((i) => ({ label: cut(i.subtitle ?? "Also", 32), value: cut(i.title, 80) }));
}
/** The card opened in the band: names with their facts, or one line when the facts have no names ("Open, 1 approval"). */
const opened = (d: LiveData): { body?: string; rows?: { label: string; value: string }[] } =>
  d.kind === "list" && !d.items.some((i) => i.subtitle) ? { body: cut(d.items.map((i) => i.title).join(", "), 300) } : { rows: rows(d) };

/** The activity for a followed card. A card with nothing to show says why; one read a while ago is drawn as out of date. */
export function followActivity(card: LiveCard, site: string, now: number): Extract<ActivityEventBody, { op: "start" }> {
  const stale = !card.data || card.kept;
  return {
    v: 1, op: "start", id: FOLLOW_ID,
    activity: {
      id: FOLLOW_ID, kind: "generic", title: cut(card.name, 80), subtitle: cut(site, 120), icon: "eye", priority: "low",
      compact: { icon: "eye", text: card.data ? shortFact(card.data) : cut(card.name, 24) },
      expanded: card.data ? opened(card.data) : { body: card.note },
      actions: [{ id: STOP_FOLLOW, label: "Stop following" }],
      ...(stale ? { staleAt: now } : {}),
    },
  };
}
