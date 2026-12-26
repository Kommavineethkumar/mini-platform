// The way from the short start screen to the library and the reading log: two quiet buttons under Continue reading, there once there is
// something behind them. Small, so that it loads with the start screen; the screens themselves come with the first press.
import { Button } from "@mini/kit";
import { localDay } from "@mini/sdk/days";
import { dayRead, spentWords } from "../log/model";
import { pdfs } from "./model";
import type { LibraryApi } from "./useLibrary";
import "./ways.css";

export function LibraryWays({ lib }: { lib: LibraryApi }) {
  if (!lib.ready || (!lib.entries.length && !lib.collections.length)) return null;
  const today = lib.log.size ? dayRead(lib.log, localDay(Date.now()), lib.resolve).ms : 0;
  return (
    <nav class="lib-ways" aria-label="Your reading">
      <Button kind="ghost" size="sm" icon="book" onClick={() => lib.go("library")}>Library · {pdfs(lib.entries.length)}</Button>
      {lib.log.size > 0 && <Button kind="ghost" size="sm" icon="chart" onClick={() => lib.go("log")}>Reading log{today >= 60_000 ? ` · ${spentWords(today)} today` : ""}</Button>}
    </nav>
  );
}
