// Content for the first-run experience: a starter script, a one-click view, view templates and a few linked notebook pages.
// Everything here is MoldScript that really runs (test/samples.test.ts executes it all).
import type { Page, Snippet } from "./notebook";

const lines = (...l: string[]): string => l.join("\n");

export const FIRST_SCRIPT = lines(
  "// Press Run and inspect: the last line, orders, opens beside this script.",
  "// Then press the tabs above it (Table, Columns, Groups): each shows the same data in another way.",
  "const orders = [",
  '  { id: 1, customer: "Ada", status: "open", total: 120 },',
  '  { id: 2, customer: "Grace", status: "shipped", total: 80 },',
  '  { id: 3, customer: "Linus", status: "late", total: 45 },',
  '  { id: 4, customer: "Ada", status: "shipped", total: 310 },',
  '  { id: 5, customer: "Margaret", status: "open", total: 60 },',
  '  { id: 6, customer: "Grace", status: "late", total: 95 },',
  '  { id: 7, customer: "Linus", status: "open", total: 150 },',
  '  { id: 8, customer: "Margaret", status: "shipped", total: 210 },',
  "];",
  "orders",
);

/** One press of "Open an example view" (Coach.tsx): data, a view that answers a question about it, and one word to change. */
export const EXAMPLE_TITLE = "Order totals";
export const EXAMPLE_VIEW = lines(
  "// A view: a chart of what these orders add up to.",
  "defineView({",
  `  title: "${EXAMPLE_TITLE}",`,
  "  priority: 5,",
  "  when: (v) => Array.isArray(v) && v.length > 0 && v[0].status !== undefined,",
  "  build: (v) => {",
  '    const by = "status"; // change "status" to "customer", then press Run and inspect',
  "    const sum = {};",
  "    for (const order of v) sum[order[by]] = (sum[order[by]] || 0) + order.total;",
  "    return bars(Object.entries(sum), (e) => e[1], (e) => e[0]);",
  "  },",
  "});",
  "",
  ...FIRST_SCRIPT.split("\n").slice(FIRST_SCRIPT.split("\n").indexOf("const orders = [")),
);

export const TOOL_TEMPLATES: { id: string; title: string; hint: string; source: string }[] = [
  {
    id: "list", title: "List", hint: "One row per item: a label and a smaller detail line.",
    source: lines(
      "defineView({",
      '  title: "My list",',
      "  priority: 5,",
      "  when: (v) => Array.isArray(v) && v.length > 0,",
      "  build: (v) => list(v, (x) => x.name ?? x.title ?? x.id ?? x, (x) => typeName(x)),",
      "});",
    ),
  },
  {
    id: "table", title: "Table", hint: "Pick the columns and compute cells for an array of objects.",
    source: lines(
      "defineView({",
      '  title: "My table",',
      "  priority: 5,",
      "  when: (v) => Array.isArray(v) && v.length > 0 && typeof v[0] === \"object\",",
      "  build: (v) => table(v, { Name: (r) => r.name ?? r.id, Size: (r) => Object.keys(r).length + \" fields\" }),",
      "});",
    ),
  },
  {
    id: "bars", title: "Bars", hint: "Compare numbers: one bar per item, sized by a number you choose.",
    source: lines(
      "defineView({",
      '  title: "My bars",',
      "  priority: 5,",
      "  when: (v) => Array.isArray(v) && v.length > 0 && typeof v[0].total === \"number\",",
      "  build: (v) => bars(v, (x) => x.total, (x) => x.name ?? x.id),",
      "});",
    ),
  },
  {
    id: "line", title: "Line", hint: "Show change over time: one line for each number you name.",
    source: lines(
      "defineView({",
      '  title: "My line",',
      "  priority: 5,",
      "  when: (v) => Array.isArray(v) && v.length > 2 && typeof v[0].date === \"string\",",
      "  build: (v) => line(v, { Total: (x) => x.total }, (x) => x.date),",
      "});",
    ),
  },
  {
    id: "tree", title: "Tree", hint: "Walk nested data: say where an item's children are.",
    source: lines(
      "defineView({",
      '  title: "My tree",',
      "  priority: 5,",
      "  when: (v) => v !== null && typeof v === \"object\" && Array.isArray(v.children),",
      "  build: (v) => tree([v], (n) => n.children, (n) => n.name ?? n.id),",
      "});",
    ),
  },
  {
    id: "graph", title: "Graph", hint: "Boxes and arrows: say which items each item points to.",
    source: lines(
      "defineView({",
      '  title: "My graph",',
      "  priority: 5,",
      "  when: (v) => Array.isArray(v) && v.length > 0 && Array.isArray(v[0].links),",
      "  build: (v) => graph(v, (n) => n.links, (n) => n.name ?? n.id),",
      "});",
    ),
  },
  {
    id: "treemap", title: "Treemap", hint: "Show proportions: area follows a size you choose.",
    source: lines(
      "defineView({",
      '  title: "My treemap",',
      "  priority: 5,",
      "  when: (v) => Array.isArray(v) && v.length > 0 && typeof v[0].size === \"number\",",
      "  build: (v) => treemap(v, (x) => x.size, (x) => x.name ?? x.id),",
      "});",
    ),
  },
];

