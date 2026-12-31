// What the actions answer with: a group, its balances and its entries with people by name and amounts as plain numbers, the
// text to paste into a chat, the CSV file, the widget and the launcher's screen. Pure.
import type { LauncherAnswer, LauncherItem, WidgetData } from "@mini/types";
import { currencyOf } from "@mini/types/currencies";
import { budgetOf, monthFor } from "./budget";
import { budgetFigures, type BudgetOut, budgetSpent } from "./budgetWords";
import { dayInWords, dayName, dayOf, monthOf } from "./days";
import { balancesOf, budgetFor, byMonthOf, confirmed, type Cost, effectsOf, type Entry, forMe, type Group, isPayment, ME, newestFirst, type Person, settleDay, type Share, type Split, type Sums, tally, worthOf } from "./group";
import { plainMoney, toDecimal } from "./money";
import { comingUp } from "./monthly";
import { type Move, settle } from "./split";
import { called, capital, checkWords, confirmWords, forWords, groupState, needsCode, otherWords, paidWords, payWords, type Say, settleWords, splitWords, stateWords, titleOf } from "./words";

/** A group a team shares: with whom, by whom, whether that was the person themselves, and whether its costs are still to be read. */
export interface SharedOut { with: string; by: string; mine: boolean; notRead?: boolean }
export type { BudgetOut };
export interface GroupRow { shared?: SharedOut; id: string; name: string; currency: string; people: string[]; archived: boolean; state: string; payments: number; costs: number; total: number; myBalance: number; mine: string; /** My shares are written into Spending, from this day on. */ intoSpending?: string; /** The trip these costs are for, by its id in Trips. */ trip?: string; /** The day the group settles up by, while something is still to be paid. */ settleBy?: string; /** What the group wants to spend, in all or this month, and how much of it is left. */ budget?: BudgetOut; /** Payments to me that I have not confirmed. */ toConfirm?: number; /** Costs of mine that a teammate asks to check. */ toCheck?: number }
export interface PersonOut { /** Someone in the workspace said that this is them. */ linked?: boolean; /** New costs are not split with them unless somebody says so. */ hasLeft?: boolean; id: string; name: string; me: boolean; balance: number; state: string; entries: number }
export interface PayOut { from: string; to: string; amount: number; text: string }
export interface EntryOut {
  id: string; kind: "cost" | "payment"; date: string; what: string; about: string;
  /** As it was paid, in `currency`. */
  amount: number; currency: string;
  /** In the group's currency. */
  value: number;
  paid?: { person: string; amount: number }[];
  split?: Split;
  /** `value` is what was given (parts, an exact amount, percent); `part` is what the person's part comes to in the group's currency. */
  shares?: { person: string; value: number; part: number }[];
  /** The items of a bill split by who had what, in `currency`. */
  items?: { what: string; amount: number; for: string[] }[];
  rate?: string; rateOtherWay?: boolean;
  from?: string; to?: string;
  /** Whether the teammate who got a payment said that it came. */
  confirmed?: boolean;
  /** A teammate asked to check this cost: who, what they said, whether that was me, and whether I am the one to answer. `kept`: who said that it is right. */
  question?: { by: string; mine: boolean; toMe: boolean; text?: string; kept?: string; keptByMe?: boolean };
  note?: string;
  /** The kind the person chose for a cost (kinds.ts). */
  category?: string;
  /** The cost comes every month. `next`: when the next one does, on the last of its kind so far. */
  monthly?: true; next?: string;
  /** The teammate who wrote it down, when that was not the person themselves. */
  addedBy?: string;
  /** My share was written into Spending. */
  inSpending?: true;
}
export interface GroupOut { shared?: SharedOut; id: string; name: string; currency: string; archived: boolean; state: string; total: number; costs: number; people: PersonOut[]; payments: PayOut[]; /** As in GroupRow. */ intoSpending?: string; trip?: string; /** As in GroupRow. */ settleBy?: string; budget?: BudgetOut }
export interface GroupFull extends GroupOut { entries: EntryOut[]; more: number; lastPayer: string | null }
export interface ExplainLine { id: string; kind: "cost" | "payment"; date: string; what: string; paid: number; part: number; change: number; /** What it came to with this one. */ balance: number }
export interface ExplainOut { person: string; group: string; currency: string; balance: number; state: string; /** All costs they paid and all their parts, all payments they gave and got: paid - part + gave - got is the balance. */ made: { paid: number; part: number; gave: number; got: number }; lines: ExplainLine[] }

