// The coming payments as a list to keep in a note, or to read out: one line for each, what they come to, and what must be decided
// soon. Pure.
import { capital, type Decision, type Say } from "./outlook";

interface Payment { name: string; when: string; amount: number; estimated: boolean }

export function paymentsText(payments: readonly Payment[], total: number, decisions: readonly Decision[], say: Say): string {
  const parts = [
    payments.map((p) => `- ${p.name}: ${say(p.amount, p.estimated)}, ${p.when}`).join("\n"),
    payments.length > 1 ? `${capital(say(total, payments.some((p) => p.estimated)))} together.` : "",
    decisions.map((d) => `- ${d.name}: cancel ${d.until} if you do not want to pay ${say(d.amount, d.estimated)}`).join("\n"),
  ];
  return parts.filter(Boolean).join("\n\n");
}
