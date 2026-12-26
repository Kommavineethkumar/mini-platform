// The two quiet steps under a table in Reader mode: take its cells to a spreadsheet, or keep it in Notes with the page it is from.
// Saving opens Notes' own sheet (the one the highlights use) and keeps nothing until the person presses Save there. A private
// tab offers the copy only.
import type { MutableRef } from "preact/hooks";
import { Button } from "@mini/kit";
import { sourceUrl } from "@mini/sdk";
import { copyRich } from "../clipboardRich";
import { citedHighlightsOf } from "../core/kinCited";
import { tableHtml, tableMarkdown, tableText, type Rows } from "../core/readerTables";
import { quietToast } from "../live";
import { highlightsToNotes, NOTES_SHEET_MAX, type RailTab } from "./Highlights";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function ReaderTableActions({ rows, head, page, tab }: { rows: Rows; head: boolean; page: { url: string; title: string }; tab: MutableRef<RailTab | undefined> }) {
  const copy = async () => {
    const ok = await copyRich({ text: tableText(rows), html: tableHtml(rows, head) });
    quietToast(ok ? `Table copied, ${count(rows.length, "row")}` : "Couldn't copy the table. Select its cells and copy them instead.");
  };
  const save = () => {
    const now = tab.current, { markdown, cut } = tableMarkdown(rows, head, NOTES_SHEET_MAX);
    if (highlightsToNotes({
      title: page.title, markdown, url: sourceUrl(page.url) ?? page.url, private: !!now?.private,
      kin: citedHighlightsOf(now?.url ? { ...now, url: now.url } : undefined, page.url, now?.private),
    }) && cut) quietToast(`Notes got the start of this table. ${count(cut, "row")} didn't fit.`);
  };
  return (
    <div class="reader-table-acts">
      <Button size="sm" kind="ghost" icon="copy" onClick={() => void copy()}>Copy table</Button>
      {!tab.current?.private && <Button size="sm" kind="ghost" icon="note" onClick={save}>Save table to Notes</Button>}
    </div>
  );
}
