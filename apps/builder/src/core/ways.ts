// Other ways kept together (Labs): in Start's "Your apps", the copies made with Try another way sit under the app they came from,
// behind one "2 other ways" button, instead of filling the grid with near twins. Dribbble shots of project galleries (Lovable,
// Figma's file browser) stack versions of one idea; Builder can do it without asking, because each copy knows where it came from.
// A copy made before copies knew their origin is matched by name: "Tally (bolder)" goes under "Tally". Pure: no I/O, no DOM.
import type { ProjectInfo } from "./persist";

export const WAYS_SETTING = "labsOtherWays";

export const waysOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[WAYS_SETTING] === true;

/** The tag Try another way puts on a copy's name, and the word Start shows for it. */
const TAG = /\s*\((another way|calmer|bolder|simpler|more playful)\)$/i;

/** One app in Your apps and the other ways of it, newest first. */
export interface AppWays {
  app: ProjectInfo;
  ways: ProjectInfo[];
}

/** The name a copy was made from, without its tag; undefined for a name with no tag. */
export function baseOf(name: string): string | undefined {
  if (!TAG.test(name)) return undefined;
  return name.replace(TAG, "").trim() || undefined;
}

/** What Start calls a copy beside its origin: "Bolder", "Another way". Its own name when it was renamed since. */
export function wayLabel(way: ProjectInfo): string {
  const m = TAG.exec(way.name);
  if (!m) return way.name || "Untitled app";
  const tag = m[1].toLowerCase();
  return tag[0].toUpperCase() + tag.slice(1);
}

/** "1 other way", "3 other ways". */
export const waysCount = (n: number): string => `${n} other ${n === 1 ? "way" : "ways"}`;

/**
 * Group a newest-first list: each copy goes under the app it came from (by `copyOf`, or by name for legacy copies), when that app is in the list.
 * A copy of a copy goes under the first app, because copies are made from the root. A group stands where its newest member
 * would, so changing a copy brings its family up.
 */
export function groupWays(apps: readonly ProjectInfo[]): AppWays[] {
  const byId = new Map(apps.map((a) => [a.id, a]));
  const byName = new Map<string, ProjectInfo>();
  for (const a of apps) if (!baseOf(a.name) && !a.copyOf && !byName.has(a.name)) byName.set(a.name, a);
  const rootOf = (a: ProjectInfo): ProjectInfo | undefined => {
    const seen = new Set<string>([a.id]);
    let at: ProjectInfo | undefined = a;
    let root: ProjectInfo | undefined;
    while (at) {
      const parent: ProjectInfo | undefined = at.copyOf ? byId.get(at.copyOf) : byName.get(baseOf(at.name) ?? "");
      if (!parent) break;
      if (seen.has(parent.id)) return undefined; // A loop of copies has no first app: each stands alone.
      seen.add(parent.id);
      root = parent;
      at = parent;
    }
    return root;
  };
  const groups = new Map<string, AppWays>();
  const order: string[] = [];
  for (const a of apps) {
    const root = rootOf(a);
    const key = root?.id ?? a.id;
    let group = groups.get(key);
    if (!group) {
      group = { app: root ?? a, ways: [] };
      groups.set(key, group);
      order.push(key);
    }
    if (root) group.ways.push(a);
  }
  return order.map((k) => groups.get(k) as AppWays);
}
