// What teammates did that is for me, told while another app is in front (useNews.ts). Pure: it compares the list as it was with the list
// as it is. What was my own doing, on whichever computer, is no news.
import { checkOf, looker } from "./check";
import { dateText } from "./days";
import { askWhom, type Entry, type Me, mayTake, type Row, rowsOf } from "./equipment";
import { askedBack, recallText } from "./recall";
import { wantsOf, wantText } from "./wanted";

export interface News { key: string; text: string }

const nameOf = (id: string, entries: readonly Entry[]): string | undefined =>
  entries.flatMap(({ value: v }) => (v.kind === "item" ? [v.owner, ...(v.holder ? [v.holder] : []), ...(v.had ?? []), ...(v.fault ? [v.fault] : [])] : [])).find((p) => p.id === id)?.name;

function newsOfThing(row: Row, old: Row | undefined, by: string, me: Me, today: string, entries: readonly Entry[]): string | undefined {
  const { item, mine } = row, thing = item.name;
  // An ask counts for whoever answers it. One that was there already was told already, also when only its words changed.
  const asker = askWhom(item).id === me.id ? row.asks.find((a) => a.id !== me.id && !old?.asks.some((o) => o.key === a.key)) : undefined;
  if (asker) return `${asker.name} asks for ${thing}`;
  if (mine?.no && old?.mine && !old.mine.no) return `${mine.no} said not now to your ask for ${thing}`;
  if (row.last?.not && old && !old.last?.not && item.owner.id === me.id && row.last.id !== me.id) return `${row.last.name} did not find ${thing}`;
  if (row.recall && askedBack(row, me) && (old?.recall?.id !== row.recall.id || old.recall.by !== row.recall.by)) return recallText(row, me, today).replace("asks for it back", `asks for ${thing} back`);
  if (!old || by === me.id || row.seq === old.seq) return;
  if (old.item.owner.id === me.id && item.owner.id !== me.id) return `${item.owner.name} looks after ${thing} now`;
  if (item.holder?.id === me.id && old.item.holder?.id !== me.id) return `${nameOf(by, entries) ?? "A teammate"} handed you ${thing}`;
  // What I asked back: it is here, or its holder says when it will be.
  if (old.recall?.id === me.id && !item.holder) return `${thing} is back, as you asked`;
  if (row.recall?.id === me.id && item.holder?.back && item.holder.back !== old.item.holder?.back) return `${item.holder.name} brings ${thing} back by ${dateText(item.holder.back, today)}`;
  if (item.fault && !old.item.fault && item.owner.id === me.id) return `${item.fault.name} says ${thing} does not work`;
  if (mine && !mine.no && old.item.holder && mayTake(item, me, today)) return `${thing}, which you asked for, is free now`;
}

/** At most one line for each thing, in the order of the list. */
export function newsOf(was: readonly Entry[], entries: readonly Entry[], me: Me, today: string): News[] {
  const old = new Map(rowsOf(was, me.id, today).map((r) => [r.key, r])), by = new Map(entries.map((e) => [e.id, e.by]));
  const rows = rowsOf(entries, me.id, today), check = checkOf(entries, today), look = rows.filter((r) => r.look && looker(r.item).id === me.id), [first] = look;
  // One line for the ask, however many things it is about.
  const asked: News[] = check && first && check.id !== me.id && checkOf(was, today)?.on !== check.on
    ? [{ key: first.key, text: `${check.name} asks you to look for ${look.length === 1 ? first.item.name : `${look.length} things`}` }] : [];
  const before = wantsOf(was, [...old.values()], me.id, today);
  const looked = wantsOf(entries, rows, me.id, today).flatMap((w): News[] => {
    const o = before.find((b) => b.key === w.key), mine = w.want.id === me.id;
    // The one who asked is told who has one; everyone else, once, what is looked for.
    if (mine) return w.got && !o?.got && w.want.have?.id !== me.id ? [{ key: w.got.key, text: wantText(w, me, today) }] : [];
    return o || w.got ? [] : [{ key: w.key, text: `${w.want.name} asks who has this: ${w.want.what}` }];
  });
  return [...asked, ...looked, ...rows.flatMap((row) => {
    const text = newsOfThing(row, old.get(row.key), by.get(row.key) ?? "", me, today, entries);
    return text ? [{ key: row.key, text }] : [];
  })];
}

/** One notice for all that came at once. */
export function newsText(news: readonly News[], team: string): string {
  const [first] = news, more = news.length - 1;
  return !first ? "" : more ? `${first.text}, and ${more} more in ${team}` : first.text;
}
