// Draws a value made readable (../readable.ts): fields as rows, lists as items, long text folded, ids quiet, secrets left out.
// Everything is plain text: a link a step returned is shown, never opened.
import { Icon, LinkButton } from "@mini/kit";
import { useState } from "preact/hooks";
import { type Item, type Part, type Readable, type ReadOptions, foldText, isLong, readable } from "../readable";

/** How many items or fields show before "Show all". */
const FIRST_ITEMS = 5;
const FIRST_ROWS = 8;

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** `shown`: start with all of it on screen. */
export function LongText({ text, shown = false }: { text: string; shown?: boolean }) {
  const [open, setOpen] = useState(shown);
  return (
    <span class="rv-text">
      {open ? text : foldText(text)}{" "}
      <LinkButton size="sm" expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show all"}</LinkButton>
    </span>
  );
}

/** Known text with the missing pieces named: "Summary of [Comes from step 2 when it runs]". */
export function PartsText({ parts }: { parts: Part[] }) {
  return (
    <span class="rv-text">
      {parts.map((p, i) => ("text" in p ? <span key={i}>{p.text}</span> : <span key={i} class="rv-later">Comes from step {p.from} when it runs</span>))}
    </span>
  );
}

function ItemView({ item }: { item: Item }) {
  if (item.title === undefined) return <Node node={item.node} />;
  if (item.node.kind !== "rows") return <span class="rv-text">{item.title}</span>;
  return (
    <details class="rc-more rv-item">
      <summary><span class="rv-text">{item.title}</span></summary>
      <Node node={item.node} />
    </details>
  );
}

function Node({ node }: { node: Readable }) {
  const [all, setAll] = useState(false);
  switch (node.kind) {
    case "text": return node.long && isLong(node.text) ? <LongText text={node.text} /> : <span class="rv-text">{node.text}</span>;
    case "later": return <PartsText parts={node.parts} />;
    case "time": return <span class="rv-text num">{when(node.at)}</span>;
    case "hidden": return <span class="rv-quiet"><Icon name="lock" size={12} /> Hidden, it looks like a secret</span>;
    case "nothing": return <span class="rv-quiet">Nothing</span>;
    case "rows": {
      const shown = all ? node.rows : node.rows.slice(0, FIRST_ROWS);
      return (
        <div class="rv-wrap">
          <dl class="rv-rows">
            {shown.map((r) => <div key={r.key} class={r.muted ? "rv-row rv-muted" : "rv-row"}><dt title={r.key}>{r.label}</dt><dd><Node node={r.node} /></dd></div>)}
          </dl>
          <More shown={shown.length} total={node.rows.length} left={node.more} all={all} setAll={setAll} first={FIRST_ROWS} what="fields" />
        </div>
      );
    }
    case "list": {
      const shown = all ? node.items : node.items.slice(0, FIRST_ITEMS);
      return (
        <div class="rv-wrap">
          <ul class="rv-list">{shown.map((x, i) => <li key={i}><ItemView item={x} /></li>)}</ul>
          <More shown={shown.length} total={node.items.length} left={node.more} all={all} setAll={setAll} first={FIRST_ITEMS} what="items" />
        </div>
      );
    }
  }
}

function More({ shown, total, left, all, setAll, first, what }: { shown: number; total: number; left: number; all: boolean; setAll: (v: boolean) => void; first: number; what: string }) {
  return (
    <>
      {total > first && <LinkButton size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${total} ${what}`}</LinkButton>}
      {left > 0 && shown === total && <span class="rv-quiet">and {left.toLocaleString("en-US")} more, not shown</span>}
    </>
  );
}

export function ReadableValue({ value, options }: { value: unknown; options?: ReadOptions }) {
  return <Node node={readable(value, options)} />;
}
