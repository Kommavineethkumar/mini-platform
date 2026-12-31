// The actions of Shared costs. The one place that writes: the view, the launcher and the Agent all come through here, so they
// follow the same rules. The rules are in the pure modules beside this file; storage is in store.ts.
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { isStill, leftAs } from "@mini/sdk/undo";
import { datesInRange, type DatesInput, type DatesList, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";
import { type LinkedItem, linkedItems, mineId, mineKey, parseLinkedAsk, whoAsksLinked } from "@mini/sdk/linked";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { balancesScreen, balancesWidget, entryOut, type EntryOut, explain, type ExplainOut, findScreen, type GroupFull, type GroupOut, groupOut, type GroupRow, groupRow, inOrder, sayIn, summary, toCsv } from "./answers";
import { changedFields, type CostFields, costFrom, fieldsOf, paymentFrom, type PaymentFields, personIn, type Problem } from "./costs";
import { guessCurrency, isCurrency } from "@mini/types/currencies";
import { type Budget, budgetOf, toKeep } from "./budget";
import { type BudgetFields, budgetFrom, budgetIn, heldBudget } from "./budgetChange";
import { budgetNews, type BudgetOut, sharedLine } from "./budgetWords";
import { addDays, dayCount, dayInWords, dayOf, dayTitle, isDay, monthOf } from "./days";
import { type FileActions, fileActions } from "./fileActions";
import { andWords, type Cost, type Entry, forMe, type Group, GROUP_NAME_MAX, isPayment, isTripId, ME, nameProblem, ownNameProblem, NO_SUMS, oneLine, type Payment, PEOPLE_MAX, QUESTION_MAX, type Person, sumsOf, tally } from "./group";
import { type Ahead, costDates, costsAhead } from "./forSchedule";
import { plainMoney, toDecimal } from "./money";
import { insightsOf, isPeriod, type Period, PERIODS, type Range, rangeFrom } from "./insights";
import { insightsOut, type InsightsOut, labelOf, moneyOf } from "./insightsOut";
import { totalsLines } from "./insightsWords";
import { mineIn, type MineOut, whyNot } from "./mine";
import { comingUp, leftOf, leftWords, nextOf } from "./monthly";
import { owed, type OwedOut } from "./owed";
import { follow, putThere, type SpendingState, stateOf, takeAway, takeOut } from "./spending";
import { change, create, type Draft, keepMyName, listGroups, teamHere, myName, notRead, open, refuse, sweep, whichGroup } from "./store";
import { settle } from "./split";
import { countWord, NO_BUDGET } from "./words";

/** One of this app's own actions that takes a change back, for the launcher's Undo (docs/CONTRACT.md, "Undo from the bar"). */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
interface InGroup { group?: string }
/** A period by its name, or the first and the last day of one. */
interface InPeriod { period?: Period; from?: string; to?: string }
/** `spending`: what became of my share in Spending, when the change touched it. */
export interface Saved { entry: EntryOut; group: GroupRow; message: string; spending?: string; undo: Undo }
export interface GroupSaved { group: GroupRow; message: string; spending?: string; undo: Undo }

export type Actions = FileActions & {
  "sharedcosts.groups.list.v1": { input: { archived?: boolean }; output: { groups: GroupRow[]; archived: number; currency: string; myName: string | null } };
  "sharedcosts.balances.v1": { input: InGroup; output: GroupOut };
  "sharedcosts.owed.v1": { input: Record<string, never>; output: OwedOut };
  "sharedcosts.mine.v1": { input: { from: string; to: string }; output: MineOut };
  "sharedcosts.costs.list.v1": { input: InGroup & { limit?: number }; output: GroupFull };
  "sharedcosts.explain.v1": { input: InGroup & { person?: string }; output: ExplainOut };
  "sharedcosts.insights.v1": { input: InGroup & InPeriod & { /** The ids of the costs behind each figure. */ costs?: boolean; weekStart?: number }; output: InsightsOut };
  "sharedcosts.summary.v1": { input: InGroup & { costs?: boolean; myName?: string; /** What was spent, by kind and by person, for a period. */ totals?: boolean } & InPeriod; output: { text: string } };
  "sharedcosts.export.v1": { input: InGroup; output: { name: string; csv: string; rows: number } };
  "sharedcosts.cost.add.v1": { input: InGroup & CostFields; output: Saved };
  "sharedcosts.cost.update.v1": { input: { id: string; expected?: Record<string, unknown> } & CostFields; output: Saved };
  "sharedcosts.cost.again.v1": { input: { id: string }; output: Saved };
  "sharedcosts.cost.question.v1": { input: { id: string; text?: string; open?: boolean }; output: Saved };
  "sharedcosts.cost.answer.v1": { input: { id: string; right?: boolean }; output: Saved };
  "sharedcosts.payment.add.v1": { input: InGroup & PaymentFields & { /** Only when just this is owed now. */ owed?: boolean }; output: Saved };
  "sharedcosts.payment.update.v1": { input: { id: string; expected?: Record<string, unknown> } & PaymentFields; output: Saved };
  "sharedcosts.payment.confirm.v1": { input: { id: string; came?: boolean }; output: Saved };
  "sharedcosts.entry.delete.v1": { input: { id: string }; output: Saved };
  "sharedcosts.entry.restore.v1": { input: { id: string; /** False: its share was not in Spending when it was deleted. */ share?: boolean }; output: Saved };
  "sharedcosts.group.add.v1": { input: { name: string; people: string[]; currency?: string; trip?: string }; output: GroupSaved };
  "sharedcosts.group.update.v1": { input: { group: string; name?: string; currency?: string; archived?: boolean; intoSpending?: boolean; spendFrom?: string; trip?: string; settleBy?: string; expected?: Record<string, unknown> } & BudgetFields; output: GroupSaved };
  "sharedcosts.group.delete.v1": { input: { group: string }; output: GroupSaved };
  "sharedcosts.group.restore.v1": { input: { id: string }; output: GroupSaved };
  "sharedcosts.person.save.v1": { input: { group: string; person?: string; name: string; /** From the undo of a removal: the id they had. */ again?: string; /** Someone else who has the person's own name. */ other?: boolean; /** Whether they moved out or went home, or are back. */ hasLeft?: boolean; expected?: Record<string, unknown> }; output: GroupSaved };
  "sharedcosts.person.remove.v1": { input: { group: string; person: string }; output: GroupSaved };
  "sharedcosts.spending.state.v1": { input: InGroup; output: SpendingState };
  "sharedcosts.spending.set.v1": { input: { id: string; there?: boolean }; output: { id: string; message: string; undo?: Undo } };
  "sharedcosts.spending.write.v1": { input: InGroup; output: { written: number; message: string; more: boolean } };
  "sharedcosts.myname.set.v1": { input: { name: string }; output: { name: string } };
  "sharedcosts.dates.list.v1": { input: DatesInput; output: DatesList };
  "sharedcosts.coming.v1": { input: { to?: string }; output: { today: string; coming: Ahead[] } };
  "sharedcosts.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "sharedcosts.launcher.balances.v1": { input: Record<string, never>; output: LauncherAnswer };
  "sharedcosts.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
  "sharedcosts.widget.balances.v1": { input: Record<string, never>; output: WidgetData };
};

const APP = "dev.mini.sharedcosts";
const LIST_USUAL = 50;
/** The most days of one\'s own costs asked for at once. */
const MINE_DAYS = 400;
/** What is coming up, when no last day is named. */
const COMING_DAYS = 31;
const SCREEN_GROUPS = 20;

const today = (): string => dayOf(new Date());
const random = (): string => crypto.randomUUID().replaceAll("-", "").slice(0, 12);
/** An entry's id starts with its group's, so the id alone is enough to find it. */
/** Two people who press “Paid” on the same line at the same moment make one payment: its id follows from what is paid. */
function owedId(group: string, { from, to, amount }: Payment, entries: readonly Entry[]): string {
  for (let n = 1; ; n++) { const id = `${group}.${from}-${to}-${amount}-${n}`; if (!entries.some((e) => e.id === id)) return id; }
}
const newEntry = (group: string): { id: string; at: number } => ({ id: `${group}.${random()}`, at: Date.now() });
function groupOfEntry(id: unknown): string {
  const [group, rest] = typeof id === "string" ? id.trim().split(".") : [];
  if (!group || !rest) throw refuse("id is needed: sharedcosts.costs.list.v1 gives each entry's id.");
  return group;
}

/** The worker's `Intl` speaks English only, so the time zone is the best hint it has. */
function firstCurrency(): string {
  try { return guessCurrency([], new Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return guessCurrency([], undefined); }
}
function currencyFrom(given: unknown): string {
  const code = typeof given === "string" ? given.trim().toUpperCase() : "";
  if (!isCurrency(code)) throw refuse("The currency is a three-letter code in use today, like INR, EUR or USD.");
  return code;
}
/** Which trip a group's costs are for. An empty one takes the link away. */
function tripFrom(given: unknown): string | undefined {
  if (given === undefined || given === "") return undefined;
  if (!isTripId(given)) throw refuse("trip is a trip's id, as trips.list.v1 gives it.");
  return given;
}
/** The day a group agrees to settle up by. An empty one takes it away. */
function settleFrom(given: unknown): string | undefined {
  if (given === "") return undefined;
  if (!isDay(given)) throw refuse("The day to settle up by is a date like 2027-01-31.");
  return given;
}
function groupName(given: unknown): string {
  const name = typeof given === "string" ? oneLine(given) : "";
  if (!name) throw refuse("Give the group a name, like Weekend in Goa.");
  if (name.length > GROUP_NAME_MAX) throw refuse(`A group's name can be up to ${GROUP_NAME_MAX} characters.`);
  return name;
}

const withBudget = ({ budget: _budget, plan: _plan, ...g }: Group, b: Budget | null): Group => ({ ...g, ...toKeep(b) });
const must = <T>(r: { ok: T } | Problem): T => { if ("ok" in r) return r.ok; throw refuse(r.help); };
function person(d: Draft, given: unknown): Person {
  const p = personIn(d.group.people, given);
  if (typeof p === "string") throw refuse(p, "not_found");
  return p;
}
function inUse(d: Draft): void {
  if (d.group.archived) throw refuse(`“${d.group.name}” is archived. Take it out of the archive first.`, "conflict");
}

/** The answer to a change, made once the group's sums are worked out again. */
const saved = (d: Draft, e: Entry, verb: string, undo: Undo, was: BudgetOut | undefined = groupRow(d.group).budget) => (): Saved => {
  const entry = entryOut(e, d.group), say = sayIn(d.group.currency), group = groupRow(d.group), news = budgetNews(was, group.budget, group.currency, say, today());
  const amount = say(e.amount, isPayment(e) ? d.group.currency : e.other?.currency ?? d.group.currency), day = e.date === today() ? "" : `, ${dayInWords(e.date, today())}`;
  return { entry, group, message: `${verb} ${entry.what}, ${amount}${day}, in ${d.group.name}.${news && ` ${news}`}`, undo: { ...undo, title: undo.title.slice(0, 80) } };
};
/** The same answer once Spending follows the change: a group with the switch on, or a cost whose share is there. */
async function withSpending(ctx: WorkerCtx, r: Saved): Promise<Saved> {
  if (r.entry.kind !== "cost" || !(r.entry.inSpending || r.group.intoSpending)) return r;
  const { said, there } = await follow(ctx, r.group.id, r.entry.id), { inSpending: _was, ...entry } = r.entry;
  return { ...r, entry: there ? { ...entry, inSpending: true } : entry, ...(said ? { message: `${r.message} ${said}`, spending: said } : {}) };
}
/** What a group's own change can put back, as it stands. */
const groupHolds = (g: Group): Record<string, unknown> => ({ name: g.name, currency: g.currency, archived: !!g.archived, trip: g.trip ?? "", settleBy: g.settleBy ?? "", ...heldBudget(budgetOf(g), g.currency), intoSpending: g.spend !== undefined });
/** What puts an entry back: only the fields that changed, so that what is changed later stays. When one is there only before or only
 *  after, like a new way to split, they go back together. */
function whatChanged(before: object, after: object): object {
  const was = Object.entries(before), now = after as Record<string, unknown>, only = (f: object) => Object.fromEntries(Object.entries(f).filter(([k]) => !isStill({ [k]: now[k] }, before)));
  const alike = was.every(([k]) => k in after) && Object.keys(after).every((k) => k in before), some = alike ? only(before) : before;
  // A rate belongs to its currency, and goes when that changes: one that happens to be the same for both is given again.
  const back = "currency" in some ? { ...some, ...Object.fromEntries(was.filter(([k]) => k === "rate" || k === "rateOtherWay")) } : some;
  return Object.keys(back).length ? { ...back, expected: leftAs(alike ? only(after) : after) } : before;
}
/** The same shares, in whatever order. */
const alike = (a: Cost["of"], b: Cost["of"]): boolean => a.length === b.length && a.every(([id, n]) => b.some(([x, m]) => x === id && m === n));
/** An undo leaves alone what was changed again since. */
function asLeft(what: string, expected: unknown, now: object): void {
  if (!isStill(expected, now)) throw refuse(`${what} was changed again since, so it was left as it is.`, "conflict");
}
const groupSaved = (d: Draft, message: string, undo: Undo) => (): GroupSaved => ({ group: groupRow(d.group), message, undo: { ...undo, title: undo.title.slice(0, 80) } });

/** A payment as its writer leaves it. Whoever got the money knows that it came; with other money or people than before, nobody said so. */
function heard(p: Payment, { group }: Draft, was?: Payment): Payment {
  const me = group.people.find((x) => x.me), same = was && was.from === p.from && was.to === p.to && was.amount === p.amount;
  const got = same ? was.got : p.to === me?.id ? me.user : undefined;
  return got ? { ...p, got } : p;
}

/** A cost of a shared group that a question is about, and the person's id among the teammates. */
function asked(d: Draft, id: string): { e: Cost; me: string } {
  const e = d.entry(id), me = d.group.people.find((p) => p.me)?.user;
  if (isPayment(e)) throw refuse("That is a payment. A question is about a cost.");
  if (!d.group.team) throw refuse("Only you keep this group, so there is nobody to ask.", "conflict");
  if (!me) throw refuse("Say first who you are in this group.", "conflict");
  return { e, me };
}

function personAs({ hasLeft: had, ...p }: Person, name: string, hasLeft = !!had): Person { return { ...p, name, ...(hasLeft ? { hasLeft: true as const } : {}) }; }
/** A cost that comes every month is added like the last one, so with whoever has left where it would have to guess who takes over. */
function stillMonthly(d: Draft, id: string, name: string): string {
  const next = comingUp(d.entries), its = [...new Set(d.entries.flatMap((e) => (!isPayment(e) && next.has(e.id) && leftOf(e, d.group.people).still.includes(id) ? [e.what] : [])))];
  return its.length ? `${andWords(its)} still ${its.length === 1 ? "comes" : "come"} every month with ${name} in it: change that too.` : "";
}

const deleting = (e: Entry, what: string): Undo => ({ action: "sharedcosts.entry.delete.v1", input: { id: e.id }, title: `Take back ${what}` });

/** Reads the group whole, for the actions that only look. */
const look = async (ctx: WorkerCtx, given: unknown): Promise<Draft> => open(ctx, (await whichGroup(ctx, given)).id);

/** The same, for what would say something wrong about a shared group whose costs are not read yet. */
async function lookRead(ctx: WorkerCtx, given: unknown): Promise<Draft> {
  const d = await look(ctx, given);
  if (d.group.team?.unread) throw notRead(d.group);
  return d;
}

/** Where the money went in a period, all of time without one. */
function insightsIn(d: Draft, input: InPeriod | undefined, withIds = false, weekStart?: number): InsightsOut {
  const { period, from, to } = input ?? {};
  if (period !== undefined && !isPeriod(period)) throw refuse(`period is one of: ${PERIODS.join(", ")}. For other days give from and to.`);
  const chosen = from !== undefined || to !== undefined;
  if (chosen && period !== undefined) throw refuse("Give period alone, or from and to.");
  const range = chosen ? rangeFrom(from, to) : null;
  if (typeof range === "string") throw refuse(range);
  const asked: { period: Period } | Range = range ?? { period: period ?? "all" };
  const i = insightsOf(d.group, d.entries, asked, today(), Number.isInteger(weekStart) ? weekStart : undefined);
  return insightsOut(d.group, i, labelOf(asked, i.range, today()), withIds, budgetIn(d.group, d.entries, today(), period === "last-month" ? monthOf(i.range.from) : undefined));
}

export default defineWorker<Actions>({
  async "sharedcosts.groups.list.v1"(input, ctx) {
    const all = await listGroups(ctx), used = inOrder(all.filter((g) => !g.archived)), archived = all.filter((g) => g.archived);
    // A new group starts in the currency of the one used last.
    return { groups: [...used, ...(input?.archived ? archived : [])].map((g) => groupRow(g)), archived: archived.length, currency: all[0]?.currency ?? firstCurrency(), myName: await myName(ctx) };
  },

  async "sharedcosts.balances.v1"(input, ctx) {
    const d = await look(ctx, input?.group);
    return groupOut(d.group, d.entries);
  },

  async "sharedcosts.owed.v1"(_input, ctx) {
    const groups: GroupOut[] = [];
    for (const g of inOrder((await listGroups(ctx)).filter((g) => !g.archived && g.sums.payments > 0))) { const d = await open(ctx, g.id); groups.push(groupOut(d.group, d.entries)); }
    return owed(groups);
  },

  async "sharedcosts.mine.v1"(input, ctx) {
    const { from, to } = input ?? {};
    if (!isDay(from) || !isDay(to)) throw refuse("from and to are days written like 2026-12-03.");
    if (from > to || dayCount(to) - dayCount(from) > MINE_DAYS) throw refuse(from > to ? "from is after to." : `Ask for at most ${MINE_DAYS} days at once.`);
    const all: { group: Group; entries: readonly Entry[] }[] = [], leftOut: MineOut["leftOut"] = [];
    // An archived group's costs were paid all the same.
    for (const g of await listGroups(ctx)) {
      const why = whyNot(g);
      if (why) { if (!g.archived) leftOut.push({ group: g.name, why }); }
      else if (g.months.some((m) => m >= monthOf(from) && m <= monthOf(to))) { const d = await open(ctx, g.id); all.push({ group: d.group, entries: d.entries }); }
    }
    return mineIn(all, leftOut, from, to);
  },

  async "sharedcosts.costs.list.v1"(input, ctx) {
    const d = await look(ctx, input?.group), entries = d.entries, coming = comingUp(entries);
    const limit = typeof input?.limit === "number" && input.limit >= 1 ? Math.floor(input.limit) : LIST_USUAL;
    return { ...groupOut(d.group, entries), entries: entries.slice(0, limit).map((e) => { const next = coming.get(e.id); return { ...entryOut(e, d.group), ...(next ? { next } : {}) }; }), more: Math.max(0, entries.length - limit), lastPayer: d.group.people.find((p) => p.id === d.group.last)?.name ?? null };
  },

  async "sharedcosts.explain.v1"(input, ctx) {
    const d = await lookRead(ctx, input?.group);
    return explain(d.group, d.entries, person(d, input?.person ?? ME));
  },

  async "sharedcosts.insights.v1"(input, ctx) { return insightsIn(await lookRead(ctx, input?.group), input, input?.costs === true, input?.weekStart); },

  async "sharedcosts.summary.v1"(input, ctx) {
    const d = await lookRead(ctx, input?.group);
    const name = typeof input?.myName === "string" ? oneLine(input.myName) : "";
    // In a shared group the person has a name of their own already.
    const known = d.group.team ? d.group.people.find((p) => p.me)?.name : await myName(ctx);
    const own = name || known || ME, i = input?.totals === true ? insightsIn(d, input) : null;
    const totals = i && { lines: [...totalsLines(i, moneyOf(d.group.currency), (p) => (p.me ? own : p.name)), ...(i.budget ? ["", `${sharedLine(i.budget, i.currency, sayIn(i.currency), today(), !input?.from && (input?.period ?? "all") === "all")}.`] : [])], from: i.from, to: i.to };
    return { text: summary(d.group, d.entries, input?.costs === true, own, today(), totals ?? undefined) };
  },

  async "sharedcosts.export.v1"(input, ctx) {
    const d = await lookRead(ctx, input?.group), entries = d.entries;
    const name = d.group.name.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();
    return { name: `${name || "shared-costs"}.csv`, csv: toCsv(d.group, entries), rows: entries.length };
  },

  async "sharedcosts.cost.add.v1"(input, ctx) {
    const { group, ...fields } = input ?? {}, { id } = await whichGroup(ctx, group), kept = newEntry(id);
    return withSpending(ctx, await change(ctx, id, (d) => {
      inUse(d);
      const cost = must(costFrom(fields, d.group, today(), kept));
      d.put(cost);
      const [first] = cost.paid;
      if (cost.paid.length === 1 && first) d.group = { ...d.group, last: first[0] };
      return saved(d, cost, "Added", deleting(cost, cost.what));
    }));
  },

  async "sharedcosts.cost.update.v1"(input, ctx) {
    const { id, expected, ...fields } = input ?? {};
    return withSpending(ctx, await change(ctx, groupOfEntry(id), (d) => {
      const was = d.entry(id);
      if (isPayment(was)) throw refuse("That is a payment. Change it with sharedcosts.payment.update.v1.");
      const before = fieldsOf(was, d.group.currency);
      asLeft(was.what, expected, before);
      const cost: Cost = must(costFrom(changedFields(before, fields), d.group, today(), { id, at: was.at, ...(was.by ? { by: was.by } : {}), ...(was.spent ? { spent: was.spent } : {}), ...(was.monthly ? { monthly: was.monthly } : {}), ...(was.category ? { category: was.category } : {}) }));
      // Who takes a cent left over goes by the order of the shares, and a file may have brought another one than the group's.
      if (alike(cost.paid, was.paid)) cost.paid = was.paid;
      if (alike(cost.of, was.of)) cost.of = was.of;
      d.take(was);
      d.put(cost);
      return saved(d, cost, "Saved", { action: "sharedcosts.cost.update.v1", input: { id, ...whatChanged(before, fieldsOf(cost, d.group.currency)) }, title: `Put ${was.what} back as it was` });
    }));
  },

  async "sharedcosts.cost.again.v1"(input, ctx) {
    const id = input?.id, at = Date.now();
    return withSpending(ctx, await change(ctx, groupOfEntry(id), (d) => {
      inUse(d);
      const was = d.entry(id), next = isPayment(was) ? null : nextOf(was, d.group.people);
      if (!next) throw refuse("That does not come every month.");
      if (d.entries.some((e) => e.id === next.id)) throw refuse(`${next.what} is there already for that month.`, "conflict");
      const cost: Cost = { ...next, at };
      d.put(cost);
      const { out, still } = leftOf(was as Cost, d.group.people), names = (ids: string[]): string[] => ids.map((p) => d.group.people.find((x) => x.id === p)?.name ?? ""), left = leftWords({ out: names(out), still: names(still) });
      const done = saved(d, cost, "Added", deleting(cost, cost.what));
      return () => { const r = done(); return left ? { ...r, message: `${r.message} ${left}` } : r; };
    }));
  },

  async "sharedcosts.cost.question.v1"(input, ctx) {
    const id = input?.id, asking = input?.open !== false, text = typeof input?.text === "string" ? oneLine(input.text) : "";
    if (text.length > QUESTION_MAX) throw refuse(`A question can be up to ${QUESTION_MAX} characters.`);
    return change(ctx, groupOfEntry(id), (d) => {
      const { e, me } = asked(d, id), { question: was, ...cost } = e;
      if (asking) {
        if (was && !was.kept && was.by !== me) throw refuse("A teammate asks about this cost already.", "conflict");
        if (cost.by?.id === me) throw refuse("You wrote this down yourself, so change it instead.", "conflict");
      } else if (was?.by !== me) throw refuse("Only whoever asked can take a question back.", "conflict");
      const next: Cost = asking ? { ...cost, question: { by: me, ...(text ? { text } : {}) } } : cost;
      d.take(e);
      d.put(next);
      return asking ? saved(d, next, "Asked about", { action: "sharedcosts.cost.question.v1", input: { id, open: false }, title: "Take the question back" })
        : saved(d, next, "Took back the question about", { action: "sharedcosts.cost.question.v1", input: { id, ...(was?.text ? { text: was.text } : {}) }, title: "Ask again" });
    });
  },

  async "sharedcosts.cost.answer.v1"(input, ctx) {
    const id = input?.id, right = input?.right !== false;
    return change(ctx, groupOfEntry(id), (d) => {
      const { e, me } = asked(d, id);
      if (!e.question) throw refuse("Nobody asks about this cost any more.", "conflict");
      if (!forMe(e, d.group.people.find((p) => p.me))) throw refuse("Only whoever wrote the cost down or paid it can say that it is right.", "conflict");
      const { kept: _kept, ...question } = e.question, next: Cost = { ...e, question: right ? { ...question, kept: me } : question };
      d.take(e);
      d.put(next);
      return saved(d, next, right ? "Kept as it is:" : "Open again:", { action: "sharedcosts.cost.answer.v1", input: { id, right: !right }, title: right ? "Open the question again" : "Say again that it is right" });
    });
  },

  async "sharedcosts.payment.add.v1"(input, ctx) {
    const { group, owed: isOwed, ...fields } = input ?? {}, { id } = await whichGroup(ctx, group), kept = newEntry(id);
    return change(ctx, id, (d) => {
      inUse(d);
      let payment = heard(must(paymentFrom(fields, d.group, today(), kept)), d);
      if (isOwed) {
        const { people } = d.group, { from, to, amount } = payment;
        if (!settle(tally(d.group, d.entries).balances).some((m) => people[m.from]?.id === from && people[m.to]?.id === to && m.amount === amount)) throw refuse("That is not owed any more, so nothing was written down. Look at who pays whom again.", "conflict");
        payment = { ...payment, id: owedId(id, payment, d.entries) };
      }
      d.put(payment);
      return saved(d, payment, "Wrote down:", deleting(payment, "the payment"));
    });
  },

  async "sharedcosts.payment.update.v1"(input, ctx) {
    const { id, expected, ...fields } = input ?? {};
    return change(ctx, groupOfEntry(id), (d) => {
      const was = d.entry(id);
      if (!isPayment(was)) throw refuse("That is a cost. Change it with sharedcosts.cost.update.v1.");
      const held = (p: Payment): PaymentFields => ({ from: p.from, to: p.to, amount: toDecimal(p.amount, d.group.currency), date: p.date, note: p.note ?? "" }), before = held(was);
      asLeft("The payment", expected, before);
      const given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
      const payment = heard(must(paymentFrom({ ...before, ...given }, d.group, today(), { id, at: was.at, ...(was.by ? { by: was.by } : {}) })), d, was);
      d.take(was);
      d.put(payment);
      return saved(d, payment, "Saved:", { action: "sharedcosts.payment.update.v1", input: { id, ...whatChanged(before, held(payment)) }, title: "Put the payment back as it was" });
    });
  },

  async "sharedcosts.payment.confirm.v1"(input, ctx) {
    const id = input?.id, came = input?.came !== false;
    return change(ctx, groupOfEntry(id), (d) => {
      const { got: _got, ...was } = { got: undefined, ...d.entry(id) }, me = d.group.people.find((p) => p.me);
      if (!isPayment(was)) throw refuse("That is a cost. Only a payment is confirmed.");
      if (!d.group.team) throw refuse("Only you keep this group, so there is nobody to confirm it to.", "conflict");
      if (!me?.user || was.to !== me.id) throw refuse("Only whoever got a payment can confirm it.", "conflict");
      const payment: Payment = came ? { ...was, got: me.user } : was;
      d.take(was);
      d.put(payment);
      return saved(d, payment, came ? "Confirmed:" : "Not confirmed any more:", { action: "sharedcosts.payment.confirm.v1", input: { id, came: !came }, title: came ? "Take the confirmation back" : "Confirm the payment again" });
    });
  },

  async "sharedcosts.entry.delete.v1"(input, ctx) {
    const id = input?.id;
    const r = await change(ctx, groupOfEntry(id), (d) => {
      const e = d.entry(id);
      d.take(e);
      d.bin(e);
      const out = entryOut(e, d.group);
      return saved(d, e, "Deleted", { action: "sharedcosts.entry.restore.v1", input: { id }, title: `Bring back ${out.what}` });
    });
    if (!r.entry.inSpending) return r;
    const { removed, said } = await takeAway(ctx, id);
    return { ...r, undo: { ...r.undo, input: { id, ...(removed ? {} : { share: false }) } }, ...(said ? { spending: said, message: `${r.message} ${said}` } : {}) };
  },

  async "sharedcosts.entry.restore.v1"(input, ctx) {
    const id = input?.id, group = groupOfEntry(id);
    const r = await change(ctx, group, (d) => {
      const were = d.group.people.length, e = d.unbin(id), back = d.group.people.slice(were).map((p) => p.name);
      d.put(e);
      const answer = saved(d, e, "Brought back", deleting(e, entryOut(e, d.group).what));
      return back.length ? () => { const r = answer(); return { ...r, message: `${r.message} ${andWords(back)} ${back.length === 1 ? "is" : "are"} back in the group with it.` }; } : answer;
    });
    if (!r.entry.inSpending) return withSpending(ctx, r);
    // Its share comes back when it was taken out with it, and not when the person had taken it out before.
    if (input.share === false) return r;
    const d = await open(ctx, group), e = d.entry(id);
    try { if (!isPayment(e)) await putThere(ctx, e, d.group); return r; } catch (err) { const spending = `Your share did not come back into Spending. ${(err as Error).message}`; return { ...r, spending, message: `${r.message} ${spending}` }; }
  },

  async "sharedcosts.group.add.v1"(input, ctx) {
    const name = groupName(input?.name);
    if (!Array.isArray(input.people)) throw refuse("people is a list of names, without your own.");
    const people: Person[] = [{ id: "me", name: ME, me: true }], mine = await myName(ctx);
    for (const given of input.people) {
      const who = typeof given === "string" ? oneLine(given) : "", problem = nameProblem(who, people) ?? ownNameProblem(who, mine);
      if (problem) throw refuse(problem);
      people.push({ id: `p_${random()}`, name: who });
    }
    if (people.length < 2) throw refuse("Add at least one other person.");
    if (people.length > PEOPLE_MAX) throw refuse(`A group can have up to ${PEOPLE_MAX} people.`);
    await sweep(ctx);
    const currency = input.currency === undefined ? (await listGroups(ctx))[0]?.currency ?? firstCurrency() : currencyFrom(input.currency);
    const trip = tripFrom(input.trip), group: Group = { id: `g_${random()}`, name, currency, people, months: [], changed: Date.now(), sums: NO_SUMS, ...(trip ? { trip } : {}) };
    await create(ctx, group);
    return { group: groupRow(group), message: `Made ${name}, with ${countWord(people.length, "person", "people")}.`, undo: { action: "sharedcosts.group.delete.v1", input: { group: group.id }, title: `Delete ${name}` } };
  },

  async "sharedcosts.group.update.v1"(input, ctx) {
    const { id } = await whichGroup(ctx, input?.group ?? "");
    return change(ctx, id, (d) => {
      const was = d.group, before: Record<string, unknown> = { group: id };
      asLeft(was.name, input.expected, groupHolds(was));
      let said = "Saved", also = "";
      if (input.name !== undefined) { before.name = was.name; d.group = { ...d.group, name: groupName(input.name) }; }
      if (input.currency !== undefined) {
        const code = currencyFrom(input.currency);
        // A teammate may be adding the first cost at this moment, and its amount would change its meaning.
        if (code !== was.currency && was.team) throw refuse("The currency stays as it is while a group is shared. Give a cost its own currency and rate.", "conflict");
        if (code !== was.currency && d.entries.length) throw refuse("The currency stays as it is once a group has costs. Start a new group for another one, or give a cost its own currency and rate.", "conflict");
        before.currency = was.currency;
        d.group = { ...d.group, currency: code };
        // 50,000 rupees are not 50,000 dollars.
        if (code !== was.currency && budgetOf(was) && input.budget === undefined) { Object.assign(before, heldBudget(budgetOf(was), was.currency)); d.group = withBudget(d.group, null); also = ` ${NO_BUDGET}`; }
      }
      if (input.archived !== undefined) {
        const { archived, ...rest } = d.group;
        before.archived = !!archived;
        d.group = input.archived ? { ...rest, archived: true } : rest;
        said = input.archived ? "Archived" : "Took out of the archive:";
      }
      if (input.trip !== undefined) {
        const trip = tripFrom(input.trip), { trip: linked, ...rest } = d.group;
        before.trip = linked ?? "";
        d.group = trip ? { ...rest, trip } : rest;
      }
      if (input.settleBy !== undefined) {
        const day = settleFrom(input.settleBy), { settleBy: had, ...rest } = d.group;
        before.settleBy = had ?? "";
        d.group = day ? { ...rest, settleBy: day } : rest;
        // Else the day would be set and never show. Putting back an older one is fine.
        if (day && day >= today()) { const sums = sumsOf(d.group, d.entries); if (sums.payments && sums.met) throw refuse("What is owed now is for costs after that day. Pick a later day.", "conflict"); }
        said = day ? `To settle by ${dayInWords(day, today())}:` : "No day to settle up by any more:";
      }
      const budget = budgetFrom(input, budgetOf(d.group), d.group.currency, today());
      if (typeof budget === "string") throw refuse(budget);
      if (budget !== undefined) {
        Object.assign(before, heldBudget(budgetOf(was), was.currency));
        d.group = withBudget(d.group, budget);
        said = budget ? `A budget of ${plainMoney(budget.amount, d.group.currency)}${budget.each ? " for each person" : ""}${budget.since ? " a month" : ""}:` : "No budget any more:";
      }
      if (input.intoSpending !== undefined) {
        const { spend, ...rest } = d.group;
        // An undo starts on the day that it had, and not today: what came in between is not left out.
        const from = spend ?? (isDay(input.spendFrom) && input.spendFrom < today() ? input.spendFrom : today());
        before.intoSpending = spend !== undefined;
        if (spend) before.spendFrom = spend;
        d.group = input.intoSpending ? { ...rest, spend: from } : rest;
        said = input.intoSpending ? `From ${dayInWords(from, today())}, your shares go into Spending:` : "Your shares no longer go into Spending by themselves:";
      }
      return groupSaved(d, `${said} ${d.group.name}.${also}`, { action: "sharedcosts.group.update.v1", input: { ...before, expected: Object.fromEntries(Object.entries(groupHolds(d.group)).filter(([k]) => k in before)) }, title: `Put ${was.name} back as it was` });
    });
  },

  async "sharedcosts.group.delete.v1"(input, ctx) {
    const { id } = await whichGroup(ctx, input?.group ?? "");
    return change(ctx, id, (d) => {
      if (d.group.team) throw refuse(`“${d.group.name}” is shared with ${d.group.team.place}. Stop sharing it first.`, "conflict");
      d.group = { ...d.group, deleted: Date.now() };
      const answer = groupSaved(d, `Deleted ${d.group.name}.`, { action: "sharedcosts.group.restore.v1", input: { id }, title: `Bring back ${d.group.name}` });
      // They are what I spent, with or without the group.
      return d.entries.some((e) => !isPayment(e) && e.spent) ? () => ({ ...answer(), spending: "Your shares stay in Spending." }) : answer;
    });
  },

  async "sharedcosts.group.restore.v1"(input, ctx) {
    const id = typeof input?.id === "string" ? input.id : "";
    return change(ctx, id, (d) => {
      const { deleted: _gone, ...rest } = d.group;
      d.group = rest;
      return groupSaved(d, `Brought back ${d.group.name}.`, { action: "sharedcosts.group.delete.v1", input: { group: id }, title: `Delete ${d.group.name}` });
    }, { deletedToo: true });
  },

  async "sharedcosts.person.save.v1"(input, ctx) {
    const { id } = await whichGroup(ctx, input?.group ?? ""), fresh = `p_${random()}`;
    const name = typeof input.name === "string" ? oneLine(input.name) : "", mine = input.person === undefined && !input.other && !input.again ? await myName(ctx) : null;
    return change(ctx, id, (d) => {
      const was = input.person === undefined ? undefined : person(d, input.person);
      if (was?.me && !d.group.team) throw refuse("You stay “Me” here. The name for texts you share is asked when you copy a summary.");
      // Somebody who was removed comes back as the one they were, so what was done before that can be taken back too.
      if (was) asLeft(was.name, input.expected, { name: was.name, hasLeft: !!was.hasLeft });
      if (!was && input.hasLeft && !input.again) throw refuse("Say in person who has left.");
      const who = typeof input.again === "string" && /^p_[0-9a-f]{12}$/.test(input.again) && !d.group.people.some((p) => p.id === input.again) ? input.again : fresh;
      const problem = nameProblem(name, d.group.people.filter((p) => p.id !== was?.id && (!p.me || d.group.team))) ?? (d.group.team ? null : ownNameProblem(name, mine));
      if (problem) throw refuse(problem, "conflict");
      if (!was && d.group.people.length >= PEOPLE_MAX) throw refuse(`A group can have up to ${PEOPLE_MAX} people.`, "conflict");
      d.group = { ...d.group, people: was ? d.group.people.map((p) => (p.id === was.id ? personAs(p, name, input.hasLeft) : p)) : [...d.group.people, personAs({ id: who, name }, name, input.hasLeft)] };
      if (was && input.hasLeft !== undefined && input.hasLeft !== !!was.hasLeft) {
        const undo: Undo = { action: "sharedcosts.person.save.v1", input: { group: id, person: was.id, name: was.name, hasLeft: !!was.hasLeft, expected: { name, hasLeft: input.hasLeft } }, title: input.hasLeft ? `Put ${name} back` : `${name} has left again` };
        return groupSaved(d, input.hasLeft ? [`${name} has left ${d.group.name}. New costs are not split with ${name}, and what is owed stays.`, stillMonthly(d, was.id, name)].filter(Boolean).join(" ") : `${name} is back in ${d.group.name} and joins new costs again.`, undo);
      }
      return was ? groupSaved(d, `${was.name} is now ${name}.`, { action: "sharedcosts.person.save.v1", input: { group: id, person: was.id, name: was.name, expected: { name } }, title: `Call ${name} ${was.name} again` })
        : groupSaved(d, `Added ${name} to ${d.group.name}. ${name} joins new costs, not the ones before.`, { action: "sharedcosts.person.remove.v1", input: { group: id, person: who }, title: `Remove ${name}` });
    });
  },

  async "sharedcosts.person.remove.v1"(input, ctx) {
    const { id } = await whichGroup(ctx, input?.group ?? "");
    return change(ctx, id, (d) => {
      const p = person(d, input.person), used = tally(d.group, d.entries).named[d.group.people.indexOf(p)] ?? 0;
      if (p.me && !d.group.team) throw refuse("You keep this group, so you stay in it. Leave yourself out of a cost instead.", "conflict");
      if (used) throw refuse(`${p.name} is in ${countWord(used, "entry", "entries")}, so ${p.name} stays in the group. Without ${p.name} those would no longer add up.`, "conflict");
      if (d.group.people.length <= 2) throw refuse("A group needs at least one other person.", "conflict");
      d.group = { ...d.group, people: d.group.people.filter((x) => x.id !== p.id) };
      return groupSaved(d, `Removed ${p.name} from ${d.group.name}.`, { action: "sharedcosts.person.save.v1", input: { group: id, name: p.name, again: p.id, ...(p.hasLeft ? { hasLeft: true } : {}) }, title: `Add ${p.name} again` });
    });
  },

  async "sharedcosts.spending.state.v1"(input, ctx) { return stateOf(ctx, await whichGroup(ctx, input?.group)); },

  async "sharedcosts.spending.set.v1"(input, ctx) {
    const id = input?.id, there = input?.there !== false, d = await open(ctx, groupOfEntry(id)), e = d.entry(id);
    if (isPayment(e)) throw refuse("A payment settles what was spent already, so it does not go into Spending. Choose a cost.");
    const back = (title: string): { undo: Undo } => ({ undo: { action: "sharedcosts.spending.set.v1", input: { id, there: !there }, title: title.slice(0, 80) } });
    if (there) return await putThere(ctx, e, d.group) ? { id, message: `Your share of ${e.what} is in Spending now.`, ...back(`Take ${e.what} out of Spending`) } : { id, message: `Your share of ${e.what} is in Spending already.` };
    return await takeOut(ctx, e, d.group) ? { id, message: `Your share of ${e.what} is taken out of Spending.`, ...back(`Add ${e.what} to Spending again`) } : { id, message: `Your share of ${e.what} stays in Spending, because you changed it there.` };
  },

  async "sharedcosts.spending.write.v1"(input, ctx) {
    const { id } = await whichGroup(ctx, input?.group), { added, more } = await follow(ctx, id);
    return { written: added, message: added ? `${countWord(added, "share")} written into Spending.` : "", more };
  },

  async "sharedcosts.myname.set.v1"(input, ctx) {
    const name = typeof input?.name === "string" ? oneLine(input.name).slice(0, 40) : "";
    await keepMyName(ctx, name);
    return { name };
  },

  ...fileActions(random),

  async "sharedcosts.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input), groups: Draft[] = [];
    for (const g of await listGroups(ctx)) if (!g.archived) groups.push(await open(ctx, g.id));
    return { icon: "users", dates: datesInRange(costDates(groups, range, today()), range) };
  },

  async "sharedcosts.coming.v1"(input, ctx) {
    const day = today(), to = input?.to === undefined ? addDays(day, COMING_DAYS) : input.to, groups: Draft[] = [];
    if (!isDay(to)) throw refuse("to is a day written like 2026-12-31.");
    if (dayCount(to) - dayCount(day) > MINE_DAYS) throw refuse(`Ask for at most ${MINE_DAYS} days ahead.`);
    for (const g of await listGroups(ctx)) if (!g.archived) groups.push(await open(ctx, g.id));
    return { today: day, coming: costsAhead(groups, to, day).filter((c) => c.date <= to).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)) };
  },

  // By name and day, never an amount or who pays. A group that is shared, or taken back, answers to the key it had before as well. Of what a team shares only the groups: a cost there has no key that the team knows.
  async "sharedcosts.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const ask = parseLinkedAsk(input), keys = "keys" in ask ? ask.keys : null, most = keys ? keys.length : "limit" in ask ? ask.limit : 0, now = today();
    const groups = await listGroups(ctx, keys ? [...new Set(keys.map((k) => (mineId(k) ?? k).split(".")[0] ?? ""))] : undefined), own = groups.filter((g) => !g.team);
    const found = linkedItems(input, [...own.map((g) => ({ key: mineKey(g.id), was: [g.id], title: g.name, kind: "Group" })), ...(await teamHere(ctx, groups)).map((g) => ({ key: g.id, was: [mineKey(g.id)], title: g.name, kind: "Group", detail: `Shared with ${g.team?.place}` }))]).items;
    // Costs take a read for each group, so only the groups that the keys name are read, or by words the ones in use last, until there are enough.
    for (const g of keys ? own.filter((g) => keys.some((k) => k.startsWith(mineKey(`${g.id}.`)))) : own.filter((g) => !g.archived).slice(0, SCREEN_GROUPS)) {
      if (found.length >= most) break;
      found.push(...linkedItems(input, (await open(ctx, g.id)).entries.flatMap((e) => (isPayment(e) ? [] : [{ key: mineKey(e.id), title: e.what, kind: "Cost", detail: `${dayTitle(e.date, now)}, ${g.name}` }]))).items);
    }
    return { items: found.slice(0, most) };
  },

  async "sharedcosts.launcher.balances.v1"(_input, ctx) {
    const groups = inOrder((await listGroups(ctx)).filter((g) => !g.archived)).slice(0, SCREEN_GROUPS);
    const drafts = [];
    for (const g of groups) drafts.push(await open(ctx, g.id));
    return balancesScreen(drafts, today());
  },

  // Every group in use, by what is kept of its sums: Mini picks the ones that have the words, and no group's costs are read for it.
  async "sharedcosts.launcher.find.v1"(_input, ctx) {
    return findScreen((await listGroups(ctx)).filter((g) => !g.archived));
  },

  async "sharedcosts.widget.balances.v1"(_input, ctx) {
    return balancesWidget((await listGroups(ctx)).filter((g) => !g.archived), APP);
  },
});
