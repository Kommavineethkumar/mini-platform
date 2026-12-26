// All PDFs (Labs, `labsStudy`): every excerpt of the workspace in the Study panel, grouped by PDF, with a search over the
// passages and the person's own words. Pressing one opens its PDF at the passage. Ticking some, or all that were found, sends
// them on as one set; a project's list also goes whole, as one note or copied. What it lists and picks is useAllStudies.ts; what it sends, share.ts.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, MenuItem, MenuSep } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import { START_TABLE } from "@mini/sdk/readingTable";
import { focusLost } from "../keepFocus";
import { onRowKey } from "../labs/PanelShell";
import { SearchField } from "../SearchField";
import { pickKey, type PdfExcerpts } from "./library";
import type { Excerpt } from "./model";
import { MoreMenu } from "./MoreMenu";
import { marksTitle } from "../shelf/marks";
import { excerptWords, shareDoc } from "./share";
import { keysOf, type AllApi } from "./useAllStudies";
import type { ShareApi } from "./useShare";

/** Rows drawn at first, and with each "Show more": years of reading must not make the panel slow to open. */
export const ROWS_SHOWN = 100;

const start = (s: string): string => (s.length > 60 ? `${s.slice(0, 59).trimEnd()}…` : s);

export function AllExcerpts({ all }: { all: AllApi }) {
  const [shown, setShown] = useState({ query: "", rows: ROWS_SHOWN });
  const most = shown.query === all.query ? shown.rows : ROWS_SHOWN;
  const total = all.found.reduce((n, d) => n + d.excerpts.length, 0);
  // "Show more" adds its rows above itself: the keyboard goes on at the first of them.
  const box = useRef<HTMLDivElement>(null);
  const next = useRef<number>();
  useLayoutEffect(() => {
    const at = next.current;
    next.current = undefined;
    const row = at === undefined ? undefined : box.current?.querySelectorAll(".study-row")[at];
    (row?.querySelector<HTMLElement>("[data-row]") ?? row?.querySelector("input"))?.focus();
  }, [most]);
  let room = most;
  const groups = all.found.map((d) => { const rows = d.excerpts.slice(0, Math.max(0, room)); room -= rows.length; return { d, rows }; }).filter((g) => g.rows.length > 0);
  return (
    <>
      <SearchField label="Search your excerpts" placeholder="Search excerpts and your words" value={all.query} onInput={all.setQuery} />
      <p class="study-found" role="status">{all.query.trim() ? (total ? `${excerptWords(total)} found` : "No excerpt has these words.") : ""}</p>
      <div ref={box} style={{ display: "contents" }}>{groups.map(({ d, rows }) => <PdfGroup key={d.path} d={d} rows={rows} all={all} />)}</div>
      {total > most && <Button size="sm" onClick={(e) => { if (e.currentTarget === document.activeElement) next.current = most; setShown({ query: all.query, rows: most + ROWS_SHOWN }); }}>Show {Math.min(ROWS_SHOWN, total - most)} more</Button>}
    </>
  );
}

