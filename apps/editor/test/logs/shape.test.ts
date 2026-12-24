import { expect, it } from "vitest";
import { shapeOf, shapeOfPath } from "../../src/logs/shape";
import { worked } from "../took";

it("leaves out what changes and keeps what tells one problem from another", () => {
  const cases: [string, string][] = [
    ["Payment for order 1841 failed after 3012 ms", "Payment for order … failed after … ms"],
    ["User 'ada' can't open \"q4 plan\"", "User … can't open …"],
    ["Session 7f3c1a9e-55aa-4c0b-9a0e-0f3d4c7e2f11 not found", "Session … not found"],
    ["connect to 10.0.0.12:5432 failed", "connect to … failed"],
    ["GET https://api.example.com/v2/orders/12 answered with status 503", "GET … answered with status 503"],
    ["ORA-00942: table or view does not exist", "ORA-00942: table or view does not exist"],
    ["com.acme.Lock@1a2b3c4d is held", "com.acme.Lock… is held"],
    ["Mail to ada.park@example.com bounced", "Mail to … bounced"],
    ["order-1841 is late", "order-… is late"],
    ["utf8 text over http2", "utf8 text over http2"],
    ["Job 8f14e45fceea167a5a36dedd4bea2543 took 12.5s", "Job … took …"],
    ["ids 1, 2, 3, 4 left", "ids … left"],
  ];
  expect(cases.map(([from]) => shapeOf(from))).toEqual(cases.map(([, to]) => to));
});
it("a path keeps its words", () => {
  expect(["/api/v1/orders/1841/items?x=1", "/img/logo2.png", "/u/7f3c1a9e55aa/edit"].map(shapeOfPath)).toEqual(["/api/v1/orders/…/items", "/img/logo2.png", "/u/…/edit"]);
});
it("stays quick on a long line", () => {
  const t = worked();
  shapeOf("a1b2-".repeat(5000)); shapeOf("'".repeat(5000)); shapeOf(`"${"x".repeat(9000)}`);
  expect(worked() - t).toBeLessThan(200);
});