/** How the worker writes an amount; another currency with the same sign as the group's is written by its code. */
export const sayIn = (home: string): Say => (minor, code) => plainMoney(minor, code, needsCode(code, home));

const sentence = (p: Person | undefined, balance: number, code: string, say: Say): string => capital(`${called(p)} ${stateWords(balance, !!p?.me, code, say)}`);

const sharedOut = ({ team }: Group): { shared?: SharedOut } => (team ? { shared: { with: team.place, by: team.by.name, mine: team.by.id === team.self, ...(team.unread ? { notRead: true } : {}) } } : {});
const NOT_READ = "Not read yet";
const stateOf = (g: Group, sums: Parameters<typeof groupState>[0]): string => (g.team?.unread ? NOT_READ : groupState(sums));
const settleOut = (g: Group): { settleBy?: string } => { const day = settleDay(g); return day ? { settleBy: day } : {}; };
const now = (): string => dayOf(new Date());
function budgetOut(g: Group, { total, byMonth }: Pick<Sums, "total" | "byMonth">, today: string): { budget?: BudgetOut } {
  const b = budgetOf(g), month = b ? monthFor(b, today) : undefined;
  return b ? { budget: budgetFigures(b, budgetFor(g.people, month === monthOf(today)), month ? byMonth?.find(([m]) => m === month)?.[1] ?? 0 : total, month, g.currency, today, sayIn(g.currency)) } : {};
}
/** In a shared group nobody is "you" until the person said who they are in it. */
const knowsMe = (g: Group): boolean => g.people.some((p) => p.me);
/** The person's own balance in words, or how things stand when there is none to tell. */
const mineOr = (g: Group, row: GroupRow): string => (g.sums.entries && knowsMe(g) ? row.mine : row.state);

export function groupRow(g: Group, today: string = now()): GroupRow {
  const say = sayIn(g.currency), dec = (n: number): number => toDecimal(n, g.currency);
  return {
    id: g.id, name: g.name, currency: g.currency, people: g.people.map((p) => p.name), archived: !!g.archived, state: stateOf(g, g.sums), payments: g.sums.payments, costs: g.sums.costs,
    total: dec(g.sums.total), myBalance: dec(g.sums.mine), mine: knowsMe(g) ? sentence({ id: "", name: ME, me: true }, g.sums.mine, g.currency, say) : g.team?.unread ? NOT_READ : "You have not said who you are in this group",
    ...sharedOut(g), ...(g.spend ? { intoSpending: g.spend } : {}), ...(g.trip ? { trip: g.trip } : {}), ...settleOut(g), ...(g.team?.unread ? {} : budgetOut(g, g.sums, today)), ...(g.sums.unsure ? { toConfirm: g.sums.unsure } : {}), ...(g.sums.asked ? { toCheck: g.sums.asked } : {}),
  };
}

export function groupOut(g: Group, entries: readonly Entry[], today: string = now()): GroupOut {
  const say = sayIn(g.currency), dec = (n: number): number => toDecimal(n, g.currency), { balances, named, total, costs } = tally(g, entries), moves = settle(balances);
  return {
    id: g.id, name: g.name, currency: g.currency, archived: !!g.archived, state: stateOf(g, { entries: entries.length, payments: moves.length }), total: dec(total), costs,
    people: g.people.map((p, i) => ({ id: p.id, name: p.name, me: !!p.me, balance: dec(balances[i] ?? 0), state: sentence(p, balances[i] ?? 0, g.currency, say), entries: named[i] ?? 0, ...(p.user ? { linked: true } : {}), ...(p.hasLeft ? { hasLeft: true } : {}) })),
    payments: moves.map((m) => payOut(m, g, say)), ...sharedOut(g), ...(g.spend ? { intoSpending: g.spend } : {}), ...(g.trip ? { trip: g.trip } : {}), ...settleOut(g), ...budgetOut(g, { total, byMonth: byMonthOf(g, entries) }, today),
  };
}

function payOut(m: Move, g: Group, say: Say): PayOut {
  const from = g.people[m.from], to = g.people[m.to];
  return { from: from?.name ?? "", to: to?.name ?? "", amount: toDecimal(m.amount, g.currency), text: `${payWords(from, to)} ${say(m.amount, g.currency)}` };
}

const nameOf = (g: Group, id: string): string => g.people.find((p) => p.id === id)?.name ?? "";

/** The muted line of an entry: "Ana paid, for you and Ben, by parts". */
const aboutCost = (c: Cost, people: readonly Person[]): string => [paidWords(c.paid, people), forWords(c.of, people), splitWords(c)].filter(Boolean).join(", ");

