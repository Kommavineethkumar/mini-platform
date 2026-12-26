#!/usr/bin/env node
// Writes exactly what the model sees for one sample request, with a canned plan, to tmp/builder-eval/round3-prompts.txt:
// the planner and build system prompts and the messages of each turn. No model is called and nothing goes to the network;
// the real prompt code is loaded through Vite ssrLoadModule, as run.mjs does.
//
//   node tools/builder-eval/dump-prompts.mjs [--out <file>]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const BUILDER = join(ROOT, "apps/builder");
const { values: argv } = parseArgs({ options: { out: { type: "string", default: join(ROOT, "tmp/builder-eval/round3-prompts.txt") } } });

const REQUEST = "expense splitter for a trip";
const PLAN = `APP: Trip Splitter - share the costs of one trip and see who owes whom.
FOR: A group of friends on a trip who want to settle up fairly at the end without a spreadsheet.
DATA: people: name (text), saved under "app:people", default []. expenses: id (text), what (text), amount (number, cents), paidBy (person name), split (list of person names, default everyone), date (yyyy-mm-dd, default today), saved under "app:expenses", default [].
VIEWS: One view.
STYLE: list-detail teal regular sans
SCREEN: The list of expenses beside the balances of each person; the result is "Who owes whom"; the primary action is "Add expense"; the selected expense shows its split.
FEATURES: Add a person by name → the person joins the group → they appear in balances at $0.00. Add expense with what, amount, payer and split → the expense is saved → the list and balances update at once. Amount empty, zero or not a number → nothing is saved → "Enter an amount above $0.00" under the field. Delete an expense → it leaves the list → "Expense removed" with Undo for 5 seconds. Mark as settled → balances return to $0.00 → "All settled".
RULES: Each share = amount / number of people in the split, rounded to the cent; the leftover cent goes to the payer. Balance = paid minus own shares. Who owes whom pairs the largest debtor with the largest creditor until all are $0.00. Money shows as $12.34. Expenses sort newest first.
STATES: No people yet: "Add the people on this trip". No expenses yet: "No expenses yet. Add the first one." Error: a plain line under the field.
SAMPLE: people Ana, Ben, Cy. expenses: Dinner $90.00 paid by Ana split Ana, Ben, Cy; Taxi $30.00 paid by Ben split Ana, Ben, Cy.
MINI: Keeps people and expenses in Mini storage ("storage.kv"); no capabilities.
SWAPPED: Nothing.
DONE WHEN: With the sample, Who owes whom shows "Cy pays Ana $40.00" and "Ben pays Ana $10.00". Deleting Taxi and pressing Undo brings Taxi back. After reopening the app, both expenses and the three people are still there.
TRY:
expect "Cy pays Ana $40.00"
expect "Ben pays Ana $10.00"`;

const { createServer } = await import(pathToFileURL(join(BUILDER, "node_modules/vite/dist/node/index.js")).href);
const vite = await createServer({ root: BUILDER, configFile: false, cacheDir: join(BUILDER, "node_modules/.vite-prompts"), logLevel: "error", appType: "custom", server: { middlewareMode: true, watch: null, hmr: false, ws: false } });
try {
  const { briefMessages, briefSystemPrompt, createMessages, estimateTokens, systemPrompt } = await vite.ssrLoadModule("/src/core/app/prompt.ts");
  const { styleOf } = await vite.ssrLoadModule("/src/core/app/planread.ts");
  const { reviewSystemPrompt } = await vite.ssrLoadModule("/src/core/app/plan.ts");
  const style = styleOf(PLAN);
  const planner = briefMessages(REQUEST);
  const build = createMessages(REQUEST, undefined, PLAN, style);
  const block = (title, text) => `\n${"=".repeat(100)}\n${title} (${text.length} chars, ~${estimateTokens(text)} tokens)\n${"=".repeat(100)}\n${text}\n`;
  const out = [
    `Round 3 prompts for "${REQUEST}" with a canned plan (no model was called). Style read from the plan: ${JSON.stringify(style)}`,
    block("PLANNER SYSTEM PROMPT (briefSystemPrompt)", briefSystemPrompt()),
    ...planner.map((m, i) => block(`PLANNER MESSAGE ${i} [${m.role}]`, m.content)),
    block("BUILD SYSTEM PROMPT (systemPrompt)", systemPrompt()),
    ...build.map((m, i) => block(`BUILD MESSAGE ${i} [${m.role}]`, m.content)),
  ].join("\n");
  mkdirSync(dirname(argv.out), { recursive: true });
  writeFileSync(argv.out, out);
  console.log(argv.out);
  console.log("tokens", JSON.stringify({ planner: estimateTokens(briefSystemPrompt()), build: estimateTokens(systemPrompt()), review: estimateTokens(reviewSystemPrompt()), buildUser: build.map((m) => estimateTokens(m.content)) }));
} finally {
  await vite.close();
}
