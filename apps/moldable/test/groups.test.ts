import { describe, expect, it } from "vitest";
import { groupsOf } from "../src/core/groups";
import { Session } from "../src/core/session";

const isWhen = (x: unknown) => typeof x === "string" && /^\d{4}-\d\d-\d\d$/.test(x);
const ORDERS = [
  { order_id: 1, day: "2026-01-01", customer: "Ada", paid: true, amount: 10, items: 1 },
  { order_id: 2, day: "2026-01-02", customer: "Ben", paid: true, amount: 40, items: 2 },
  { order_id: 3, day: "2026-01-03", customer: "Ada", paid: false, amount: 20, items: 3 },
  { order_id: 4, day: "2026-01-04", customer: "Ada", paid: true, amount: 30, items: 1 },
  { order_id: 5, day: "2026-01-05", customer: "Ben", paid: true, amount: 41, items: 1 },
  { order_id: 6, day: "2026-01-06", customer: "", paid: true, amount: null, items: 1 },
];

describe("groups", () => {
  it("sums up each repeating column, the largest total first", () => {
    const g = groupsOf(ORDERS, isWhen)!;
    expect(g.columns).toEqual(["Value", "Rows", "Share", "Sum of amount", "Average amount", "Sum of items", "Average items"]);
    expect(g.rows.map((r) => [r.group, ...r.cells.slice(0, 5)])).toEqual([
      ["customer", "Ben", "2", "33%", "81", "40.5"],
      ["customer", "Ada", "3", "50%", "60", "20"],
      ["customer", "(empty)", "1", "17%", "0", ""],
      ["paid", "true", "5", "83%", "121", "30.25"],
      ["paid", "false", "1", "17%", "20", "20"],
    ]);
    expect(g.rows[0]!.value).toEqual([ORDERS[1], ORDERS[4]]);
  });

  it("puts the column with the fewest kinds first", () => {
    const more = [...ORDERS, ...ORDERS.map((o) => ({ ...o, customer: "Cy" }))];
    expect(groupsOf(more, isWhen)!.rows.map((r) => r.group).filter((g, i, all) => g !== all[i - 1])).toEqual(["paid", "customer"]);
  });

  it("does not group by dates, ids or words that mostly differ", () => {
    expect(groupsOf(ORDERS.map(({ day, order_id, amount }) => ({ day, order_id, name: `N${order_id}`, amount })), isWhen)).toBeNull();
    expect(groupsOf(ORDERS.slice(0, 3), isWhen)).toBeNull();
  });

  it("is offered beside the table, and keeps a row's records to look into", async () => {
    const views = (v: unknown) => new Session().views.viewsFor(v), view = views(ORDERS).find((d) => d.title === "Groups")!;
    expect(views([1, 2, 3]).map((d) => d.title)).not.toContain("Groups");
    expect(await view.build(ORDERS)).toMatchObject({ kind: "table", groupBy: "Grouped by" });
  });
});
