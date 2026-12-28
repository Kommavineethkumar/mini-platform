// What to improve next (core/nextIdeas.ts): changes that fit this very app, read from what it keeps, shows and how it is used.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AppRecord } from "../src/core/app/records";
import { nextOf, withoutNext } from "../src/core/app/planread";
import { revive } from "../src/core/edit";
import { MAX_PASSED, nextIdeas, type NextInput, topicOf } from "../src/core/nextIdeas";

const app = (tables: object, script = "", body = "") => `<!doctype html><html><head><style data-mini-style="focus blue regular sans">body{}</style>
<script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script></head><body><h1>App</h1><ul id="list"></ul><p class="empty">Nothing here yet</p>${body}
<script>const t = mini.table("x"); ${script}</script></body></html>`;

const ORDERS = { orders: { one: "order", many: "orders", title: "customer", fields: { customer: "text!", due: "date", status: "choice: New | Making | Sent", phone: "text" } } };
const SPENDING = { expenses: { one: "expense", many: "expenses", title: "what", fields: { what: "text!", amount: "number", on: "date", category: "choice: Food | Travel | Home" } } };

const ideas = (html: string, over: Partial<NextInput> = {}) => nextIdeas({ html, asked: [], today: "2026-12-28", ...over });
const topics = (html: string, over: Partial<NextInput> = {}) => ideas(html, { max: 12, ...over }).map((i) => i.key.split(":")[0]);
const row = (n: number, over: object = {}): AppRecord => ({ id: `r${n}`, createdAt: n, updatedAt: n, customer: `Customer ${n}`, status: "New", ...over }) as unknown as AppRecord;
const kept = (list: AppRecord[]) => new Map([["orders", list]]);

describe("what fits the app", () => {
  it("says it with the app's own names, and differs from app to app", () => {
    const orders = ideas(app(ORDERS)), spending = ideas(app(SPENDING));
    expect(orders[0]).toMatchObject({ id: "fits", key: "board:orders", ask: "Show orders on a board with a column for each status, and let me drag one across" });
    expect(orders[0]?.why).toContain("from “New” to “Sent”");
    expect(spending[0]).toMatchObject({ key: "chart:expenses", ask: "Show a chart of the amount for each category, this month and last month" });
    expect(orders.map((i) => i.key)).not.toEqual(spending.map((i) => i.key));
    expect(orders.length).toBeLessThanOrEqual(3);
  });

  it("leaves out what the app has and what was asked for, in any words", () => {
    expect(topics(app(ORDERS))).toContain("board");
    expect(topics(app(ORDERS, "board(list, { by: draw });"))).not.toContain("board");
    expect(topics(app(ORDERS), { asked: ["can I see them on a kanban please"] })).not.toContain("board");
    const [first] = ideas(app(ORDERS));
    expect(ideas(app(ORDERS), { asked: [`${first?.ask.toLowerCase()}!`] }).map((i) => i.ask)).not.toContain(first?.ask);
  });

  it("sees what the app draws by hand, and drops what the plan left for later once the app has it", () => {
    expect(topics(app(SPENDING))).toContain("chart");
    expect(topics(app(SPENDING, "", "<h2>Spending by category</h2>"))).not.toContain("chart");
    expect(topics(app(SPENDING, "", "<h2>Last 6 months</h2>"))).not.toContain("chart");
    const plan = "NEXT:\n- Set a monthly limit for each category - You see it in time.";
    expect(ideas(app(SPENDING), { plan })[0]?.id).toBe("planned");
    expect(ideas(app(SPENDING, "", "<h2>Budgets</h2>"), { plan }).map((i) => i.id)).not.toContain("planned");
  });

  it("knows Mini's own list and dialog parts: apps with them can search, sort, edit and undo, and all with tables import and export", () => {
    const html = readFileSync(new URL("./fixtures/blocks-app.html", import.meta.url), "utf8");
    const plan = "APP: Jobs\nNEXT: Let me search the jobs - You will have many.\nExport the jobs as CSV - For the tax office.\nUndo a removed job - Slips happen.";
    expect(topics(html, { plan })).toEqual(expect.arrayContaining(["remind"]));
    for (const i of ideas(html, { plan, max: 12 })) expect(i.ask).not.toMatch(/search|sort|undo|edit|csv|as a file/i);
  });

  it("offers sorting in a long list, and not on a board, where the person puts things in order", () => {
    const rows = kept(Array.from({ length: 14 }, (_, n) => row(n)));
    const html = (script: string) => app(ORDERS, script, '<input type="search" id="q">');
    expect(ideas(html(""), { rows, max: 12 }).find((i) => i.key === "sort:orders")).toMatchObject({ ask: "Let me sort orders by their “Due” date or by name", why: "You have 14 orders now. Sorted, the next ones are on top." });
    expect(topics(html("board(list, { by: draw });"), { rows })).not.toContain("sort");
  });

  it("never offers again what was turned down, and has something else in its place", () => {
    const [first, second] = ideas(app(ORDERS));
    const then = ideas(app(ORDERS), { passed: [first?.key ?? ""] });
    expect(then.map((i) => i.key)).not.toContain(first?.key);
    expect(then[0]?.key).toBe(second?.key);
    const all = ideas(app(ORDERS), { max: 40 });
    expect(ideas(app(ORDERS), { max: 40, passed: all.map((i) => i.key) })).toEqual([]);
  });

  it("offers nothing without an app, and nothing made up for one with nothing to add", () => {
    expect(nextIdeas({ html: undefined, asked: [] })).toEqual([]);
    expect(nextIdeas({ html: "  ", asked: [] })).toEqual([]);
  });

  it("puts what would lose the person's work first", () => {
    const html = '<style>button:focus-visible{} @media (prefers-color-scheme: dark){}</style><label>Item <input></label><ul id="list"></ul><script>const items = []; const li = document.createElement("li"); list.append(li);</script>';
    expect(ideas(html)[0]?.id).toBe("remember");
  });

  it("offers Mini's own apps only where they can be reached", () => {
    const visits = { visits: { one: "visit", many: "visits", title: "who", fields: { who: "text!", startsAt: "datetime" } } };
    const of = (over: Partial<NextInput>) => ideas(app(visits), { max: 12, ...over }).filter((i) => /^(?:tasks|schedule):/.test(i.key)).map((i) => i.ask);
    expect(of({})).toEqual([]);
    expect(of({ calendar: true })).toEqual(["Show what is in my Schedule on the same day when I pick a time for a visit"]);
    expect(of({ sends: true, calendar: true })).toEqual(["Add a button that puts a visit on my tasks, with its “Starts at” date", "Add a button that puts a visit in my calendar"]);
  });
});

