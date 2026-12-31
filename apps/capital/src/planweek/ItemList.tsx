// The backlog beside the week: what still has hours without a day, in the order and under the headings the person picks, and under it
// what is all on the plan.
import { Button, Icon } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { categoryName, type Row } from "../core";
import { ProjectTag } from "../projects/parts";
import { colourOf } from "../usual/model";
import { dueOf, dueWords, type Group, type Grouping, type Held, leftWords, mattersWords, type Order, type Waiting } from "./planWeekModel";

/** From so many items on there is a search. */
const SEARCH_FROM = 9;

export function ItemList({ groups, onPlan, found, waiting, today, most, onMore, open, toggle, form, held, drag, query, setQuery, order, orders, setOrder, by, groupings, setBy, canPlan, onComplete }: {
  groups: Group[]; /** Items with no hour left to plan. */ onPlan: Waiting[]; /** How many the search lets through, of how many. */ found: number; waiting: number; today: string; most: number; onMore: () => void;
  open: string; toggle: (key: string) => void; form: (what: Held, w: Waiting) => ComponentChildren; held: string | null; /** Null where nothing is dragged. */ drag: { start: (what: Held, e: DragEvent) => void; end: () => void } | null;
  query: string; setQuery: (q: string) => void; order: Order; orders: readonly Order[]; setOrder: (o: Order) => void; by: Grouping; groupings: readonly Grouping[]; setBy: (g: Grouping) => void;
  /** Whether the week on show can still take something. */ canPlan: boolean; onComplete: (item: Row) => void;
}) {
  const row = (w: Waiting) => {
    const { item } = w, k = `item ${item.id}`, name = String(item.title), due = dueWords(item, today), late = !!due && dueOf(item) < today, matters = mattersWords(item.importance);
    return <li key={item.id} class={`pw-item${held === k ? " is-held" : ""}`} draggable={!!drag} onDragStart={e => drag?.start({ item }, e)} onDragEnd={drag?.end}>
      <div class="pw-irow" data-cat={colourOf(item.category)}>
        <div class="pw-iwords"><strong>{name}</strong><p title={categoryName(item.category)}>{leftWords(w)}{due && <span class={late ? "pw-late" : undefined}> · {due}</span>}{matters && ` · ${matters}`} <ProjectTag row={item} dot={false}/></p>
          {w.size > 1 && <div class="pw-steps" aria-hidden="true">{Array.from({ length: Math.min(w.size, 12) }, (_, i) => <i key={i} class={i < w.closed ? "is-done" : i < w.closed + w.planned ? "is-on" : undefined}/>)}</div>}</div>
        {canPlan && <button type="button" class="pw-put" data-pick={k} aria-expanded={open === k} aria-label={`Put on a day: ${name}`} onClick={() => toggle(k)}>Put on…</button>}
      </div>
      {open === k && form({ item }, w)}</li>;
  };
  return <>
    {(waiting >= SEARCH_FROM || query) && <label class="pw-search"><span class="sr-only">Search the backlog</span><Icon name="search" size={14}/><input type="search" placeholder="Search" value={query} onInput={e => setQuery(e.currentTarget.value)}/></label>}
    <span class="sr-only" role="status">{!query.trim() || !waiting ? "" : found ? `${found} ${found === 1 ? "item" : "items"} found` : `Nothing matches “${query.trim()}”.`}</span>
    {waiting > 2 && <div class="pw-sort"><label>Group by<select value={by} onChange={e => setBy(e.currentTarget.value as Grouping)}>{groupings.map(g => <option key={g}>{g}</option>)}</select></label>
      <label>Sort by<select value={order} onChange={e => setOrder(e.currentTarget.value as Order)}>{orders.map(o => <option key={o}>{o}</option>)}</select></label></div>}
    {waiting === 0 && <p class="quiet">Everything on the backlog has its hours.</p>}
    {waiting > 0 && found === 0 && <p class="quiet">Nothing matches “{query.trim()}”.</p>}
    {groups.map(g => <div key={g.name} class="pw-group">{g.name && <h4>{g.name}<span>{g.list.length}</span></h4>}<ul>{g.list.map(row)}</ul></div>)}
    {found > most && <Button size="sm" onClick={onMore}>Show {Math.min(found - most, 40)} more</Button>}
    {onPlan.length > 0 && <details class="pw-done"><summary>All on the plan<span>{onPlan.length}</span></summary><ul>{onPlan.map(w => <li key={w.item.id} class="pw-item"><div class="pw-irow" data-cat={colourOf(w.item.category)}><div class="pw-iwords"><strong>{String(w.item.title)}</strong><p>{leftWords(w)}</p></div>
      {w.planned === 0 && <button type="button" class="pw-put" aria-label={`Mark complete: ${String(w.item.title)}`} onClick={() => onComplete(w.item)}>Complete</button>}</div></li>)}</ul></details>}
  </>;
}
