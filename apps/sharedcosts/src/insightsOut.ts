// The insights as an action answers them: amounts as plain numbers, people by name, and the ids of the costs behind a figure only when
// they are asked for. The view draws from the same answer, so the screen and the Agent never differ. Pure.
import { sayIn } from "./answers";
import { aboutWords, type BudgetFull } from "./budgetWords";
import type { Group } from "./group";
import { daysName, type Insights, monthName, type Period, type Range, type Step } from "./insights";
import { KIND_NAMES } from "./kinds";
import { digitsOf, toDecimal } from "./money";
import { beforeWords, type Money, spentWords, usualWords } from "./insightsWords";
import { capital, stateWords } from "./words";
import { monthOf } from "./days";

interface FigureOut { total: number; costs: number; ids?: string[] }
export interface PersonSumOut { id: string; name: string; me: boolean; paid: number; part: number; difference: number; costs: number; ids?: string[] }
export interface MadeOut { id: string; name: string; me: boolean; paid: number; part: number; gave: number; got: number; balance: number; state: string }
export interface InsightsOut {
  id: string; name: string; currency: string; from: string; to: string; label: string; text: string; total: number; costs: number; myPart?: number;
  usual?: { unit: "month" | "day"; amount: number; of: number };
  before?: { from: string; to: string; called: string; total: number; change: number };
  by: Step; over: (FigureOut & { from: string; to: string; label: string; open?: true })[];
  kinds: (FigureOut & { kind: string; name: string; percent: number })[];
  people: PersonSumOut[]; balances: MadeOut[]; payments: FigureOut;
  /** Of all costs or of a month, whatever the period is. */
  budget?: BudgetFull;
}

/** Amounts as the worker writes them, for the words of the insights. */
export const moneyOf = (currency: string): Money => ({ currency, say: sayIn(currency), minor: (n) => Math.round(n * 10 ** digitsOf(currency)) });

/** What a period is called at the start of a sentence. */
export const labelOf = (asked: { period: Period } | Range, range: Range, today: string): string =>
  !("period" in asked) ? capital(daysName(range, today)) : asked.period === "all" ? "In all" : asked.period === "this-year" || asked.period === "last-year" ? range.from.slice(0, 4) : monthName(monthOf(range.from), today);

export function insightsOut(g: Pick<Group, "id" | "name" | "currency">, i: Insights, label: string, withIds: boolean, budget?: BudgetFull): InsightsOut {
  const dec = (n: number): number => toDecimal(n, g.currency), say = sayIn(g.currency), figure = (f: { total: number; ids: string[] }): FigureOut => ({ total: dec(f.total), costs: f.ids.length, ...(withIds ? { ids: f.ids } : {}) });
  const out: InsightsOut = {
    id: g.id, name: g.name, currency: g.currency, ...i.range, label, text: "", total: dec(i.total), costs: i.ids.length, ...(i.mine === undefined ? {} : { myPart: dec(i.mine) }),
    ...(i.usual ? { usual: { ...i.usual, amount: dec(i.usual.amount) } } : {}), ...(i.before ? { before: { ...i.before.range, called: i.before.called, total: dec(i.before.total), change: dec(i.before.now - i.before.total) } } : {}),
    by: i.by, over: i.over.map(({ from, to, label: name, open, ...f }) => ({ from, to, label: name, ...figure(f), ...(open ? { open } : {}) })),
    kinds: i.kinds.map((k) => ({ kind: k.kind, name: KIND_NAMES[k.kind], ...figure(k), percent: k.percent })),
    people: i.people.map((p) => ({ id: p.person.id, name: p.person.name, me: !!p.person.me, paid: dec(p.paid), part: dec(p.part), difference: dec(p.paid - p.part), costs: p.ids.length, ...(withIds ? { ids: p.ids } : {}) })),
    balances: i.made.map((m) => ({ id: m.person.id, name: m.person.name, me: !!m.person.me, paid: dec(m.paid), part: dec(m.part), gave: dec(m.gave), got: dec(m.got), balance: dec(m.balance), state: capital(`${m.person.me ? "you" : m.person.name} ${stateWords(m.balance, !!m.person.me, g.currency, say)}`) })),
    payments: figure(i.payments), ...(budget ? { budget } : {}),
  };
  const money = moneyOf(g.currency);
  return { ...out, text: `${[`${label}: ${spentWords(out, money)}`, usualWords(out, money), beforeWords(out, money)].filter(Boolean).join(". ")}.${budget ? ` ${aboutWords(budget, g.currency, money.say)}` : ""}` };
}
