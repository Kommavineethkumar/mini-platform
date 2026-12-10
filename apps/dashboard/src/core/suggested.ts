// The Dashboard's "Suggested" shelf (AK10, docs/design/app-kinds.md § 7.3 B). Pure: what to draw from the cards the shell sent.
// The shell decides what is suggested and when (limits, Presenting, locked, org policy); the Dashboard only draws, and takes away
// what it already has. Nothing here adds a tile: "Add" is a message to the shell, which asks this app's `dashboard.tile.add.v1`.
import type { AudienceContext, SuggestionCard, SuggestionStep } from "@mini/types";
import type { Doc } from "./types";

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);

/** The actions a suggested app would bring together: titles only, at most 8. Absent when there are none. */
function parseSteps(v: unknown): SuggestionStep[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: SuggestionStep[] = [];
  for (const s of v.slice(0, 8)) {
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    const appName = str(o.appName, 120), actionTitle = str(o.actionTitle, 120);
    if (appName && actionTitle) out.push({ appName, actionTitle });
  }
  return out.length ? out : undefined;
}

/** Cards read from the shell's message, leniently: anything malformed is dropped. At most 6 (the daily cap). */
export function parseCards(v: unknown): SuggestionCard[] {
  if (!Array.isArray(v)) return [];
  const out: SuggestionCard[] = [];
  for (const c of v) {
    if (!c || typeof c !== "object") continue;
    const o = c as Record<string, unknown>;
    const id = str(o.id, 300), app = str(o.app, 200), appName = str(o.appName, 120), reason = str(o.reason, 400);
    const kind = o.kind === "build" ? "build" : o.kind === "add" ? "add" : undefined;
    if (!id || !app || !appName || !reason || !kind) continue;
    const steps = kind === "build" ? parseSteps(o.steps) : undefined;
    out.push({ id, source: o.source === "usage" ? "usage" : "app", kind, app, appName, widget: str(o.widget, 200), widgetTitle: str(o.widgetTitle, 120), action: str(o.action, 200), actionTitle: str(o.actionTitle, 120), ...(steps ? { steps } : {}), reason, createdAt: typeof o.createdAt === "number" ? o.createdAt : 0 });
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * What the shelf shows: not a widget that already has a tile here, and nothing at all while locked or Presenting (the shell sends
 * nothing then; this is the second lock on the same door).
 */
export function shelfCards(cards: SuggestionCard[], doc: Doc | null, audience: AudienceContext): SuggestionCard[] {
  if (audience.locked || audience.presenting) return [];
  const have = new Set((doc?.items ?? []).flatMap((i) => (i.ref.t === "app" ? [`${i.ref.app}/${i.ref.widget}`] : [])));
  return cards.filter((c) => !(c.kind === "add" && c.widget && have.has(`${c.app}/${c.widget}`)));
}