function PdfGroup({ d, rows, all }: { d: PdfExcerpts; rows: readonly Excerpt[]; all: AllApi }) {
  const gone = all.missing.has(d.path);
  return (
    <section class="study-pdf" aria-label={d.title}>
      <h3 class="study-pdf-name" title={d.path}>{d.title}</h3>
      {gone && <div class="study-gone">
        <p>This PDF is not in your folder any more. It may have been moved or renamed. Its excerpts are kept, and you can still copy or send them.</p>
        <Button size="sm" icon="search" label={`Find it: ${d.title}`} onClick={() => all.find(d.path)}>Find it</Button>
      </div>}
      <ul class="study-rows" onKeyDown={onRowKey}>
        {rows.map((e) => {
          const key = pickKey(d.path, e.id), here = all.at.path === d.path && all.at.id === e.id;
          const words = <><span class="study-row-quote">{e.quote}</span>{e.note && <span class="study-row-own">{e.note}</span>}<span class="labs-page">p. {e.page}</span></>;
          return (
            <li key={e.id} class="study-row" data-hue={e.hue}>
              <Checkbox checked={all.picked.has(key)} onChange={(on) => all.pick([key], on)} label={<span class="sr">Select “{start(e.quote)}”, page {e.page}</span>} />
              {gone ? <div class="labs-row study-row-go">{words}</div>
                : <button type="button" class="labs-row study-row-go" data-row="" aria-current={here ? "true" : undefined} title="Open the PDF at this passage" onClick={() => void all.go(d.path, e)}>{words}</button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The foot of the list: select, then one clear thing to do with what is selected. */
export function AllFoot({ all, share }: { all: AllApi; share: ShareApi }) {
  const found = keysOf(all.found), n = all.chosen.reduce((c, d) => c + d.excerpts.length, 0);
  const docs = () => all.chosen.map((d) => shareDoc(d, d.excerpts));
  const whole = () => (all.project?.docs ?? []).map((d) => shareDoc(d, d.excerpts));
  // The foot changes with the first and the last one picked, and takes the button that was pressed with it.
  const foot = useRef<HTMLDivElement>(null), had = useRef(n > 0), cleared = useRef(false); // from the menu, whose own button goes too
  useLayoutEffect(() => { if (had.current !== n > 0 && (cleared.current || focusLost())) foot.current?.querySelector("button")?.focus({ preventScroll: true }); had.current = n > 0; cleared.current = false; }, [n > 0]);
  if (!found.length && !n) return null;
  const rest = found.some((k) => !all.picked.has(k));
  const selectAll = `Select all ${found.length}${all.query.trim() ? " found" : ""}`;
  return (
    <div ref={foot} class="study-foot">
      {n === 0 && all.project && !all.query.trim() ? <>
        <Button size="sm" kind="primary" icon="note" title="Opens Notes with a new note to save" onClick={() => share.toNotes(whole(), marksTitle(all.project?.name ?? ""))}>Save all to Notes</Button>
        <Button size="sm" icon="copy" onClick={() => share.copy(whole())}>Copy all</Button>
        <MoreMenu label="More for these excerpts" up>{(close) => <MenuItem icon="check" onClick={() => { close(); all.pick(found, true); }}>{selectAll}</MenuItem>}</MoreMenu>
      </> : n === 0 ? <Button size="sm" onClick={() => all.pick(found, true)}>{selectAll}</Button> : <>
        <Button size="sm" kind="primary" icon="note" onClick={() => share.toNotes(docs())}>Send to Notes</Button>
        <MoreMenu label="More for the selected excerpts" up>{(close) => <>
          <MenuItem icon="agent" onClick={() => { close(); share.ask(docs()); }}>Ask the Agent about these</MenuItem>
          <MenuItem icon="grid" onClick={() => { close(); share.toBoard(docs()); }}>Put on a board</MenuItem>
          {share.table && all.chosen.length > 1 && <MenuItem icon="layers" onClick={() => { close(); share.table?.(docs()); }}>{START_TABLE}</MenuItem>}
          {share.session && <MenuItem icon="users" onClick={() => { close(); share.session?.(docs()); }}>Talk about these in a session</MenuItem>}
          <MenuItem icon="copy" onClick={() => { close(); share.copy(docs()); }}>Copy excerpts</MenuItem>
          <MenuItem icon="download" onClick={() => { close(); share.save(docs()); }}>Save as a file</MenuItem>
          <MenuItem icon="columns" onClick={() => { close(); share.saveTable(docs()); }}>Save as a CSV file</MenuItem>
          <MenuItem icon="send" onClick={() => { close(); share.send(docs()); }}>{SEND_TO}</MenuItem>
          <MenuSep />
          {rest && <MenuItem icon="check" onClick={() => { close(); all.pick(found, true); }}>{selectAll}</MenuItem>}
          <MenuItem icon="x" onClick={() => { cleared.current = true; close(); all.pick([...all.picked], false); }}>Clear the selection</MenuItem>
        </>}</MoreMenu>
        <span class="study-room">{n} selected</span>
      </>}
    </div>
  );
}
