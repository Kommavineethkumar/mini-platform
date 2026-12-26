// Extension points of apps (D25; docs/design/app-kinds.md § 4): an app says in `extensionPoints` where an add-on may add
// something, and an add-on says in `extends` and `contributes` what it adds. This is the one kind of point an app can declare so
// far: a menu of its own, the slot `context-menu`. An add-on adds rows to that menu. A row runs one of the add-on's own worker
// actions that changes nothing itself (`sideEffect: "none"`), with what the app hands over, and the app decides what to do with the
// answer. The add-on never sees the app's screen, and the app never sees the add-on's code.
//
// Pure and without imports, so the build check, the shell and an app read a manifest the same way. The install check in Rust is
// `validate_extension_points` in crates/mini-contract/src/kinds.rs; the shared cases are in sdk/js/contract/kinds.cases.json.

/** The slots an app can declare for a point. */
export const POINT_SLOTS = ["context-menu"] as const;
export type PointSlot = (typeof POINT_SLOTS)[number];
export const EXTENSION_POINTS_MAX = 16;
export const POINT_TITLE_MAX = 60;
/** The most rows one add-on can add to one menu; the rest are dropped. */
export const MENU_ITEMS_MAX = 12;
export const MENU_ITEM_DESCRIPTION_MAX = 160;
/** The largest input a row's action is given and the largest answer it may send, as JSON characters. */
export const ADD_ON_DATA_MAX = 3 * 1024 * 1024;

/** One place in an app where add-ons may add something. */
export interface ExtensionPoint {
  /** Dotted, starting with the app's own word, for example `editor.command`. An add-on names it in `extends[].point`. */
  id: string;
  /** The version of what the app hands over and takes back. Raise the major when an add-on written for it would break. */
  version: string;
  /** What the place is, in a few words a person reads in the Library, for example "Commands in the More menu". */
  title: string;
  /** `context-menu`: rows in a menu of the app. */
  ui: { slot: PointSlot };
}

/** One row an add-on adds to an app's menu, as the app receives it. `id` is unique across add-ons: pass it back to run the row. */
export interface AddOnMenuItem {
  id: string;
  title: string;
  description?: string;
  /** Only with a selection: `needs: "selection"` in the contribution. The app leaves the row out while nothing is selected. */
  needs?: "selection";
  /** The add-on's name, to show who the row is from. */
  from: string;
}

/** A row as the add-on's manifest writes it, checked. `run` is the add-on's action. */
export interface MenuContribution { id: string; title: string; description?: string; needs?: "selection"; run: string }

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (m: Json, k: string) => m[k] !== undefined && m[k] !== null;
const pointIdOk = (id: unknown): id is string => typeof id === "string" && id.length <= 64 && /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(id);
const FULL_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const line = (v: unknown, max: number): string | undefined => {
  const t = typeof v === "string" ? v.trim() : "";
  return t && t.length <= max && !/[\r\n]/.test(t) ? t : undefined;
};

/** What is wrong with a manifest's `extensionPoints`, or null when it is left out or good (the same words as the install). */
export function extensionPointsProblem(manifest: unknown): string | null {
  const m: Json = isObj(manifest) ? manifest : {};
  if (!has(m, "extensionPoints")) return null;
  const list = m.extensionPoints;
  if (!Array.isArray(list) || list.length > EXTENSION_POINTS_MAX) return `extensionPoints must be a list of at most ${EXTENSION_POINTS_MAX} points`;
  const ids = new Set<string>();
  for (const [i, raw] of list.entries()) {
    const p: Json = isObj(raw) ? raw : {};
    if (!pointIdOk(p.id) || typeof p.version !== "string" || !FULL_VERSION.test(p.version) || !line(p.title, POINT_TITLE_MAX)) {
      return `extensionPoints[${i}] needs an id like editor.command (lowercase, dotted, at most 64 characters), a full version like 1.0.0 and a one-line title of at most ${POINT_TITLE_MAX} characters`;
    }
    const slot = isObj(p.ui) ? p.ui.slot : undefined;
    if (!(POINT_SLOTS as readonly unknown[]).includes(slot)) return `extensionPoints[${i}].ui.slot must be ${POINT_SLOTS.join(" or ")}`;
    if (ids.has(p.id)) return `extensionPoints[${i}] repeats the id ${p.id}`;
    ids.add(p.id);
  }
  return null;
}

/** The points an app's manifest declares; a bad list reads as none. */
export function extensionPointsOf(manifest: unknown): ExtensionPoint[] {
  if (extensionPointsProblem(manifest)) return [];
  const list = isObj(manifest) && Array.isArray(manifest.extensionPoints) ? manifest.extensionPoints : [];
  return list.map((p) => ({ id: p.id, version: p.version, title: p.title.trim(), ui: { slot: p.ui.slot } }));
}

/**
 * The rows add-on `manifest` adds to `point` of app `hostId`. Empty unless it attaches to that point with a range that includes the
 * point's version (`satisfies` of @mini/sdk/link). A row is kept only when it has a well-formed id, a one-line title and, in
 * `handlers.run`, one of the add-on's own worker actions with `sideEffect: "none"`; anything else is dropped, never repaired.
 */
export function menuItemsOf(manifest: unknown, hostId: string, point: Pick<ExtensionPoint, "id" | "version">, satisfies: (version: string, range: string) => boolean): MenuContribution[] {
  if (!isObj(manifest) || !Array.isArray(manifest.extends) || !isObj(manifest.contributes)) return [];
  const attached = manifest.extends.some((e) => isObj(e) && e.app === hostId && e.point === point.id && typeof e.range === "string" && satisfies(point.version, e.range));
  const entries = manifest.contributes[point.id];
  if (!attached || !Array.isArray(entries)) return [];
  const runnable = new Set((Array.isArray(manifest.actions) ? manifest.actions : []).filter((a) => isObj(a) && a.handler === "worker" && a.sideEffect === "none").map((a) => a.id));
  const out: MenuContribution[] = [];
  for (const raw of entries) {
    if (out.length >= MENU_ITEMS_MAX) break;
    const e: Json = isObj(raw) ? raw : {};
    const title = line(e.title, POINT_TITLE_MAX), run = isObj(e.handlers) ? e.handlers.run : undefined;
    if (typeof e.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(e.id) || !title || typeof run !== "string" || !runnable.has(run)) continue;
    if (out.some((x) => x.id === e.id)) continue;
    const description = line(e.description, MENU_ITEM_DESCRIPTION_MAX);
    out.push({ id: e.id, title, run, ...(description ? { description } : {}), ...(e.needs === "selection" ? { needs: "selection" as const } : {}) });
  }
  return out;
}
