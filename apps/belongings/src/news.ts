// What teammates did that is for me, told while another app is in front (useNews.ts). Pure: it compares the list as it was with the list
// as it is. What was my own doing, on whichever computer, is no news.
import { askWhom, type Entry, type Me, mayTake, type Row, rowsOf } from "./equipment";

export interface News { key: string; text: string }

const nameOf = (id: string, entries: readonly Entry[]): string | undefined =>
  entries.flatMap(({ value: v }) => (v.kind === "item" ? [v.owner, ...(v.holder ? [v.holder] : []), ...(v.had ?? []), ...(v.fault ? [v.fault] : [])] : [])).find((p) => p.id === id)?.name;

function newsOfThing(row: Row, old: Row | undefined, by: string, me: Me, today: string, entries: readonly Entry[]): string | undefined {
  const { item, mine } = row, thing = item.name;
  // An ask counts for whoever answers it. One that was there already was told already, also when only its words changed.
  const asker = askWhom(item).id === me.id ? row.asks.find((a) => a.id !== me.id && !old?.asks.some((o) => o.key === a.key)) : undefined;
  if (asker) return `${asker.name} asks for ${thing}`;
  if (mine?.no && old?.mine && !old.mine.no) return `${mine.no} said not now to your ask for ${thing}`;
  if (!old || by === me.id || row.seq === old.seq) return;
  if (item.holder?.id === me.id && old.item.holder?.id !== me.id) return `${nameOf(by, entries) ?? "A teammate"} handed you ${thing}`;
  if (item.fault && !old.item.fault && item.owner.id === me.id) return `${item.fault.name} says ${thing} does not work`;
  if (mine && !mine.no && old.item.holder && mayTake(item, me, today)) return `${thing}, which you asked for, is free now`;
}

/** At most one line for each thing, in the order of the list. */
export function newsOf(was: readonly Entry[], entries: readonly Entry[], me: Me, today: string): News[] {
  const old = new Map(rowsOf(was, me.id).map((r) => [r.key, r])), by = new Map(entries.map((e) => [e.id, e.by]));
  return rowsOf(entries, me.id).flatMap((row) => {
    const text = newsOfThing(row, old.get(row.key), by.get(row.key) ?? "", me, today, entries);
    return text ? [{ key: row.key, text }] : [];
  });
}

/** One notice for all that came at once. */
export function newsText(news: readonly News[], team: string): string {
  const [first] = news, more = news.length - 1;
  return !first ? "" : more ? `${first.text}, and ${more} more in ${team}` : first.text;
}
