// Who owes whom, in every group in use at once, to keep in a note or to read out. One group's balances are sharedcosts.balances.v1. Pure.
import type { GroupOut, PayOut } from "./answers";

export interface OwedOut { groups: { id: string; name: string; payments: PayOut[] }[]; count: number; text: string }

export function owed(all: readonly GroupOut[]): OwedOut {
  const groups = all.filter((g) => g.payments.length).map(({ id, name, payments }) => ({ id, name, payments }));
  return { groups, count: groups.reduce((n, g) => n + g.payments.length, 0), text: groups.map((g) => `### ${g.name}\n\n${g.payments.map((p) => `- ${p.text}`).join("\n")}`).join("\n\n") };
}
