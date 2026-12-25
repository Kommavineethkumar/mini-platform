import { expect, it } from "vitest";
import { feedNews } from "../src/feedNews";

const here = { account: "acc", org: "org_1", project: "p1" };
const e = (over: object = {}) => ({ account: "acc", orgId: "org_1", scopes: ["tasks"], workspaceIds: ["w1"], projectIds: ["p1"], ...over });

it("counts what can be about this project's check-ins", () => {
  expect(feedNews(e(), here)).toBe(true);
  expect(feedNews(e({ projectIds: ["p2", "org_1/p1"] }), here)).toBe(true);
  expect(feedNews(e({ projectIds: [] }), here)).toBe(true);
  expect(feedNews({}, here)).toBe(true);
  expect(feedNews(null, here)).toBe(true);
});

it("leaves out another project, another place, and what is not work", () => {
  expect(feedNews(e({ projectIds: ["p2"] }), here)).toBe(false);
  expect(feedNews(e({ orgId: "org_2" }), here)).toBe(false);
  expect(feedNews(e({ account: "other" }), here)).toBe(false);
  expect(feedNews(e({ scopes: ["members"] }), here)).toBe(false);
});
