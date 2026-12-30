// Everything that is read of a store of invoices, quotes and repeating ones: what each action that only looks answers, the papers, the texts
// and the year files, and what is stored after a note is changed. Used by older.test.ts on records from before lines had taxes of their own.
import type { TestHost } from "@mini/sdk/testing";
import { sheetIn } from "../src/answers";
import { statementIn } from "../src/clientAnswers";
import { paperHtml, paperPage } from "../src/paper";
import { quoteSheet } from "../src/quoteAnswers";
import { statementHtml } from "../src/statementPaper";
import type { Actions } from "../src/worker";
import worker from "../src/worker";
import { plainWriter as w } from "../src/words";

export async function readAll(host: TestHost): Promise<Record<string, unknown>> {
  const run = async <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => await host.run(worker, action, input) as Awaited<Actions[K]["output"]>;
  const list = await run("invoices.list.v1", { limit: 100 }), quotes = await run("invoices.quote.list.v1", { limit: 100 }), setup = await run("invoices.setup.v1", {}), out: Record<string, unknown> = { list, quotes, setup };
  for (const r of list.invoices) { const o = await run("invoices.get.v1", { id: r.id }); out[r.number] = { o, paper: paperHtml(sheetIn(o), w, null), two: paperHtml(sheetIn(o), w, null, [1, Math.max(0, o.lines.length - 1)]) }; }
  for (const r of quotes.quotes) { const o = await run("invoices.quote.get.v1", { id: r.id }); out[r.number] = { o, paper: paperPage(r.number, paperHtml(quoteSheet(o), w, null)) }; }
  out.repeats = await run("invoices.repeat.list.v1", {});
  for (const c of setup.clients) { const page = await run("invoices.client.get.v1", { client: c.name, period: "all" }); out[c.name] = { page, paper: page.statement ? statementHtml(statementIn(page.statement, page, setup.details), w, null) : null }; }
  for (const year of [2025, 2026]) for (const by of ["invoiced", "paid"] as const) out[`${year} ${by}`] = await run("invoices.year.v1", { year, by, file: true });
  out.widget = await run("invoices.widget.waiting.v1", {});
  out.found = await run("invoices.launcher.find.v1", {});
  // A change of the note leaves every other stored part as it is.
  for (const r of list.invoices) if (r.state !== "cancelled" && r.state !== "replaced") await run("invoices.update.v1", { id: r.id, set: { note: "Thank you" }, changeSent: true });
  for (const r of quotes.quotes) if (!r.invoice) await run("invoices.quote.update.v1", { id: r.id, set: { note: "Thank you" }, changeSent: true });
  out.kept = Object.fromEntries([...host.kv].filter(([k]) => !k.startsWith("undo:")).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.parse(JSON.stringify(out)) as Record<string, unknown>;
}
