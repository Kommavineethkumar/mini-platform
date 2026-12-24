// A query of one's own, for those who know SQL. It only reads: the host refuses everything else.
import { Button, EmptyPanel, formatShortcut, Icon } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { explain } from "../files";
import { count, plural } from "../logs/model";
import { type GridAt, RowsGrid } from "./RowsGrid";
import type { DbSession } from "./session";
import { quoteName } from "./links";

const RUN = "Mod+Enter";
export function QueryPage({ s, onCopy, onCopyRow }: { s: DbSession; onCopy: (as: "csv" | "json") => void; onCopyRow: (row: number) => void }) {
  const q = s.query, area = useRef<HTMLTextAreaElement>(null), [, draw] = useState(0);
  const at = useMemo<GridAt>(() => ({ top: 0, left: 0, row: -1, col: 0 }), [q.pages]);
  const names = q.pages?.columns.join("\0") ?? "", columns = useMemo(() => (names ? names.split("\0").map((name) => ({ name, type: "" })) : []), [names]);
  useEffect(() => { area.current?.focus(); }, []);
  // The place of the mistake is selected, so that typing goes there.
  useEffect(() => { const e = q.error, el = area.current; if (!e || e.at === null || !el) return; const word = /^[\w."]+|^\S/.exec(q.text.slice(e.at))?.[0] ?? ""; el.focus(); el.setSelectionRange(e.at, e.at + word.length); }, [q.error]);
  const first = s.tables?.tables.find((t) => t.kind === "table" && t.rows && !t.name.startsWith("sqlite_"));
  const wrong = q.error && q.error.at !== null ? q.text.slice(0, q.error.at).split("\n") : null, line = wrong ? q.text.split("\n")[wrong.length - 1] ?? "" : "", col = wrong?.at(-1)?.length ?? 0;
  const rows = q.pages?.length ?? 0;
  return (
    <div class="db-query">
      <div class="db-ask">
        <label class="sr-only" for="db-sql">Your query</label>
        <textarea id="db-sql" ref={area} rows={Math.min(10, Math.max(3, q.text.split("\n").length + 1))} value={q.text} placeholder={first ? `SELECT * FROM ${/^\w+$/.test(first.name) ? first.name : quoteName(first.name)} LIMIT 20` : "SELECT 1"} spellcheck={false} autocomplete="off" autocapitalize="off" aria-invalid={q.error ? "true" : undefined} aria-describedby={q.error ? "db-sql-bad" : undefined}
          onInput={(e) => { q.text = e.currentTarget.value; draw((n) => n + 1); }}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); e.stopPropagation(); void s.run(); } }} />
        {q.error && <div class="db-wrong" id="db-sql-bad" role="alert">
          {wrong && <pre aria-hidden="true">{line.slice(Math.max(0, col - 60), col + 60)}{"\n"}{" ".repeat(Math.min(60, col))}^</pre>}
          <span class="db-wrong-t"><Icon name="warn" size={13} />{q.error.message}</span></div>}
        <div class="db-ask-foot">
          <Button size="sm" kind="primary" disabled={!q.text.trim() || q.running} busy={q.running} title={`Run (${formatShortcut(RUN)})`} onClick={() => void s.run()}>{q.running ? "Running" : "Run"}</Button>
          <span class="db-sub num" role="status">{q.running ? "" : q.pages ? `${q.pages.total === null ? "More than 100 rows" : plural(rows, "row")}, ${count(q.ms)} ms` : "It only reads the file."}</span>
          <span class="db-grow" />
          {q.pages && rows > 0 && <><Button size="sm" kind="ghost" icon="copy" onClick={() => onCopy("csv")}>Copy as CSV</Button><Button size="sm" kind="ghost" onClick={() => onCopy("json")}>Copy as JSON</Button></>}
        </div>
      </div>
      {!q.pages ? !q.error && <EmptyPanel fill icon="db" title="Write a SELECT" body={`${formatShortcut(RUN)} runs it. Mini only reads the file, so a query cannot change anything.`} />
        : q.pages.error ? <EmptyPanel fill kind="error" title="This query did not work" body={explain(q.pages.error)} />
        : q.pages.ready && !rows ? <EmptyPanel fill icon="search" title="No rows" body="The query works, and nothing fits it." />
        : <RowsGrid pages={q.pages} columns={columns} label="Rows of your query" at={at} onAt={() => draw((n) => n + 1)} onCopy={() => onCopyRow(at.row)} />}
    </div>
  );
}