/** Views to use together (core/together.ts): drawn from what the team put in, and changed only by a press. For a team workspace. */
export const TOGETHER_TEMPLATES: typeof TOOL_TEMPLATES = [
  {
    id: "poll", title: "Quick poll", hint: "Use together: one choice for each person.",
    source: lines(
      "// Write your question and choices, save, then share the view and tick “Use it together”.",
      'const question = "When shall we meet?";',
      'const choices = ["Monday", "Wednesday", "Friday"];',
      "",
      "defineView({",
      '  title: "Quick poll",',
      "  together: (team) => ({",
      "    say: question,",
      "    picks: choices.map((choice) => {",
      "      const who = team.people().filter((p) => p.value === choice);",
      "      const mine = who.some((p) => p.mine);",
      "      return {",
      "        label: choice,",
      '        detail: who.length ? who.length + ": " + who.map((p) => p.by).join(", ") : "",',
      "        on: mine,",
      "        press: (team) => team.setMine(mine ? null : choice),",
      "      };",
      "    }),",
      "  }),",
      "});",
    ),
  },
  {
    id: "bring", title: "Who brings what", hint: "Use together: a list where each person takes a thing.",
    source: lines(
      "// Save, then share the view and tick “Use it together”.",
      "defineView({",
      '  title: "Who brings what",',
      "  together: (team) => ({",
      '    say: "Press a thing to bring it. Press it again if you cannot.",',
      '    picks: team.all().filter((row) => typeof row.value?.what === "string").map((row) => {',
      "      const { what, taken } = row.value;",
      "      const mine = taken && row.mine;",
      "      const free = !taken || mine;",
      "      return {",
      "        label: what,",
      '        detail: mine ? "You bring it" : taken ? row.by + " brings it" : "Nobody yet",',
      "        on: mine,",
      "        press: free ? (team) => team.set(row.key, { what, taken: !mine }) : undefined,",
      "        remove: free ? (team) => team.set(row.key, null) : undefined,",
      "      };",
      "    }),",
      '    ask: { label: "What is needed?", button: "Add", press: (team, what) => team.add({ what, taken: false }) },',
      "  }),",
      "});",
    ),
  },
];

// --- notebook pages --------------------------------------------------------------------------------------------------------
const snip = (id: string, kind: Snippet["kind"], source: string): Snippet => ({ id, kind, source });
const page = (id: string, title: string, snippets: Snippet[]): Page => ({ id, title, snippets, updated: 0 });

const ORDERS_DATA = lines(
  "const orders = [",
  '  { id: 1, customer: "Ada", status: "open", total: 120 },',
  '  { id: 2, customer: "Grace", status: "shipped", total: 80 },',
  '  { id: 3, customer: "Linus", status: "late", total: 45 },',
  '  { id: 4, customer: "Ada", status: "shipped", total: 310 },',
  '  { id: 5, customer: "Margaret", status: "open", total: 60 },',
  '  { id: 6, customer: "Grace", status: "late", total: 95 },',
  "];",
  "orders",
);

