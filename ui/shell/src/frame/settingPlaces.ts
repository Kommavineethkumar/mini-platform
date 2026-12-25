// The command bar finds a setting by its own name or an everyday word for it ("sign out", "recovery key") and opens Settings on
// its row, as the search in Settings does (pages/settings/search.ts). Two rows at most, only once three letters are typed, and
// only when every word typed starts a word of that name. The settings the bar can change by itself (palette/settingRows.ts) and
// the ones that have a command have their own rows, so they are left to those; experiments are labsPalette.ts.
import { PERSONAL_ACCOUNT_ID } from "@mini/types/workspace";
import { rowHere } from "../state/desktopWords";
import { labCairn } from "../state/labs";
import type { PaletteItem } from "../state/rank";
import { contexts } from "../state/store";
import { sectionEntries, sectionNames } from "../pages/settings/nav";
import { ROW_NAMES } from "../pages/settings/rowNames";
import { noSettingFor, searchSettings } from "../pages/settings/search";
import { SETTINGS } from "./palette/settingRows";

export const PLACE_ROWS_MAX = 2;
/** Rows a command of the bar already opens (regionCommands.ts, backupCommands.ts, slowMomentCommands.ts), and the Vault app's items. */
const HAVE_ROW: ReadonlySet<string> = new Set(["region", "region-clock", "region-week", "backup-make", "backup-restore", "slow-moment", "vault-items", ...SETTINGS.map((e) => e.at.row)]);
/** Only there once somebody is signed in to an organisation. */
const SIGNED_IN: ReadonlySet<string> = new Set(["account-leave", "account-password", "account-sessions", "account-status", "account"]);
/** Words that say what to do with a setting and not which one ("change my password"). */
const ASKING = /^(?:(?:change|set|my|the|a)\s+)+(?=\S)/;
const wordsOf = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export function settingPlaceItems(query: string): PaletteItem[] {
  const q = query.trim().toLowerCase().replace(ASKING, "");
  if (q.length < 3) return [];
  const words = wordsOf(q), signedIn = !!contexts.value?.accounts.some((a) => a.id !== PERSONAL_ACCOUNT_ID);
  if (!words.length) return [];
  const sections = sectionEntries({ cairn: labCairn.value }).filter((e) => e.section !== "labs").map((e) => ({ value: e.section as string, label: e.path, icon: e.icon }));
  // Mini has none: said here, where it was looked for, and not only once Settings is open.
  const none = noSettingFor(sections, q);
  if (none && /^Mini has no \w+ setting/.test(none.say)) {
    const at = none.say.indexOf(". ");
    return [{ id: `nosetting:${q}`, kind: "setting", title: at < 0 ? none.say : none.say.slice(0, at), sub: at < 0 ? undefined : none.say.slice(at + 2), keywords: [query.trim()], icon: "info", data: { route: "settings/general" } }];
  }
  const out: PaletteItem[] = [], seen = new Set<string>();
  for (const h of searchSettings(sections, q)) {
    // The best answer is only there for somebody signed in: what else shares the word ("Sign out" of a service) is not what was meant.
    if (h.row && SIGNED_IN.has(h.row) && !signedIn) break;
    if (!h.match || !h.row || seen.has(h.row) || HAVE_ROW.has(h.row) || !rowHere(h.value, h.row)) continue;
    const title = ROW_NAMES[h.row] ?? h.match, starts = [...wordsOf(h.match), ...wordsOf(title)];
    if (!words.every((w) => starts.some((s) => s.startsWith(w)))) continue;
    // The section itself is called that, and has a row of its own.
    if (sectionNames(h.value).some((n) => { const own = wordsOf(n); return words.every((w) => own.some((s) => s.startsWith(w))); })) continue;
    seen.add(h.row);
    out.push({ id: `place:${h.value}/${h.row}`, kind: "setting", title, sub: `Settings › ${h.label}`, keywords: [query.trim(), h.match], icon: h.icon, data: { route: `settings/${h.value}`, row: h.row } });
    if (out.length === PLACE_ROWS_MAX) break;
  }
  return out;
}
