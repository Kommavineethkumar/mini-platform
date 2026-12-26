// Rows that take what was typed, whatever it is (CONTRACT § 2 "Launcher commands", `fallback`): an app's commands that say so,
// the person's own commands with `{input}`, and "Look in Books for …" for the apps that are not asked by themselves
// (appThings.ts). They stand near the end of the list, before Mini's own rows for any words. Pure.
import type { ActionInfo } from "@mini/types";
import type { PaletteItem, UsageCounts } from "../../state/rank";
import { CROSS_MIN_CHARS } from "../../state/crossSearch";
import { shortSelection, unquoted } from "../palette/barRows";
import type { AppSearch } from "./appThings";
import { aliasMatch, launchOf, ownHasInput, type LaunchData } from "./rows";

/** The most of these rows; those used most stay. */
export const TYPED_MAX = 6;
/** `action` and `input`: what a command that runs an action runs, for its preview. */
export type TypedData = { text: string; action?: ActionInfo; input?: Record<string, unknown> } & ({ launch: LaunchData } | { look: AppSearch });
export const typedOf = (it: PaletteItem | undefined): TypedData | null => (it?.kind === "typed" ? (it.data as TypedData) : null);

const takesTyped = (d: LaunchData): boolean => (d.from === "button" ? false : d.from === "own" ? ownHasInput(d.own) : d.command.fallback === true && !!d.command.arguments?.length);

/** `rows`: every row the launcher may list now. `listed`: those it lists for `query` anyway, which are not offered twice. */
export function typedRows({ query, rows, listed, aliases, searches, actions, usage }: {
  query: string; rows: readonly PaletteItem[]; listed: readonly PaletteItem[]; aliases: Readonly<Record<string, string>>;
  searches: readonly AppSearch[]; actions: readonly ActionInfo[]; usage?: UsageCounts;
}): PaletteItem[] {
  const text = query.trim();
  if (!text) return [];
  const there = new Set(listed.map((i) => i.id)), alias = aliasMatch(rows, aliases, text)?.item.id;
  const short = shortSelection(unquoted(text), 40), out: { row: PaletteItem; used: number }[] = [];
  const used = (action: string | undefined, row = "") => Math.max(action ? usage?.get(`action:${action}`) ?? 0 : 0, usage?.get(row) ?? 0);
  for (const it of rows) {
    const launch = launchOf(it);
    if (!launch || !takesTyped(launch) || there.has(it.id) || it.id === alias) continue;
    const c = launch.from === "app" ? launch.command : null;
    const action = c?.mode === "run" && launch.from === "app" ? actions.find((a) => a.appId === launch.appId && a.id === c.action) : undefined;
    out.push({ used: used(c?.action, it.id), row: { ...it, id: `typed:${it.id}`, kind: "typed", title: `${it.title}: “${short}”`, keywords: undefined, data: { text, launch, ...(action ? { action, input: { ...c?.input, [c!.arguments![0].name]: text } } : {}) } satisfies TypedData } });
  }
  if (text.length >= CROSS_MIN_CHARS) for (const s of searches) {
    if (!s.asked) out.push({ used: used(s.action), row: { id: `typed:look:${s.appId}`, kind: "typed", title: `Look in ${s.label} for “${short}”`, sub: `Sends what you typed to ${s.appName}`, icon: "search", data: { text, look: s } satisfies TypedData } });
  }
  return out.sort((a, b) => b.used - a.used).slice(0, TYPED_MAX).map((x) => x.row);
}