describe("how the app is used", () => {
  it("speaks of what is late only when some are, and not of examples or finished ones", () => {
    const late = kept([row(1, { due: "2026-12-01" }), row(2, { due: "2026-12-20" }), row(3, { due: "2027-01-20" }), row(4, { due: "2026-11-01", status: "Sent" })]);
    expect(ideas(app(ORDERS), { rows: late })[0]).toMatchObject({ key: "late:orders", why: "2 of your 3 open orders are past it, and nothing in the list says so." });
    const examples = kept([1, 2, 3].map((n) => row(n, { due: "2026-12-01", demo: true })));
    expect(topics(app(ORDERS), { rows: examples })).not.toContain("late");
  });

  it("offers search once the list is long, and says how long", () => {
    const list = kept(Array.from({ length: 14 }, (_, n) => row(n, { phone: "1" })));
    expect(ideas(app(ORDERS), { rows: list })[0]).toMatchObject({ key: "search:orders", why: "You have 14 orders now, and finding one means scrolling." });
  });

  it("notices a field nobody fills in", () => {
    const list = kept(Array.from({ length: 9 }, (_, n) => row(n, { due: "2027-02-01" })));
    expect(ideas(app(ORDERS), { rows: list, max: 12 }).map((i) => i.ask)).toContain("Move “Phone” under More in the form for an order");
  });

  it("never puts what a record says into an idea", () => {
    const list = kept(Array.from({ length: 20 }, (_, n) => row(n, { customer: "Secretname", phone: "5551234", due: "2026-12-01" })));
    expect(JSON.stringify(ideas(app(ORDERS), { rows: list, max: 40 }))).not.toMatch(/Secretname|5551234/);
  });
});

describe("what the planner left for later", () => {
  const PLAN = "APP: Orders for a bakery.\n\nDONE WHEN:\n- An order is kept.\n\nNEXT:\n- Print a label for each box - Boxes get mixed up at pick up.\n- Show orders on a board - They move.\n- Call mini.send() with it - code\n\nTRY:\npress \"Add\"";
  it("is read from its own part, and kept from who writes the app", () => {
    expect(nextOf(PLAN)[0]).toEqual({ ask: "Print a label for each box", why: "Boxes get mixed up at pick up." });
    expect(withoutNext(PLAN)).not.toMatch(/NEXT|label/);
    expect(withoutNext(PLAN)).toContain("TRY:\npress \"Add\"");
    expect(nextOf("APP: x")).toEqual([]);
    expect(nextOf(undefined)).toEqual([]);
  });

  it("goes before what is worked out here, one per subject, and never as code", () => {
    const got = ideas(app(ORDERS), { plan: PLAN });
    expect(got.slice(0, 2).map((i) => i.ask)).toEqual(["Print a label for each box", "Show orders on a board"]);
    expect(got[0]?.id).toBe("planned");
    expect(got.filter((i) => topicOf(i.ask) === "board")).toHaveLength(1);
    expect(got.map((i) => i.ask).join()).not.toContain("mini.");
  });

  it("goes after what a ready-made app brings for itself", () => {
    expect(ideas(app(ORDERS), { plan: PLAN, ready: ["Add a price list"] })[0]).toMatchObject({ ask: "Add a price list", id: "follow-up" });
  });
});

it("keeps what was turned down with the draft, and only what reads as a key", () => {
  expect(revive({ passed: ["board:orders", "board:orders", 3, "", "x".repeat(300)] }, "blank").passed).toEqual(["board:orders"]);
  expect(revive({ passed: Array.from({ length: 80 }, (_, n) => `k${n}`) }, "blank").passed).toHaveLength(MAX_PASSED);
  expect(revive({ passed: "all" }, "blank").passed).toBeUndefined();
});