/** "Payment, confirmed by Ana" */
const sureWords = (sure: boolean | null, to: Person | undefined): string => (sure === null ? "Payment" : sure ? `Payment, confirmed by ${called(to)}` : `Payment, not confirmed by ${called(to)} yet`);

function questionOut({ question: q, ...c }: Cost, g: Group): Pick<EntryOut, "question"> {
  if (!q || !g.team) return {};
  const name = (user: string): string => g.people.find((p) => p.user === user)?.name ?? "A teammate";
  return { question: { by: name(q.by), mine: q.by === g.team.self, toMe: !q.kept && forMe({ ...c, question: q }, g.people.find((p) => p.me)), ...(q.text ? { text: q.text } : {}), ...(q.kept ? { kept: name(q.kept), ...(q.kept === g.team.self ? { keptByMe: true } : {}) } : {}) } };
}

export function entryOut(e: Entry, g: Group): EntryOut {
  const home = (n: number): number => toDecimal(n, g.currency), note = { ...(e.note ? { note: e.note } : {}), ...(e.by && g.team && e.by.id !== g.team.self ? { addedBy: g.people.find((p) => p.user === e.by?.id)?.name ?? e.by.name } : {}) };
  const sure = isPayment(e) ? confirmed(e, g.people) : null;
  if (isPayment(e)) return { id: e.id, kind: "payment", date: e.date, what: titleOf(e, g.people), about: sureWords(sure, g.people.find((p) => p.id === e.to)), ...(sure === null ? {} : { confirmed: sure }), amount: home(e.amount), currency: g.currency, value: home(e.amount), from: nameOf(g, e.from), to: nameOf(g, e.to), ...note };
  const code = e.other?.currency ?? g.currency, effects = effectsOf(e, g.currency);
  return {
    id: e.id, kind: "cost", date: e.date, what: e.what, about: aboutCost(e, g.people), amount: toDecimal(e.amount, code), currency: code, value: home(worthOf(e, g.currency)),
    paid: e.paid.map(([id, n]) => ({ person: nameOf(g, id), amount: toDecimal(n, code) })), split: e.split,
    shares: e.of.map(([id, n]) => ({ person: nameOf(g, id), value: e.split === "amounts" ? toDecimal(n, code) : e.split === "percent" ? n / 100 : n, part: home(effects.find((x) => x.person === id)?.part ?? 0) })),
    ...(e.items ? { items: e.items.map((i) => ({ what: i.what, amount: toDecimal(i.amount, code), for: i.for.map((id) => nameOf(g, id)) })) } : {}),
    ...(e.other ? { rate: e.other.rate, rateOtherWay: !!e.other.flipped } : {}), ...note, ...(e.category ? { category: e.category } : {}), ...(e.monthly ? { monthly: true as const } : {}), ...questionOut(e, g), ...(e.spent ? { inSpending: true as const } : {}),
  };
}

/** How a balance came about: every entry that changed it, oldest first. The changes add up to the balance. */
export function explain(g: Group, entries: readonly Entry[], person: Person): ExplainOut {
  const dec = (n: number): number => toDecimal(n, g.currency);
  let balance = 0;
  const made = { paid: 0, part: 0, gave: 0, got: 0 };
  const lines = [...entries].sort((a, b) => newestFirst(b, a)).flatMap((e): ExplainLine[] => {
    const x = effectsOf(e, g.currency).find((y) => y.person === person.id);
    if (!x) return [];
    balance += x.paid - x.part;
    if (isPayment(e)) { made.gave += x.paid; made.got += x.part; } else { made.paid += x.paid; made.part += x.part; }
    return [{ id: e.id, kind: isPayment(e) ? "payment" : "cost", date: e.date, what: titleOf(e, g.people), paid: dec(x.paid), part: dec(x.part), change: dec(x.paid - x.part), balance: dec(balance) }];
  });
  return { person: person.name, group: g.name, currency: g.currency, balance: dec(balance), state: sentence(person, balance, g.currency, sayIn(g.currency)), made: { paid: dec(made.paid), part: dec(made.part), gave: dec(made.gave), got: dec(made.got) }, lines };
}

// ------------------------------------------------------------------ to share