export const SAMPLE_PAGES: Page[] = [
  page("p_welcome", "Welcome", [
    snip("s_welcome_1", "text", lines(
      "Moldable is a workbench for looking at your own data through views you write yourself.",
      "",
      "The whole idea fits in three lines:",
      "",
      "1. Every object has views: a table, a tree, a chart, its raw fields.",
      "2. When none of them answers your question, write a small view.",
      "3. Keep it. It becomes a tab on every object it fits.",
      "",
      "Practise on [[Orders]], then learn the recipe in [[Writing a view]].",
    )),
    snip("s_welcome_2", "script", lines(
      "// Run me, then press Inspect. Of its tabs, Raw shows the fields and Meta says what the thing is.",
      'const hello = { greeting: "hi", numbers: [1, 2, 3], nested: { deep: true } };',
      "hello",
    )),
    snip("s_welcome_3", "text", "Click any row in a result to open that object in turn. Nothing is a dead end: everything can be inspected."),
  ]),
  page("p_orders", "Orders", [
    snip("s_orders_1", "text", "A small data set to practise on. Run the script and its table shows under it. New here? Start at [[Welcome]]."),
    snip("s_orders_2", "script", ORDERS_DATA),
    snip("s_orders_6", "script", lines(
      "// The last line decides what shows here: a table, or a drawing like this one.",
      "bars(orders, (o) => o.total, (o) => `${o.customer}, ${o.status}`)",
    )),
    snip("s_orders_3", "text", "An **example** is a named check that also hands its result to the next one. Run the page to see them pass. The second one says it comes `after` the first, so it receives the orders."),
    snip("s_orders_4", "example", lines(
      'example("orders have totals", () => {',
      "  assert(orders.length > 0, \"no orders\");",
      "  assertEq(orders.every((o) => typeof o.total === \"number\"), true);",
      "  return orders;",
      "});",
      'example("late orders", (all) => {',
      '  const late = all.filter((o) => o.status === "late");',
      '  assertEq(late.map((o) => o.customer), ["Linus", "Grace"]);',
      "  return late;",
      '}, { after: "orders have totals" });',
    )),
    snip("s_orders_5", "text", "None of the built-in tabs shows orders per status. That is the cue to write one: [[Writing a view]]."),
  ]),
  page("p_writing-a-view", "Writing a view", [
    snip("s_view_1", "text", lines(
      "A view is a title, a test and a builder:",
      "",
      "- `when(v)` says whether the view fits the object `v`",
      "- `build(v)` returns what to show: `bars`, `line`, `table`, `list`, `tree`, `graph`, `treemap`, `text` or `code`",
      "- `priority` puts it ahead of the built-in tabs",
      "",
      "Back to [[Orders]] for data to try it on.",
    )),
    snip("s_view_2", "script", lines(
      "// Total per customer as bars. Run it, then run the orders script on the Orders page and look for a new tab.",
      "defineView({",
      '  title: "Revenue by customer",',
      "  priority: 5,",
      "  when: (v) => Array.isArray(v) && v.length > 0 && v[0].customer !== undefined && v[0].total !== undefined,",
      "  build: (v) => bars(",
      "    Object.entries(v.reduce((m, o) => { m[o.customer] = (m[o.customer] || 0) + o.total; return m; }, {})),",
      "    (e) => e[1],",
      "    (e) => e[0],",
      '    "$"',
      "  ),",
      "});",
    )),
    snip("s_view_3", "script", lines(
      "// Views are plain functions, so you can try the logic on its own before wrapping it.",
      "const revenue = (rows) => rows.reduce((m, o) => { m[o.customer] = (m[o.customer] || 0) + o.total; return m; }, {});",
      'revenue([{ customer: "Ada", total: 1 }, { customer: "Ada", total: 2 }])',
    )),
    snip("s_view_4", "text", "Pin the logic down with an example that builds on the orders from the other page."),
    snip("s_view_5", "example", lines(
      'example("revenue by customer", (all) => {',
      "  const totals = revenue(all);",
      "  assertEq(totals.Ada, 430);",
      "  assertEq(Object.keys(totals).length, 4);",
      "  return totals;",
      '}, { after: "orders have totals" });',
    )),
  ]),
];
