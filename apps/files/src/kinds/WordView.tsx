import type { ComponentChildren, JSX, VNode } from "preact";
import { h } from "preact";
import { useMemo } from "preact/hooks";
import type { Block, Cell, Run, WordDoc } from "./word";

/** `h` for a tag name chosen at run time. */
const el = h as unknown as (type: string, props: Record<string, unknown> | null, ...children: ComponentChildren[]) => VNode;
type Item = Extract<Block, { t: "item" }>;

/** `loud` is a heading, whose words are bold as it is. */
const wordsOf = (runs: readonly Run[], loud = false): ComponentChildren[] => runs.map((run) => {
  let out: ComponentChildren = run.text;
  if (run.gone) return <span class="pv-nopic">{out}</span>;
  if (run.v) out = el(run.v, null, out);
  if (run.s) out = <s>{out}</s>;
  if (run.u) out = <u>{out}</u>;
  if (run.i) out = <em>{out}</em>;
  if (run.b && !loud) out = <strong>{out}</strong>;
  return run.to ? <span class="kd-link" title={run.to}>{out}</span> : out;
});

/** Lines of a list, the deeper ones inside the line they stand under. */
function listOf(items: readonly Item[]): VNode {
  const level = Math.min(...items.map((item) => item.level)), lines: { item?: Item; under: Item[] }[] = [];
  for (const item of items) {
    const last = lines.at(-1);
    if (item.level <= level) lines.push({ item, under: [] }); else if (last) last.under.push(item); else lines.push({ under: [item] });
  }
  const numbered = lines.some((line) => line.item?.mark);
  return el(numbered ? "ol" : "ul", numbered ? { class: "kd-marks" } : null, lines.map(({ item, under }) => {
    const inside = <>{item && wordsOf(item.runs)}{under.length > 0 && listOf(under)}</>;
    return numbered ? <li><span class="kd-mark">{item ? item.mark ?? "\u2022" : ""}</span><div>{inside}</div></li> : <li class={item ? undefined : "kd-bare"}>{inside}</li>;
  }));
}

const cellOf = (cell: Cell, i: number): VNode => el(cell.head ? "th" : "td", { key: i, ...(cell.head ? { scope: "col" } : {}), ...(cell.across ? { colSpan: cell.across } : {}), ...(cell.down ? { rowSpan: cell.down } : {}) }, blocksOf(cell.blocks));

function blocksOf(blocks: readonly Block[]): VNode[] {
  const out: VNode[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b) continue;
    if (b.t === "item") {
      const items: Item[] = [];
      for (let next = blocks[i]; next?.t === "item"; next = blocks[++i]) items.push(next);
      i--;
      out.push(listOf(items));
    } else if (b.t === "heading") out.push(el(`h${b.level}`, { dir: "auto" }, b.mark && <span class="kd-no">{b.mark}</span>, wordsOf(b.runs, true)));
    else if (b.t === "para") out.push(<p dir="auto">{wordsOf(b.runs)}</p>);
    else if (b.t === "box") out.push(<blockquote>{blocksOf(b.blocks)}</blockquote>);
    else out.push(<div class="pv-table"><table><tbody>{b.rows.map((row, r) => <tr key={r}>{row.map(cellOf)}</tr>)}</tbody></table></div>);
  }
  return out;
}

export function WordView({ name, doc }: { name: string; doc: WordDoc }): JSX.Element {
  const page = useMemo(() => <div class="pv-page kd-page">
    {blocksOf(doc.blocks)}
    {doc.notes.length > 0 && <section class="kd-notes" aria-label="Notes at the foot">{doc.notes.map((note) => <div key={note.mark}><span class="kd-mark">{note.mark}</span><div>{blocksOf(note.blocks)}</div></div>)}</section>}
  </div>, [doc]);
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <section class="pv-scroll" aria-label={`Words of ${name}`} tabIndex={0}>{page}</section>;
}