/** Plain text for a chat. There it is read by the others, so the person who keeps the group goes by `myName`, not "you". */
export function summary(g: Group, entries: readonly Entry[], withCosts: boolean, myName: string, today: string, /** What was spent in a period, put above who owes whom. Only its costs are listed then. */ totals?: { lines: string[]; from: string; to: string }): string {
  const people = g.people.map((p) => (p.me ? { id: p.id, name: myName } : p)), named: Group = { ...g, people }, say = sayIn(g.currency), { budget } = groupOut(g, entries, today);
  const moves = settle(balancesOf(g, entries));
  const by = settleWords(settleDay(g), today, dayName);
  const lines = [g.name, "", ...(totals ? [...totals.lines, "", "To settle now:"] : []), ...(moves.length ? [...moves.map((m) => payOut(m, named, say).text), ...(by ? ["", `${by}.`] : [])] : [entries.length ? "Everyone is even." : "No costs yet."])];
  const listed = totals ? entries.filter((e) => e.date >= totals.from && e.date <= totals.to) : entries;
  if (withCosts && listed.length) {
    const total = listed.reduce((n, e) => n + (isPayment(e) ? 0 : worthOf(e, g.currency)), 0);
    lines.push("", `Costs, ${say(total, g.currency)} in all:`, ...(budget && !totals ? [`${budgetSpent(budget, g.currency, say, today)}.`] : []));
    for (const e of [...listed].sort((a, b) => newestFirst(b, a))) {
      const day = dayName(e.date, today);
      lines.push(isPayment(e) ? `${day}: ${titleOf(e, people)} ${say(e.amount, g.currency)}` : `${day}: ${e.what}, ${say(worthOf(e, g.currency), g.currency)}. ${[aboutCost(e, people), otherWords({ ...e, ...e.other }, g.currency, say)].filter(Boolean).join(", ")}`);
    }
  }
  return lines.join("\n");
}

