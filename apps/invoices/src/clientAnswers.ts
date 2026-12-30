// The answer about a client as the view reads it: amounts back in whole parts, so they are written in the person's own language. Pure.
import { minorOf } from "./answers";
import type { ClientPageOut, StatementOut } from "./clientActions";
import type { StatementSheet } from "./statement";
import type { SetupOut } from "./worker";

export function statementIn(s: StatementOut, of: Pick<ClientPageOut, "name" | "address" | "taxNumber">, me: SetupOut["details"]): StatementSheet {
  const minor = (n: number): number => minorOf(n, s.currency);
  return {
    currency: s.currency, from: s.from, to: s.to, before: minor(s.before), invoiced: minor(s.invoiced), paid: minor(s.paid), credited: minor(s.credited ?? 0), refunded: minor(s.givenBack ?? 0), balance: minor(s.balance), overdue: s.overdue === null ? null : minor(s.overdue),
    rows: s.entries.map((e) => ({ ...e, amount: minor(e.amount), balance: minor(e.balance) })), me, client: { name: of.name, address: of.address, taxNumber: of.taxNumber },
  };
}
