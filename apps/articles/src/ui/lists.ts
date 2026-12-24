// List items arrive one by one with a depth; the page wants lists inside lists. Pure.
import type { Block, Span } from "../core/types";

type Li = Extract<Block, { t: "li" }>;
export interface ListItem { spans: Span[]; n?: number; inside: List[] }
export interface List { ordered: boolean; items: ListItem[] }
export type Piece = Exclude<Block, Li> | { t: "list"; list: List };

/** Items from `at` on that belong to one list; returns the list and where it ended. */
function take(items: Li[], at: number): [List, number] {
  const first = items[at];
  const list: List = { ordered: !!first?.ordered, items: [] };
  let i = at;
  for (let li = items[i]; first && li; li = items[i]) {
    const last = list.items.at(-1);
    if (li.depth < first.depth) break;
    if (li.depth > first.depth && last) { const [inside, end] = take(items, i); last.inside.push(inside); i = end; continue; }
    if (li.ordered !== first.ordered) break;
    list.items.push({ spans: li.spans, ...(li.n !== undefined ? { n: li.n } : {}), inside: [] });
    i++;
  }
  return [list, i];
}

export function pieces(blocks: Block[]): Piece[] {
  const out: Piece[] = [];
  let run: Li[] = [];
  const close = () => { for (let at = 0; at < run.length;) { const [list, end] = take(run, at); out.push({ t: "list", list }); at = end; } run = []; };
  for (const b of blocks) if (b.t === "li") run.push(b); else { close(); out.push(b); }
  close();
  return out;
}
