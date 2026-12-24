// What a trip costs is kept by the person's Shared costs, when that app is here and on: one group for the trip. Trips reads that group and
// opens it. A cost is saved there and only there, by the person.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Someone } from "./people";
import { useHere } from "./neighbours";
import { explain } from "./shared";
import type { BookingOut, TripOut } from "./worker";

const APP = "dev.mini.sharedcosts", LATEST = 5;

/** A trip's group, as Shared costs lists it. */
export interface CostGroup {
  id: string; name: string; currency: string; costs: number; total: number;
  /** The person's own balance, in words. */
  mine: string;
  shared?: { with: string; by: string; mine: boolean; notRead?: boolean };
  /** What the group wants to spend in all, once somebody set it there. */
  budget?: { amount: number; left: number; text: string };
}
/** The budget in words, with the amounts as this view writes them. */
export function budgetText({ total, currency, budget }: Pick<CostGroup, "total" | "currency"> & { budget: { amount: number; left: number } }, say = money): string {
  const all = say(budget.amount, currency), { left } = budget;
  if (!total) return `The budget is ${all}`;
  return left > 0 ? `${say(total, currency)} of the ${all} budget spent, ${say(left, currency)} left` : left ? `${say(-left, currency)} over the ${all} budget` : `All of the ${all} budget is spent`;
}
export interface CostLine { id: string; kind: string; date: string; what: string; about: string; amount: number; currency: string }
export interface TripCosts {
  /** Undefined while it is being read, null when the trip has no group yet. */
  group: CostGroup | null | undefined;
  latest: CostLine[]; error: string;
  reload: () => void;
  /** Opens Shared costs with a form filled in; without a group, it asks there for one first. */
  add: (booking?: BookingOut) => void;
  /** Opens Shared costs to start the trip's group. */
  start: () => void;
  open: () => void;
}

/** What Shared costs is told about a booking: what it was for, its day once that has come, who booked it, and whom it is for when that is not everyone. */
export function costOf(b: BookingOut, today: string, people: readonly Someone[] = []): { what: string; date?: string; paidBy?: string; splitBetween?: string[] } {
  const by = people.find((p) => p.id === b.who), said = (p: Someone): string => (p.you ? "me" : p.name), its = people.filter((p) => b.for?.includes(p.id));
  return { what: b.title, ...(b.from && b.from <= today ? { date: b.from } : {}), ...(by ? { paidBy: said(by) } : {}), ...(its.length ? { splitBetween: its.map(said) } : {}) };
}

/** The costs of one trip. Null without Shared costs, undefined until that is known. They are read only while they are `shown`. Outside a team
 *  (`alone`), a team's groups stay out of sight. */
export function useTripCosts(data: TripOut, alone: boolean, shown: boolean): TripCosts | null | undefined {
  const here = useHere(APP), { trip, today, people = [] } = data;
  const [state, setState] = useState<Pick<TripCosts, "group" | "latest" | "error">>({ group: undefined, latest: [], error: "" });
  const turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const { groups } = await mini.call<{ groups: (CostGroup & { trip?: string })[] }>("sharedcosts.groups.list.v1", {});
      const its = groups.filter((g) => g.trip === trip.id && !(alone && g.shared)), group = its.find((g) => g.shared) ?? its[0] ?? null;
      const latest = group?.costs ? (await mini.call<{ entries: CostLine[] }>("sharedcosts.costs.list.v1", { group: group.id, limit: LATEST })).entries : [];
      if (mine === turn.current) setState({ group, latest, error: "" });
    } catch (e) {
      if (mine === turn.current) setState((s) => ({ ...s, error: explain(e) }));
    }
  }, [trip.id, alone]);
  // Another app's changes are not announced here. The costs are read when the tab opens, and whenever the person comes back to it.
  useEffect(() => {
    if (!here || !shown) return;
    void reload();
    const again = () => void reload(), offs = [mini.on("visibility", (visible) => { if (visible) again(); }), mini.on("context", again)];
    window.addEventListener("focus", again);
    return () => { turn.current++; window.removeEventListener("focus", again); for (const off of offs) off(); };
  }, [here, shown, reload]);
  if (!here) return here === undefined ? undefined : null;
  const show = (params: Record<string, unknown>) => mini.ui.openView({ app: APP, view: "main", params });
  const forTrip = { id: trip.id, name: trip.name, people: people.filter((p) => !p.you).map((p) => p.name) };
  return {
    ...state, reload: () => void reload(),
    add: (b) => show({ forTrip: { ...forTrip, cost: b ? costOf(b, today, people) : { what: "" } } }),
    start: () => show({ forTrip }),
    open: () => show(state.group ? { group: state.group.id } : {}),
  };
}

/** An amount as the person's own computer writes it. English written elsewhere groups rupees in thousands; people who use rupees read lakhs. */
export function money(amount: number, currency: string, language: string | undefined = typeof navigator === "undefined" ? undefined : navigator.language): string {
  try {
    return new Intl.NumberFormat(currency === "INR" && /^en\b/.test(language ?? "en") ? "en-IN" : language, { style: "currency", currency, currencyDisplay: "narrowSymbol", ...(Number.isInteger(amount) ? { maximumFractionDigits: 0 } : {}) }).format(amount);
  } catch { return `${currency} ${amount}`; }
}
