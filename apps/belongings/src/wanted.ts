// "Who has a thing": a person needs something that nobody shares yet, and asks the whole team. Whoever has one shares it. Pure.
//
// One entry for each, `w:<id>`. A teammate who has one adds it to the list and writes its id here, so whoever asked finds it. An answer
// whose thing is no longer shared counts no longer: the ask is open again. After the last day it was needed the ask is over.
import { addDays, dateText } from "./days";
import type { Entry, Me, Person, Row } from "./equipment";

/** `id` and `name`: who asks. `by`: the last day it is needed. `have`: who shared one, and which thing that is. */
export interface Want extends Person { kind: "want"; what: string; on: string; by: string; have?: Person & { thing: string } }
/** `got`: the thing that a teammate shared for it, while it is still shared. */
export interface WantRow { key: string; seq: number; want: Want; got?: Row }
/** How many days ahead the form begins with, and the most it takes. */
export const WANT_DAYS = 7;
export const WANT_MAX_DAYS = 90;

export const isWantKey = (key: string): boolean => key.startsWith("w:");
export const wantKey = (id: string): string => `w:${id}`;

/** One's own first, then the soonest. An ask counts only when the person it names wrote it, or when it was answered. */
export function wantsOf(entries: readonly Entry[], rows: readonly Row[], me: string, today: string): WantRow[] {
  return entries.flatMap(({ id, seq, by, value: v }): WantRow[] => {
    if (v.kind !== "want" || v.by < today || (by !== v.id && !v.have)) return [];
    const got = v.have && rows.find((r) => r.key === `i:${v.have?.thing}`);
    return [{ key: id, seq, want: v, ...(got ? { got } : {}) }];
  }).sort((a, b) => Number(b.want.id === me) - Number(a.want.id === me) || a.want.by.localeCompare(b.want.by) || a.key.localeCompare(b.key));
}
/** Mine, answered or not, and what a teammate still looks for, for those who may share something. */
export const wantsFor = (wants: readonly WantRow[], me: Pick<Me, "id">, can: boolean): WantRow[] => wants.filter((w) => w.want.id === me.id || (can && !w.got));
/** Somebody shared one, and I have not taken it yet. */
export const answeredFor = (wants: readonly WantRow[], me: Pick<Me, "id">): WantRow[] => wants.filter((w) => w.want.id === me.id && w.got);

/** Whoever asked has the thing now, or the day has passed, everywhere on earth. */
export function wantIsOver(e: Entry, entries: readonly Entry[], today: string): boolean {
  const v = e.value;
  if (v.kind !== "want") return false;
  const thing = v.have && entries.find((i) => i.id === `i:${v.have?.thing}`)?.value;
  return v.by < addDays(today, -1) || (thing?.kind === "item" && thing.holder?.id === v.id);
}

// ---------------------------------------------------------------- in words

const dayText = (day: string, today: string): string => (day === today ? "today" : dateText(day, today));
/** "Asha needs it by 3 Jan", "Ben has one: Label printer". */
export function wantText({ want, got }: WantRow, me: Pick<Me, "id">, today: string): string {
  if (want.id !== me.id) return `${want.name} needs it by ${dayText(want.by, today)}`;
  if (!got) return `You asked the team. Needed by ${dayText(want.by, today)}`;
  const { name, holder } = got.item;
  return `${want.have?.name} has one: ${name}${holder ? `. ${holder.name} has it just now` : ""}`;
}
