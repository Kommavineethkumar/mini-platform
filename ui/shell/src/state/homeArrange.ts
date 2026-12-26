// "Arrange Home" (docs/design/home.md), the pure part: which parts of the home page show and in which order, its cover, and its apps, a
// record for each workspace. No signals and no storage here (state/homeArrangeStore.ts owns those).
//
// What is saved is only what the person changed, so a page nobody arranged follows Mini's own order. A record is read leniently and
// written back whole: ids, covers and fields this Mini does not know stay as they are, and a record marked as made by a newer Mini is
// shown as far as it is understood and never written.
import type { ContextsTree } from "@mini/types";
import { homeCover, type HomeCoverId } from "./homeCovers";
import { keptGone } from "./homeKept";
import { DEFAULT_ORDER, homePart, isHomePart, type HomePartId } from "./homeParts";

/** The core setting, beside `home.widgets`: `{ [workspace]: record }`. */
export const HOME_ARRANGE_KEY = "home.arrange";
export const ARRANGE_VERSION = 1;
/** Apps that can be put first. */
export const FIRST_MAX = 24;

export const APPS_SHOW = ["few", "one", "two", "all"] as const;
export type AppsShow = (typeof APPS_SHOW)[number];

/** As it is saved. Everything is checked where it is read. */
export type ArrangeRecord = Readonly<Record<string, unknown>>;
export type ArrangeFile = Readonly<Record<string, unknown>>;

export interface HomeView {
  /** Every part, in the person's order, hidden ones too. */
  order: readonly HomePartId[];
  hidden: ReadonlySet<string>;
  cover: HomeCoverId | null;
  tall: boolean;
  /** How many apps: the first eight, one or two rows, or all. */
  apps: AppsShow;
  /** Apps that come before the others. */
  first: readonly string[];
  /** Saved by a newer Mini: shown, not changed. */
  locked: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x !== ""))] : []);

/** The same thing, in whatever order its fields come: the host gives them back sorted. */
export const sameFile = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameFile(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && sameFile(a[k], b[k]));
};
export const readFile = (v: unknown): ArrangeFile => (isObj(v) ? v : {});
export const recordOf = (file: ArrangeFile, ws: string): ArrangeRecord => { const r = Object.hasOwn(file, ws) ? file[ws] : undefined; return isObj(r) ? r : {}; };

/** A saved order with every part this Mini has: one that is new stands after the part it follows by default. Unknown ids keep their place. */
export function wholeOrder(saved: unknown): string[] {
  const out = strings(saved);
  if (!out.length) return [...DEFAULT_ORDER];
  DEFAULT_ORDER.forEach((id, i) => {
    if (out.includes(id)) return;
    let at = 0;
    for (let n = i - 1; n >= 0; n--) { const k = out.indexOf(DEFAULT_ORDER[n] ?? ""); if (k >= 0) { at = k + 1; break; } }
    out.splice(at, 0, id);
  });
  return out;
}

export function viewOf(r: ArrangeRecord): HomeView {
  const apps = isObj(r.apps) ? r.apps : {};
  return {
    order: wholeOrder(r.order).filter(isHomePart),
    hidden: new Set(strings(r.hidden).filter((id) => !homePart(id)?.stays)),
    cover: homeCover(r.cover)?.id ?? null,
    tall: r.coverSize === "tall",
    apps: APPS_SHOW.find((s) => s === apps.show) ?? "few",
    first: strings(apps.first).slice(0, FIRST_MAX),
    locked: typeof r.v === "number" && r.v > ARRANGE_VERSION,
  };
}

// ---------------------------------------------------------------- changes. Each answers the same record when nothing changed.

/** Sets fields; undefined takes one away, so what is as Mini sets it up is not saved. */
function put(r: ArrangeRecord, fields: Record<string, unknown>): ArrangeRecord {
  const next: Record<string, unknown> = { ...r, ...fields };
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
  return sameFile(next, r) ? r : next;
}

export function showPart(r: ArrangeRecord, id: string, on: boolean): ArrangeRecord {
  const was = strings(r.hidden);
  if (!on && homePart(id)?.stays) return r;
  const next = on ? was.filter((x) => x !== id) : was.includes(id) ? was : [...was, id];
  return put(r, { hidden: next.length ? next : undefined });
}

const saveOrder = (r: ArrangeRecord, order: readonly string[]): ArrangeRecord =>
  put(r, { order: order.length === DEFAULT_ORDER.length && order.every((id, i) => id === DEFAULT_ORDER[i]) ? undefined : [...order] });

/**
 * The parts a person sees listed, in a new order. What is not listed now (a part of a lab that is off, an id of a newer Mini) keeps
 * its place between them.
 */
