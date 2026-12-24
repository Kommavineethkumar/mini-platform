// What somebody asks the team to pay for, before anyone does. One wish is one entry of the room, under the key its subscription gets when
// the team starts paying for it: who would use it, and what was said about it, stay with it. Pure.
import { compareDays, dateText, daysBetween } from "./days";
import { ABOUT_MAX, clean, type Entry, type Me, NAME_MAX, type Person, type Sub, type Told, type User, usersOf, type Wish } from "./teamSubs";

/** How long after a no the person who asked still sees it. */
const SEEN_DAYS = 30;
export interface WishRow { key: string; seq: number; wish: Wish; /** Who said whether they would use it, by name. */ users: User[] }

/** Those still open first, the newest on top. */
export function wishesOf(entries: readonly Entry[]): WishRow[] {
  const users = usersOf(entries);
  return entries.flatMap((e): WishRow[] => (e.value.kind === "wish" ? [{ key: e.id, seq: e.seq, wish: e.value, users: users.get(e.id) ?? [] }] : []))
    .sort((a, b) => Number(!!a.wish.no) - Number(!!b.wish.no) || compareDays(b.wish.on, a.wish.on) || a.wish.name.localeCompare(b.wish.name) || a.key.localeCompare(b.key));
}

/** The words asked with; when it was asked first stays. */
export function ask(was: Pick<Wish, "by" | "on">, t: Told): Wish {
  const about = clean(t.about, ABOUT_MAX);
  return { kind: "wish", name: clean(t.name, NAME_MAX), amount: t.amount, currency: t.currency, every: t.every, unit: t.unit, ...(about ? { about } : {}), by: was.by, on: was.on };
}
export const refused = (wish: Wish, me: Person, today: string): Wish => ({ ...wish, no: { id: me.id, name: me.name, on: today } });
export const askedAgain = ({ no: _, ...wish }: Wish, today: string): Wish => ({ ...wish, on: today });
/** What the form for a new subscription begins with. */
export const asSub = ({ name, amount, currency, every, unit, about }: Wish): Pick<Sub, "name" | "amount" | "currency" | "every" | "unit" | "about"> => ({ name, amount, currency, every, unit, ...(about ? { about } : {}) });

/** Who looks after the workspace says no; the person who asked may take it back. As with a decision, the room itself keeps nobody from it. */
export const mayRefuse = (row: WishRow, me: Me): boolean => me.manages && row.wish.by.id !== me.id && !row.wish.no;
export const mayWithdraw = (row: WishRow, me: Me): boolean => row.wish.by.id === me.id || me.manages;
/** It waits for me: I look after the workspace, and somebody else asks. */
export const asksMe = mayRefuse;
/** My own that were turned down long enough ago. */
export const oldNos = (entries: readonly Entry[], me: string, today: string): string[] =>
  entries.filter(({ value: v }) => v.kind === "wish" && v.by.id === me && !!v.no && daysBetween(v.no.on, today) > SEEN_DAYS).map((e) => e.id);

/** "2 would use it", "3 do not need it"; nothing while nobody said. */
export function wouldText(users: readonly User[]): string {
  const yes = users.filter((u) => u.uses).length;
  return yes ? `${yes} would use it` : users.length ? `${users.length} ${users.length === 1 ? "does" : "do"} not need it` : "";
}
export function wishText({ wish }: WishRow, me: Person, today: string): string {
  const { id, name, on } = wish.no ?? { ...wish.by, on: wish.on };
  return `${id === me.id ? "You" : name} ${wish.no ? "said not now" : "asked for it"} ${on === today ? "today" : dateText(on, today)}`;
}
