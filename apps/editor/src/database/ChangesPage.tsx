// What changed in the database between Start and Stop: the rows that came, went and are different now, table by table. In a
// changed row only what is different shows, the old value and the new one.
import { Button, EmptyPanel, Icon } from "@mini/kit";
import type { DbCell, DbRowChange, DbTableChange } from "@mini/types";
import { useMemo, useState } from "preact/hooks";
import { explain } from "../files";
import { count, plural } from "../logs/model";
import { type Look, lookOf, show } from "./cells";
import { nameColumns, oneOf } from "./links";
import type { DbSession } from "./session";
import { changeKey, changeWords, headline, listed, notCompared, untold } from "./words";

const FIRST = 8;
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const clockOf = (ms: number): string => clock.format(ms);
/** "for 40 s", "for 3 min". */
const lasted = (ms: number): string => { const s = Math.max(1, Math.round(ms / 1000)); return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`; };

export function ChangesPage({ s, onCopy }: { s: DbSession; onCopy: () => void }) {
  const w = s.watch;
  if (w.is === "comparing") return <EmptyPanel fill kind="loading" title="Comparing every table" body="Rows are matched by their keys, before and after." />;
  if (w.is === "failed") return <EmptyPanel fill kind="error" title="The two states could not be compared" body={explain(w.error)} action={{ label: "Start again", onClick: () => void s.startWatching() }} />;
  if (w.is !== "done") return <EmptyPanel fill icon="history" title="See what your program changes" body="Press Start, do something in the program that uses this database, then press Stop. Every row that was added, changed or removed is listed here." action={{ label: "Start", onClick: () => void s.startWatching() }} />;
  const { changes, from, to } = w;
  if (!changes.tables.length) return <EmptyPanel fill icon="check" title="Nothing changed" body={`Every table is as it was at ${clockOf(from)}. Some programs save only after a while, or when they close.`} action={{ label: "Watch again", onClick: () => void s.startWatching() }} />;
  return (
    <div class="db-page">
      <div class="db-result-head">
        <div><h2 class="db-title" role="status" tabIndex={-1}>{headline(changes)}</h2><p class="db-sub num">From {clockOf(from)} to {clockOf(to)}, {lasted(to - from)}</p></div>
        <Button size="sm" kind="ghost" icon="copy" onClick={onCopy}>Copy as text</Button>
        <Button size="sm" kind="primary" onClick={() => void s.startWatching()}>Watch again</Button>
      </div>
      {changes.tables.map((t) => <TableChange key={t.name} s={s} t={t} />)}
      {changes.same.length > 0 && <p class="db-same"><Icon name="check" size={13} />{changes.same.length <= 4 ? `${listed(changes.same)} ${changes.same.length === 1 ? "is" : "are"} as before` : `${plural(changes.same.length, "other table")} are as before`}</p>}
    </div>
  );
}

function TableChange({ s, t }: { s: DbSession; t: DbTableChange }) {
  const [all, setAll] = useState(false);
  const rows = t.rows ?? [], columns = t.columns ?? [], shown = all ? rows : rows.slice(0, FIRST);
  const looks = useMemo(() => { const table = s.named(t.name); return columns.map((n, i) => lookOf(table?.columns.find((c) => c.name === n) ?? { name: n, type: "" }, rows.flatMap((r) => [r.before?.[i] ?? null, r.after?.[i] ?? null]))); }, [t]);
  const known = !!s.named(t.name);
  const open = (r: DbRowChange) => s.goRow(t.name, r.change === "removed" || !known ? { row: r.after ?? r.before ?? [] } : { key: r.key });
  return (
    <section class="db-change" aria-label={`${t.name}, ${changeWords(t)}`}>
      <h3><button type="button" disabled={!known} onClick={() => s.goTable(t.name)}>{t.name}</button><Counts t={t} /></h3>
      {(t.status === "tooLarge" || t.status === "unreadable") && <p class="db-sub">{notCompared(t)}</p>}
      {(!!t.columnsAdded?.length || !!t.columnsRemoved?.length) && t.status === "changed" && <p class="db-sub">{[t.columnsAdded?.length ? `New ${t.columnsAdded.length === 1 ? "column" : "columns"}: ${t.columnsAdded.join(", ")}` : "", t.columnsRemoved?.length ? `No longer there: ${t.columnsRemoved.join(", ")}` : ""].filter(Boolean).join(". ")}</p>}
      {shown.length > 0 && <ul>{shown.map((r) => <li key={`${r.change} ${JSON.stringify(r.key)}`}><button type="button" class={`db-ch ${r.change}`} onClick={() => open(r)}><Row t={t} r={r} columns={columns} looks={looks} /></button></li>)}</ul>}
      {rows.length > FIRST && <button type="button" class="db-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${count(rows.length - FIRST)} more`}</button>}
      {all && untold(t) > 0 || (rows.length <= FIRST && untold(t) > 0) ? <p class="db-sub">And {plural(untold(t), "more row")}, not listed.</p> : null}
      {t.by === "rowNumber" && rows.length > 0 && <p class="db-sub">This table has no key, so its rows were matched by their number.</p>}
    </section>
  );
}

function Counts({ t }: { t: DbTableChange }) {
  const words = changeWords(t), plain = t.status !== "changed" || !(t.added || t.changed || t.removed);
  return <span class="db-counts num" title={words}>{plain && <span>{words}</span>}{!plain && <><span class="sr-only">{words}</span>
    <span aria-hidden="true">{!!t.added && <span class="added">+{count(t.added)}</span>}{!!t.changed && <span class="changed">~{count(t.changed)}</span>}{!!t.removed && <span class="removed">−{count(t.removed)}</span>}</span></>}</span>;
}

const SIGNS = { added: "+", changed: "~", removed: "−" } as const, WORDS = { added: "Added", changed: "Changed", removed: "Removed" } as const;
function Row({ t, r, columns, looks }: { t: DbTableChange; r: DbRowChange; columns: readonly string[]; looks: readonly Look[] }) {
  const at = r.after ?? r.before ?? [], names = nameColumns(columns), cells = r.cells ?? [];
  const text = (v: DbCell | undefined, i: number) => { const x = show(v ?? null, looks[i]); return <span class={x.tone === "none" ? "none" : undefined}>{x.tone === "none" ? "no value" : x.text.slice(0, 160)}</span>; };
  // Its name goes with the key, unless the name is what changed.
  const name = names.length && names.every((i) => !cells.includes(i)) ? names.map((i) => show(at[i] ?? null).text).join(" ").slice(0, 60) : "";
  // Of a whole row, what is there: not its key again, nor the name.
  const key = changeKey(r), rest = columns.map((_, i) => i).filter((i) => at[i] !== null && at[i] !== undefined && !names.includes(i) && show(at[i] ?? null).text !== key).slice(0, 6);
  return (
    <>
      <span class="db-sign" aria-hidden="true">{SIGNS[r.change]}</span><span class="sr-only">{WORDS[r.change]} {oneOf(t.name)} </span>
      <span class="db-who"><span class="num">{t.by === "rowNumber" ? `row ${key}` : key}</span>{name && name !== key && <b>{name}</b>}</span>
      <span class="db-what">{r.change === "changed"
        ? cells.map((i) => <span key={i} class="db-was"><span class="db-col">{columns[i]}</span><del>{text(r.before?.[i], i)}</del><span aria-hidden="true">→</span><span class="sr-only"> is now </span><ins>{text(r.after?.[i], i)}</ins></span>)
        : rest.map((i) => <span key={i} class="db-had"><span class="db-col">{columns[i]}</span>{text(at[i], i)}</span>)}</span>
    </>
  );
}
