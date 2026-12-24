// The first cost before there is a group: who shared it and what it came to, worked out with the same functions the worker keeps it
// with, so what is said before the press is what is there after it. Pure.
import { type CostFields, costFrom } from "./costs";
import { andWords, GROUP_NAME_MAX, ME, nameProblem, type Person, splitNames, tally } from "./group";
import { settle } from "./split";
import { payWords, type Say } from "./words";

export interface FirstTyped { names: string; what: string; amount: string; /** A name as typed; the person themselves while it is none of them. */ payer: string; currency: string }
export interface FirstCostValues { group: { name: string; people: string[]; currency: string }; cost: CostFields }
export type FirstAt = "names" | "amount" | "what";
export type FirstRead = { ok: true; values: FirstCostValues; /** "Ana pays you €28", the fewest there are. */ pays: string[] } | { ok: false; at: FirstAt; help: string };

/** What a cost is called while nobody said what it was for. */
export const UNNAMED = "First cost";

export function readFirst(t: FirstTyped, today: string, say: Say): FirstRead {
  const names = splitNames(t.names), people: Person[] = [{ id: "me", name: ME, me: true }];
  if (!names.length) return { ok: false, at: "names", help: "Type at least one name." };
  for (const name of names) {
    const help = nameProblem(name, people);
    if (help) return { ok: false, at: "names", help };
    // Not the name: “Ana” would then be found by what the worker does not know her by.
    people.push({ id: `other ${people.length}`, name });
  }
  const payer = people.find((p) => p.name === t.payer) ?? people[0], what = t.what.trim() || UNNAMED;
  const group = { people, currency: t.currency }, fields = { what, amount: t.amount, paidBy: payer?.id ?? "me" };
  const r = costFrom(fields, group, today, { id: "", at: 0 });
  if ("help" in r) return { ok: false, at: r.at === "what" ? "what" : "amount", help: r.help };
  const pays = settle(tally(group, [r.ok]).balances).map((m) => `${payWords(people[m.from], people[m.to])} ${say(m.amount, t.currency)}`);
  return { ok: true, pays, values: { group: { name: andWords(names).slice(0, GROUP_NAME_MAX).trim(), people: names, currency: t.currency }, cost: { what, amount: t.amount, paidBy: payer?.me ? "me" : payer?.name ?? "me" } } };
}
