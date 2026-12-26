// An organisation page as it reads: the note's Markdown drawn as headings, lists, quotes, code, tables and links. Nothing is
// ever set as HTML, and a link is one only when it goes to the web or to mail (@mini/deck/markdown reads it).
import type { ComponentChildren } from "preact";
import { markdownBlocks } from "@mini/deck/markdown";
import type { Paragraph } from "@mini/deck";

const wordsOf = (p: Paragraph): string => p.runs.map((r) => r.text).join("");

/** Marks the team's own words in a run of plain text (useTeamWords). */
export type Mark = (text: string) => ComponentChildren;

function Words({ of, mark }: { of: Paragraph["runs"]; mark?: Mark }) {
  return <>{of.map((r, i) => {
    let out: ComponentChildren = mark && !r.mono && !r.href ? mark(r.text) : r.text;
    if (r.mono) out = <code>{out}</code>;
    if (r.italic) out = <em>{out}</em>;
    if (r.bold) out = <strong>{out}</strong>;
    return r.href ? <a key={i} href={r.href} target="_blank" rel="noopener noreferrer">{out}</a> : <span key={i}>{out}</span>;
  })}</>;
}

/** A list, with its deeper lists inside the item they belong to. */
function List({ items, mark }: { items: Paragraph[]; mark?: Mark }) {
  const top = Math.min(...items.map((p) => p.level ?? 0)), groups: { p: Paragraph; under: Paragraph[] }[] = [];
  for (const p of items) {
    const last = groups[groups.length - 1];
    if (last && (p.level ?? 0) > top) last.under.push(p); else groups.push({ p, under: [] });
  }
  const rows = groups.map((g, i) => <li key={i} value={typeof g.p.bullet === "number" ? g.p.bullet : undefined}><Words of={g.p.runs} mark={mark} />{g.under.length > 0 && <Paragraphs of={g.under} mark={mark} />}</li>);
  return typeof groups[0]?.p.bullet === "number" ? <ol>{rows}</ol> : <ul>{rows}</ul>;
}

/** Neighbouring list items (dots and numbers apart) and quoted lines are drawn together. */
function Paragraphs({ of, mark }: { of: Paragraph[]; mark?: Mark }) {
  const out: ComponentChildren[] = [];
  const sort = (p: Paragraph) => (p.quote ? "quote" : p.bullet ? "list" : "");
  for (let i = 0; i < of.length;) {
    const at = i, first = of[i++] as Paragraph, kind = sort(first), together = [first];
    for (let next = of[i]; kind && next && sort(next) === kind && (kind === "quote" || (next.level ?? 0) > (first.level ?? 0) || typeof next.bullet === typeof first.bullet); next = of[i]) { together.push(next); i++; }
    out.push(kind === "list" ? <List key={at} items={together} mark={mark} />
      : kind === "quote" ? <blockquote key={at}>{together.map((p, n) => <p key={n}><Words of={p.runs} mark={mark} /></p>)}</blockquote>
      : <p key={at}><Words of={first.runs} mark={mark} /></p>);
  }
  return <>{out}</>;
}

/** `title` is already at the top of the sheet, so a page that opens with the same words does not say them twice. */
export function PageText({ text, title, mark }: { text: string; title: string; mark?: Mark }) {
  const blocks = markdownBlocks(text, { page: true }), first = blocks[0], named = title.trim();
  if (first?.kind === "heading" && first.text.trim() === named) blocks.shift();
  else if (first?.kind === "text" && first.paragraphs[0] && !first.paragraphs[0].bullet) {
    const p = first.paragraphs[0], lines = wordsOf(p).split("\n");
    // The title's own line, with or without a line straight under it.
    if (lines[0]?.trim() === named && (p.runs[0]?.text ?? "").trim() === named) {
      p.runs.shift();
      if (p.runs[0]) p.runs[0].text = p.runs[0].text.replace(/^\n/, ""); else first.paragraphs.shift();
    }
  }
  return <div class="portal-prose portal-words">{blocks.map((b, i) => {
    switch (b.kind) {
      case "heading": { const H = (b.level <= 1 ? "h3" : b.level === 2 ? "h4" : "h5") as "h3"; return <H key={i}>{b.text}</H>; }
      case "rule": return <hr key={i} />;
      case "table": return <div key={i} class="portal-words-table" tabIndex={0} role="group" aria-label="Table"><table>
        <thead><tr>{b.head.map((c, n) => <th key={n} scope="col" style={{ textAlign: b.align?.[n] ?? "left" }}>{c}</th>)}</tr></thead>
        <tbody>{b.rows.map((r, n) => <tr key={n}>{r.map((c, k) => <td key={k} style={{ textAlign: b.align?.[k] ?? "left" }}>{c}</td>)}</tr>)}</tbody>
      </table></div>;
      case "text": return b.quiet ? <pre key={i} class="mono portal-pre" tabIndex={0} aria-label="Code">{b.paragraphs.map(wordsOf).join("\n")}</pre> : <Paragraphs key={i} of={b.paragraphs} mark={mark} />;
      default: return null;
    }
  })}</div>;
}
