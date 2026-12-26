// Whether a part's rows (partRegistry.ts) are ones Settings has. Apart from the registry because it reads Settings search's whole table,
// which the main window must not load at start-up (frame/commandsLoader.ui.test.ts).
import { ROW_IDS } from "../../pages/settings/search";

/** Whether a (section, row) pair is one Settings search opens and lights (a value of `ROW_IDS[section]`). */
export function rowResolves(section: string, row: string): boolean {
  const rows = ROW_IDS[section];
  return !!rows && Object.values(rows).includes(row);
}