/** A cell that starts like this can run as a formula in a spreadsheet. An apostrophe in front keeps it text. */
const FORMULA = /^\s*'*[=+\-@\t\r|]/;
const cell = (text: string): string => `"${(FORMULA.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;

/** The last column: how a cost is split and that it comes every month, where the columns before it cannot say it. files.ts reads it back. */
export const KEPT = "Kept by Mini";
function keptOf(e: Entry, g: Group, monthly?: number): string {
  if (isPayment(e) || (!monthly && !e.category && e.split === "equally" && e.paid.length === 1 && !g.people.some((p) => p.name.includes(",")))) return "";
  const named = (shares: readonly Share[]): [string, number][] => shares.map(([id, n]) => [nameOf(g, id), n]);
  return cell(JSON.stringify({ paid: named(e.paid), split: e.split, of: named(e.of), ...(e.items ? { items: e.items.map((i) => [i.what, i.amount, i.for.map((id) => nameOf(g, id))]) } : {}), ...(monthly ? { monthly } : {}), ...(e.category ? { category: e.category } : {}) }));
}

/** Every entry as one row, oldest first, with a column for each person: what it did to their balance. The columns add up to the balances. */
export function toCsv(g: Group, entries: readonly Entry[]): string {
  const { digits } = currencyOf(g.currency), fixed = (n: number): string => toDecimal(n, g.currency).toFixed(digits);
  // Only the last of each kind is said to come again: the ones before it did.
  const next = comingUp(entries);
  const names = (ids: readonly string[]): string => ids.map((id) => nameOf(g, id)).join(", ");
  const rows = [...entries].sort((a, b) => newestFirst(b, a)).map((e) => {
    const effects = effectsOf(e, g.currency), other = isPayment(e) ? undefined : e.other;
    return [
      e.date, isPayment(e) ? "Payment" : "Cost", cell(isPayment(e) ? "" : e.what), cell(isPayment(e) ? nameOf(g, e.from) : names(e.paid.map(([id]) => id))), cell(isPayment(e) ? nameOf(g, e.to) : names(e.of.map(([id]) => id))),
      fixed(isPayment(e) ? e.amount : worthOf(e, g.currency)), g.currency,
      ...(other && !isPayment(e) ? [toDecimal(e.amount, other.currency).toFixed(currencyOf(other.currency).digits), other.currency, cell(`1 ${other.flipped ? g.currency : other.currency} = ${other.rate} ${other.flipped ? other.currency : g.currency}`)] : ["", "", ""]),
      cell(e.note ?? ""), ...g.people.map((p) => { const x = effects.find((y) => y.person === p.id); return fixed(x ? x.paid - x.part : 0); }), keptOf(e, g, !isPayment(e) && next.has(e.id) ? e.monthly : undefined),
    ].join(",");
  });
  const head = ["Date", "Kind", "What", "Paid by", "For", "Amount", "Currency", "Amount as paid", "Currency as paid", "Rate", "Note", ...g.people.map((p) => cell(p.name)), KEPT].join(",");
  // A byte-order mark, so a spreadsheet reads accents and currency signs as they are.
  return `\uFEFF${[head, ...rows].join("\r\n")}\r\n`;
}

// ------------------------------------------------------------------ the widget and the launcher

const WIDGET_GROUPS = 6;
/** Groups with something to settle first, then the ones changed last. */
export const inOrder = (groups: readonly Group[]): Group[] => [...groups].sort((a, b) => Number(b.sums.payments > 0) - Number(a.sums.payments > 0) || b.changed - a.changed);

export function balancesWidget(groups: readonly Group[], app: string): WidgetData {
  const title = "Shared costs", open = groups.reduce((n, g) => n + g.sums.payments, 0);
  const glance = { text: open ? `${open} to settle` : "Nothing to settle", icon: "users" };
  if (!groups.length) return { kind: "empty", title, glance, empty: { text: "No groups yet. Open Shared costs to start one." } };
  const more = groups.length - WIDGET_GROUPS;
  return {
    kind: "list", title, glance, unit: open ? "to settle" : groups.length === 1 ? "group" : "groups", value: open || groups.length,
    items: inOrder(groups).slice(0, WIDGET_GROUPS).map((g) => {
      const row = groupRow(g);
      return { id: g.id, title: g.name, subtitle: [mineOr(g, row), confirmWords(row.toConfirm), checkWords(row.toCheck)].filter(Boolean).join(". "), icon: "users", open: { app, view: "main", params: { group: g.id } } };
    }),
    ...(more > 0 ? { footer: { text: `${more} more in Shared costs`, open: { app, view: "main" } } } : {}),
  };
}

/** A launcher answer holds at most 200 rows. */
const LAUNCHER_FOUND = 200;
/** For the launcher's search: a group by its name or by who is in it. Return opens it, and nothing here changes anything. */
export function findScreen(groups: readonly Group[]): LauncherAnswer {
  return {
    screen: "list", placeholder: "Find a group", empty: { title: "No groups yet", text: "Open Shared costs and make a group with the people you share costs with." },
    items: inOrder(groups).slice(0, LAUNCHER_FOUND).map((g): LauncherItem => ({
      id: g.id, title: g.name, subtitle: mineOr(g, groupRow(g)), icon: "users", keywords: g.people.filter((p) => !p.me).map((p) => p.name).slice(0, 12),
      actions: [{ do: "open", title: "Open group", icon: "users", view: "main", params: { group: g.id } }],
    })),
  };
}

const LAUNCHER_PAYMENTS = 6;
export function balancesScreen(groups: readonly { group: Group; entries: readonly Entry[] }[], today: string): LauncherAnswer {
  if (!groups.length) return { screen: "list", items: [], empty: { title: "No groups yet", text: "Open Shared costs and make a group with the people you share costs with." } };
  return {
    screen: "list", placeholder: "Search groups",
    items: groups.map(({ group: g, entries }): LauncherItem => {
      const row = groupRow(g), out = groupOut(g, entries), newest = [...entries].sort(newestFirst)[0];
      return {
        id: g.id, title: g.name, subtitle: row.state, icon: "users", keywords: g.people.map((p) => p.name).slice(0, 12), ...(g.sums.entries && knowsMe(g) ? { tags: [{ text: row.mine }] } : {}),
        detail: {
          text: out.payments.length ? out.payments.map((p) => p.text).join("\n") : `${row.state}.`,
          facts: [{ label: "People", value: String(g.people.length) }, { label: "Costs in all", value: plainMoney(g.sums.total, g.currency) }, ...(newest ? [{ label: "Last entry", value: capital(dayInWords(newest.date, today)) }] : [])],
        },
        actions: [
          { do: "open", title: "Open group", icon: "users", view: "main", params: { group: g.id } },
          // What a team shares is changed in the open app only.
          ...(g.team ? [] : out.payments).slice(0, LAUNCHER_PAYMENTS).map((p) => ({ do: "run" as const, title: `Paid: ${p.text}`, icon: "check", action: "sharedcosts.payment.add.v1", input: { group: g.id, from: p.from, to: p.to, amount: p.amount, owed: true }, after: "refresh" as const })),
          ...(g.team?.unread ? [] : [{ do: "copy" as const, title: "Copy who pays whom", icon: "copy", text: summary(g, entries, false, g.team ? g.people.find((p) => p.me)?.name ?? ME : ME, today) }]),
        ],
      };
    }),
  };
}
