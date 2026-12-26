// One row, to read: every value in full, where its links lead by name, and which rows of other tables point at it.
import { Button, EmptyPanel, Icon, JsonView } from "@mini/kit";
import type { DbCell, DbColumn } from "@mini/types";
import { useEffect, useMemo, useState } from "preact/hooks";
import { explain } from "../files";
import { count, sizeWords } from "../logs/model";
import { isCut, isJson, type Look, lookOf, pictureUrl, show } from "./cells";
import { equals, oneOf } from "./links";
import type { DbSession, Pointing, RowPlace } from "./session";
import { listed } from "./words";

/** A text longer than this folds. */
const FOLD = 600;

export function RowPage({ s, place }: { s: DbSession; place: RowPlace }) {
  const table = s.named(place.table), data = place.data;
  if (place.error) return <EmptyPanel fill icon="db" title="This row can't be shown" body={explain(place.error)} action={{ label: "Back", onClick: () => s.back() }} />;
  if (!data) return <EmptyPanel fill kind="loading" title="Opening the row" />;
  const some = data.here.filter((p) => p.failed || p.total !== 0), none = data.here.filter((p) => !p.failed && p.total === 0);
  const key = table?.columns.filter((c) => c.key).map((c) => c.name) ?? [];
  return (
    <div class="db-page db-rowpage">
      <h2 class="db-title" tabIndex={-1}>{place.title}</h2>
      <p class="db-sub">A row of {place.table}</p>
      <div class="db-two">
        <dl class="db-fields">
          {data.columns.map((name, i) => {
            const column = table?.columns.find((c) => c.name === name) ?? { name, type: "" }, link = data.into.get(name);
            return (
              <div key={name} class="db-field">
                <dt title={column.type ? column.type.toLowerCase() : undefined}>{name}{key.includes(name) && <span class="db-key" title="Part of what tells this row from the others"><Icon name="key" size={11} /><span class="sr-only">, key</span></span>}</dt>
                <dd>{link ? <button type="button" class="db-link" onClick={() => s.follow(link.link, data.row[i] ?? null)}>
                  <span>{show(data.row[i] ?? null).text}</span>{link.name ? <b>{link.name}</b> : link.name === "" ? <i>no such row</i> : null}<span class="db-link-to">in {link.link.to}{link.link.guess ? ", a guess" : ""}</span><span class="db-link-go"><Icon name="right" size={13} /></span>
                </button> : <Value s={s} place={place} column={column} cell={data.row[i] ?? null} />}</dd>
              </div>
            );
          })}
        </dl>
        {(some.length > 0 || none.length > 0 || data.looking) && <section class="db-here" aria-label="Rows that point here">
          <h3>Points here</h3>
          {some.map((p) => <Here key={`${p.link.from} ${p.link.column}`} s={s} p={p} value={data.row[data.columns.findIndex((c) => c.toLowerCase() === p.link.key.toLowerCase())] ?? null} twice={data.here.filter((x) => x.link.from === p.link.from).length > 1} />)}
          {data.looking && !data.here.length ? <p class="db-sub" role="status">Looking in the other tables</p> : !some.length && !none.length ? <p class="db-sub">No other table points to {place.table}.</p>
            : none.length > 0 && <p class="db-sub">Nothing in {listed(none.map((p) => p.link.from))} points here.</p>}
        </section>}
      </div>
    </div>
  );
}

