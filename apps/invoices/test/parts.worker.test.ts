// Part payments, credit notes and money given back in any order, on the real worker: no more is ever owed or paid than an invoice comes to.
import { afterEach, beforeEach, expect, it } from "vitest";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import type { InvoiceOut } from "../src/answers";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { dice } from "./dice";

let host: TestHost, restore: () => void;
beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 20, 10), kv: { book: { v: 1, rev: 0, currency: "EUR", dueDays: 14, next: "2026-001" } } });
  restore = host.clock.install();
});
afterEach(() => restore());
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Awaited<Actions[K]["output"]>> {
  const out = await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  host.clock.advance(1000);
  return out;
}

it.each([["KWD", 1000], ["JPY", 1], ["EUR", 100]] as const)("adds up in %s", async (currency, unit) => {
  const roll = dice(unit + 7), small = (n: number): number => Math.round(n * unit);
  let took = 0, over = 0;
  for (let n = 0; n < 12; n++) {
    const lines = Array.from({ length: 1 + roll(2) }, () => ({ what: "x", quantity: (1 + roll(4000)) / 1000, price: (1 + roll(20_000)) / unit }));
    const made = (await run("invoices.create.v1", { client: `C${n}`, currency, lines, date: "2026-12-01", pricesIncludeTax: roll(1) === 1, taxes: [{ name: "VAT", rate: 7.7 }], ...(roll(1) ? { discount: `${1 + roll(40)}%` } : {}) } as never)).invoice;
    if (!small(made.total)) continue;
    let o: InvoiceOut = (await run("invoices.sent.v1", { id: made.id, date: "2026-12-01" })).invoice;
    for (let i = 0; i < 14; i++) {
      const what = i < 9 ? roll(4) : 5, id = o.id, part = (most: number): number => (1 + roll(Math.max(0, small(most) - 1))) / unit;
      const go = what <= 1 ? run("invoices.paid.v1", { id, amount: part(o.total) })
        : what === 2 ? run("invoices.credit.v1", { id, lines: [{ line: 1 + roll(o.lines.length - 1), quantity: (1 + roll(1500)) / 1000 }] })
        : what === 3 ? run("invoices.refunded.v1", { id, amount: part(o.total) })
        : what === 4 ? run("invoices.payment.remove.v1", { id, payment: o.payments[0]?.id ?? "" })
        : run("invoices.credit.v1", { id });
      await go.then(() => { took++; }, () => { over++; });
      o = await run("invoices.get.v1", { id });
      const c = await run("invoices.client.get.v1", { client: `C${n}`, period: "all" }), s = c.statement, total = small(o.total), left = small(o.left);
      const credited = small(s?.credited ?? 0), back = small(s?.givenBack ?? 0), paid = o.payments.reduce((x, p) => x + small(p.amount), 0), holds = paid - back;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(credited).toBeLessThanOrEqual(total);
      expect(left + credited).toBeLessThanOrEqual(total);
      expect(paid).toBeLessThanOrEqual(total);
      expect(holds).toBeGreaterThanOrEqual(0);
      expect(left).toBe(Math.max(0, total - credited - holds));
      expect(small(s?.balance ?? 0)).toBe(total - credited - holds);
      expect(small(c.owed[0]?.total ?? 0)).toBe(left);
      expect(small(c.invoiced[0]?.inAll ?? 0)).toBe(total - credited);
    }
  }
  expect(took).toBeGreaterThan(30);
  expect(over).toBeGreaterThan(10);
});
