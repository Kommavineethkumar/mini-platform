// An article drawn from typed blocks. Every string a site sent becomes a text node here; nothing it wrote is ever read as markup.
import type { ComponentChildren, JSX } from "preact";
import { memo } from "preact/compat";
import { useMemo } from "preact/hooks";
import { openAddress, webAddress } from "../api";
import type { Block, Span } from "../core/types";
import { pieces, type List, type Piece } from "./lists";
import { Picture } from "./Picture";

function Link({ to, children }: { to: string; children: ComponentChildren }) {
  const href = webAddress(to);
  if (!href) return <>{children}</>;
  return <a href={href} title={href} rel="noreferrer" onClick={(e) => { e.preventDefault(); void openAddress(href).catch(() => { /* the shell says why */ }); }}>{children}</a>;
}
function Words({ spans }: { spans: Span[] }) {
  return <>{spans.map((s, i) => {
    let node: ComponentChildren = s.text;
    if (s.code) node = <code>{node}</code>;
    if (s.i) node = <em>{node}</em>;
    if (s.b) node = <strong>{node}</strong>;
    return s.a ? <Link key={i} to={s.a}>{node}</Link> : <span key={i}>{node}</span>;
  })}</>;
}
function ListView({ list }: { list: List }): JSX.Element {
  const Tag = list.ordered ? "ol" : "ul";
  return <Tag>{list.items.map((it, i) => <li key={i} value={it.n} dir="auto"><Words spans={it.spans} />{it.inside.map((l, k) => <ListView key={k} list={l} />)}</li>)}</Tag>;
}
function TableView({ head, rows }: { head: boolean; rows: string[][] }) {
  const [first, ...rest] = rows, body = head ? rest : rows;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a table wider than the page scrolls inside itself, so the keyboard needs to reach it
    <section class="wide" aria-label="Table" tabIndex={0}>
      <table>
        {head && first && <thead><tr>{first.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>}
        <tbody>{body.map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody>
      </table>
    </section>
  );
}
function One({ piece: b, pageId }: { piece: Piece; pageId?: string }): JSX.Element {
  switch (b.t) {
    // The article's title is the level 1 heading, so a site's own levels 2 to 4 follow it as they are.
    case "h": { const Tag = `h${b.level}` as "h2" | "h3" | "h4"; return <Tag dir="auto"><Words spans={b.spans} /></Tag>; }
    case "p": return <p dir="auto"><Words spans={b.spans} /></p>;
    case "quote": return <blockquote dir="auto"><Words spans={b.spans} /></blockquote>;
    case "list": return <ListView list={b.list} />;
    // biome-ignore lint/a11y/noNoninteractiveTabindex: long lines scroll inside the box, so the keyboard needs to reach it
    case "code": return <pre tabIndex={0}><code>{b.text}</code></pre>;
    case "table": return <TableView head={b.head} rows={b.rows} />;
    case "img": return <Picture block={b} pageId={pageId} />;
    case "rule": return <hr />;
  }
}

export const Blocks = memo(function Blocks({ blocks, pageId }: { blocks: Block[]; pageId?: string }) {
  const all = useMemo(() => pieces(blocks), [blocks]);
  return <>{all.map((b, i) => <One key={i} piece={b} pageId={pageId} />)}</>;
});
