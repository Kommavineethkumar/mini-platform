// Keys for the launcher's rows (Settings › Shortcuts, group "Launcher"): a chord bound to `row:<launcher row id>` opens the
// launcher and presses that row. Which rows are listed there, and by what name. Pure.
import type { LauncherSettings } from "@mini/types/launcherSettings";
import type { CatalogEntry, Overrides } from "../../state/shortcutsModel";
import { pinName } from "../palette/pins";

export const ROW_KEY = "row:";
export const LAUNCHER_GROUP = "Command bar";

/** What a key for `row` is bound to. A command and an app keep the name they already have in the list, so neither has two keys. */
export function cmdForRow(row: string, has: (cmd: string) => boolean): string {
  const own = row.startsWith("command:") ? row.slice(8) : row.startsWith("app:") ? `open:${row.slice(4)}` : null;
  return own && has(own) ? own : `${ROW_KEY}${row}`;
}

/**
 * The launcher's rows as actions that can have a key: the person's own commands, the rows with an alias, a pin or already a key,
 * and those they asked a key for (`asked`). Rows the list has anyway (`base`) are left out. `titles`: the launcher's names by id.
 */
export function rowEntries(s: LauncherSettings, overrides: Overrides, asked: readonly string[], base: readonly CatalogEntry[], titles: ReadonlyMap<string, string>): CatalogEntry[] {
  const have = new Set(base.map((e) => e.cmd));
  const own = new Map(s.commands.map((c) => [`own:${c.id}`, c.title]));
  const bound = Object.keys(overrides).filter((c) => c.startsWith(ROW_KEY)).map((c) => c.slice(ROW_KEY.length));
  const rows = new Set([...asked, ...own.keys(), ...Object.keys(s.aliases), ...s.pins, ...bound]);
  return [...rows].flatMap((row): CatalogEntry[] => {
    const cmd = cmdForRow(row, (c) => have.has(c));
    if (!cmd.startsWith(ROW_KEY)) return [];
    const { name, listed } = pinName(row, titles), alias = s.aliases[row];
    return [{ cmd, title: own.get(row) ?? name, sub: alias ? `Your word: ${alias}` : titles.size && !listed && !own.has(row) ? "Not in the command bar right now" : undefined, keywords: ["launcher", "alias", "word", row], group: LAUNCHER_GROUP, target: { kind: "window" } }];
  });
}