export function orderParts(r: ArrangeRecord, listed: readonly string[]): ArrangeRecord {
  const all = wholeOrder(r.order), known = listed.filter((id) => all.includes(id)), moving = new Set(known);
  let n = 0;
  return saveOrder(r, all.map((id) => (moving.has(id) ? known[n++] ?? id : id)));
}
/** One place up or down among `listed`. */
export function movePart(r: ArrangeRecord, listed: readonly string[], id: string, dir: -1 | 1): ArrangeRecord {
  return orderParts(r, moved(listed, id, dir));
}
export function moved<T>(list: readonly T[], one: T, dir: -1 | 1): T[] {
  const out = [...list], at = out.indexOf(one), to = at + dir;
  if (at < 0 || to < 0 || to >= out.length) return out;
  out.splice(at, 1);
  out.splice(to, 0, one);
  return out;
}

export const setCover = (r: ArrangeRecord, id: HomeCoverId | null): ArrangeRecord => put(r, { cover: id ?? undefined });
export const setTall = (r: ArrangeRecord, tall: boolean): ArrangeRecord => put(r, { coverSize: tall ? "tall" : undefined });

function setApps(r: ArrangeRecord, fields: Record<string, unknown>): ArrangeRecord {
  const apps = put(isObj(r.apps) ? r.apps : {}, fields);
  return put(r, { apps: Object.keys(apps).length ? apps : undefined });
}
export const setAppsShow = (r: ArrangeRecord, show: AppsShow): ArrangeRecord => setApps(r, { show: show === "few" ? undefined : show });
export const setFirstApps = (r: ArrangeRecord, first: readonly string[]): ArrangeRecord => {
  const list = strings(first).slice(0, FIRST_MAX);
  return setApps(r, { first: list.length ? list : undefined });
};
/** The apps listed first that are here, in a new order. One that is not in this workspace now keeps its place. */
export function orderFirst(r: ArrangeRecord, here: readonly string[]): ArrangeRecord {
  const all = viewOf(r).first, moving = new Set(here);
  let n = 0;
  return setFirstApps(r, all.map((id) => (moving.has(id) ? here[n++] ?? id : id)));
}

const OURS = ["order", "hidden", "cover", "coverSize", "apps"];
/** Whether the page is anything but as Mini sets it up. */
export const isArranged = (r: ArrangeRecord): boolean => OURS.some((k) => r[k] !== undefined);
export const asSetUp = (r: ArrangeRecord): ArrangeRecord => put(r, Object.fromEntries(OURS.map((k) => [k, undefined])));

/** The file with the record of one workspace. A record that says nothing any more goes. */
export function withRecord(file: ArrangeFile, ws: string, r: ArrangeRecord, account?: string): ArrangeFile {
  const { account: _a, v: _v, ...says } = r, next: Record<string, unknown> = { ...file };
  if (Object.keys(says).length) next[ws] = { v: ARRANGE_VERSION, ...(account ? { account } : {}), ...says };
  else delete next[ws];
  return next;
}

/** Without the records of accounts that are gone or signed out, as with what is kept on Home. The same file when none is. */
export function dropGone(file: ArrangeFile, accounts: ContextsTree["accounts"]): ArrangeFile {
  const left = Object.entries(file).filter(([ws, r]) => !(isObj(r) && keptGone(accounts, ws, typeof r.account === "string" ? r.account : undefined)));
  return left.length === Object.keys(file).length ? file : Object.fromEntries(left);
}

// ---------------------------------------------------------------- how the page stands

/** Parts that take the width of the page, or a run of lists that stand in two columns where there is room. */
export type HomeBlock = { kind: "wide"; id: HomePartId } | { kind: "lists"; left: HomePartId[]; right: HomePartId[] };

/**
 * The page from top to bottom. A run of lists turns at "Pick up": what comes before it is on the left, it and what follows on the
 * right. When it is the first, it is the left column.
 */
export function blocksOf(v: Pick<HomeView, "order" | "hidden">): HomeBlock[] {
  const out: HomeBlock[] = [];
  for (const id of v.order) {
    if (v.hidden.has(id)) continue;
    if (homePart(id)?.wide) { out.push({ kind: "wide", id }); continue; }
    let run = out[out.length - 1];
    if (run?.kind !== "lists") { run = { kind: "lists", left: [], right: [] }; out.push(run); }
    const turned = run.right.length > 0 || run.left[0] === "recent" || (id === "recent" && run.left.length > 0);
    (turned ? run.right : run.left).push(id);
  }
  return out;
}

/** The apps in the person's order: theirs first, then the others as they come. */
export const appsInOrder = <A extends { id: string }>(apps: readonly A[], first: readonly string[]): A[] => {
  const mine = first.flatMap((id) => apps.find((a) => a.id === id) ?? []);
  return [...mine, ...apps.filter((a) => !mine.includes(a))];
};
/** How many tiles before Library, for a grid of `cols`. Library takes the last place of the last row. */
export const appsShown = (show: AppsShow, cols: number, few: number): number =>
  show === "all" ? Number.POSITIVE_INFINITY : show === "few" || cols < 2 ? few : cols * (show === "one" ? 1 : 2) - 1;
