// What teammates did that is for me, told while another app is in front (useNews.ts). Pure: it compares the list as it was with the list
// as it is. What was my own doing, on whichever computer, is no news.
import { asksUse } from "./asking";
import { type Entry, type Me, type Row, rowsOf } from "./teamSubs";
import { mayRefuse, type WishRow, wishesOf } from "./wishes";

export interface News { key: string; text: string }

const nameOf = (id: string, entries: readonly Entry[]): string =>
  entries.flatMap(({ id: key, value: v }) => (v.kind === "sub" ? [v.owner] : v.kind === "question" ? [v.by] : v.kind === "offer" ? [{ id: v.id, name: v.name }] : v.kind === "wish" ? [v.by, ...(v.no ? [v.no] : [])] : v.kind === "use" ? [{ id: key.slice(key.indexOf("~") + 1), name: v.name }] : [])).find((p) => p.id === id)?.name ?? "A teammate";

function ofWish(row: WishRow, old: WishRow | undefined, me: Me): string | undefined {
  const { wish } = row;
  // One that was there already was told already, also when only its words changed. Asked again after a no is asked anew.
  if (mayRefuse(row, me) && (!old || old.wish.no)) return `${wish.by.name} asks the team to pay for ${wish.name}`;
  if (wish.by.id === me.id && wish.no && wish.no.id !== me.id && old && !old.wish.no) return `${wish.no.name} said not now to ${wish.name}, which you asked for`;
}
function ofSub(row: Row, old: Row | undefined, asked: WishRow | undefined, by: { id: string; name: string }, me: Me, today: string): string | undefined {
  const { sub } = row, mine = sub.owner.id === me.id, uses = (r: Row) => r.users.find((u) => u.id !== me.id && u.uses && !old?.users.some((o) => o.id === u.id && o.uses));
  if (asked) return by.id !== me.id && asked.wish.by.id === me.id ? `The team pays for ${sub.name} now, which you asked for` : undefined;
  if (asksUse(row, me, today) && !(old && asksUse(old, me, today))) return `${row.question?.by.name} asks if you use ${sub.name}`;
  if (!old) return;
  if (row.seq !== old.seq && by.id !== me.id) {
    if (old.sub.owner.id === me.id && !mine) return `${sub.owner.name} looks after ${sub.name} now`;
    // Told to whoever looks after it, and to whoever would miss it.
    const use = row.users.some((u) => u.id === me.id && u.uses), over = !!sub.over && !old.sub.over, going = sub.plan?.say === "cancel" && old.sub.plan?.say !== "cancel";
    if ((mine || use) && over) return `${by.name} says ${sub.name} is cancelled`;
    if ((mine || use) && going) return `${sub.plan?.name} plans to cancel ${sub.name}`;
    if (mine && sub.plan?.say === "keep" && old.sub.plan?.for !== sub.plan.for) return `${sub.plan.name} decided to keep ${sub.name}`;
  }
  // Somebody who still uses it is worth knowing of before it is cancelled.
  const user = mine && row.where === "cancel" && old.where === "cancel" ? uses(row) : undefined;
  if (user) return `${user.name} uses ${sub.name}, which is to be cancelled`;
}

/** At most one line for each subscription: what is asked for first, then in the order of the list. */
export function newsOf(was: readonly Entry[], entries: readonly Entry[], me: Me, today: string): News[] {
  const subs = new Map(rowsOf(was, today).map((r) => [r.key, r])), wishes = new Map(wishesOf(was).map((r) => [r.key, r])), by = new Map(entries.map((e) => [e.id, e.by]));
  const line = (key: string, text: string | undefined): News[] => (text ? [{ key, text }] : []);
  return [
    ...wishesOf(entries).flatMap((r) => line(r.key, ofWish(r, wishes.get(r.key), me))),
    ...rowsOf(entries, today).flatMap((r) => { const id = by.get(r.key) ?? ""; return line(r.key, ofSub(r, subs.get(r.key), wishes.get(r.key), { id, name: nameOf(id, [...entries, ...was]) }, me, today)); }),
  ];
}

/** One notice for all that came at once. */
export function newsText(news: readonly News[], team: string): string {
  const [first] = news, more = news.length - 1;
  return !first ? "" : more ? `${first.text}, and ${more} more in ${team}` : first.text;
}