function Here({ s, p, value, twice }: { s: DbSession; p: Pointing; value: DbCell; twice: boolean }) {
  const all = () => { const where = equals(p.link.column, value); if (where) s.goRows(p.link.from, [where]); };
  const said = p.total === null ? `Rows of ${p.link.from}` : p.total === 1 ? `1 ${oneOf(p.link.from)}` : `${count(p.total)} ${p.link.from}`;
  return (
    <div class="db-pointing">
      <button type="button" class="db-pointing-all" onClick={all}><span class="db-pointing-go"><Icon name="link" size={13} /></span><b>{said}</b>{(twice || p.link.guess) && <span class="db-link-to">{twice ? `through ${p.link.column}` : ""}{twice && p.link.guess ? ", " : ""}{p.link.guess ? "a guess" : ""}</span>}<span class="db-pointing-go"><Icon name="right" size={13} /></span></button>
      {p.failed ? <p class="db-sub">These could not be counted.</p> : <div class="db-firsts">{p.first.map((f, i) => { const key = f.key; return key ? <button key={i} type="button" title={f.about ? `${f.name}, ${f.about}` : f.name} onClick={() => s.goRow(p.link.from, { key }, f.name)}>{f.name}{f.about && <span class="db-gist"> · {f.about}</span>}</button> : null; })}{(p.total ?? 0) > p.first.length && <span class="db-rest">and {count((p.total ?? 0) - p.first.length)} more</span>}</div>}
    </div>
  );
}

function Value({ s, place, column, cell }: { s: DbSession; place: RowPlace; column: Pick<DbColumn, "name" | "type">; cell: DbCell }) {
  // The other rows of a column are not here; its name and this one value say enough.
  const look: Look = useMemo(() => lookOf(column, [cell]), [column.name, column.type, cell]);
  const [full, setFull] = useState<{ text?: string; picture?: string; whole: boolean; size: number } | null>(null);
  const [open, setOpen] = useState(false), [failed, setFailed] = useState("");
  const key = place.data?.key, cut = isCut(cell), isPicture = cell !== null && typeof cell === "object" && "blob" in cell && !!cell.type;
  const asJson = cut && cell !== null && typeof cell === "object" && "text" in cell && /^\s*[[{]/.test(cell.text);
  const fetchIt = () => {
    if (!key) return;
    setFailed("");
    void s.cell(place.table, key, column.name).then((v) => {
      if ("text" in v) setFull({ text: v.text, whole: v.whole, size: v.size });
      else if ("data" in v && v.type) setFull({ picture: `data:${v.type};base64,${v.data}`, whole: v.whole, size: v.size });
    }).catch((e) => setFailed(explain(e)));
  };
  useEffect(() => { setFull(null); if (cut && ((isPicture && !pictureUrl(cell)) || asJson)) fetchIt(); }, [cell]);
  const text = full?.text ?? (typeof cell === "string" ? cell : null), picture = full?.picture ?? pictureUrl(cell);
  const json = useMemo(() => text !== null && isJson(text), [text]);
  if (picture) return <figure class="db-picture"><img src={picture} alt={`${column.name} of this row`} /><figcaption>{show(cell).text}</figcaption></figure>;
  if (json && text !== null) return <div class="db-json" style={{ height: Math.min(340, 110 + 28 * Math.min(9, text.split(/[,[{]/).length)) }}><JsonView text={text} label={column.name} /></div>;
  const said = show(cell, look, true);
  if (text !== null && text !== "") {
    const long = text.length > FOLD || text.split("\n").length > 12;
    return <div class="db-text"><span class={long && !open ? "db-clamp" : undefined}>{text}</span>{long && <button type="button" class="db-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show all of it"}</button>}{full && !full.whole && <p class="db-sub">The first 5 MB of {sizeWords(full.size)}.</p>}</div>;
  }
  return <div class={`db-text${said.tone ? ` ${said.tone}` : ""}`}><span>{said.text}</span>
    {said.kept && look.is !== "text" && <span class="db-kept">kept as {said.kept}</span>}
    {cut && key && !isPicture && cell !== null && typeof cell === "object" && "text" in cell && <Button size="sm" kind="ghost" onClick={() => { setOpen(true); fetchIt(); }}>Show all {sizeWords(cell.size)}</Button>}
    {failed && <p class="db-bad" role="alert">{failed}</p>}
  </div>;
}
