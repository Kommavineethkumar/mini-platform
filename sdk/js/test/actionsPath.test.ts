import { expect, it } from "vitest";
import { actionsPath } from "../src/index";

it("names the actions and apps a caller asks for, and neither for the whole list", () => {
  expect(actionsPath()).toBe("/api/v1/actions?context=current");
  expect(actionsPath({ ids: [], apps: [] })).toBe("/api/v1/actions?context=current");
  expect(actionsPath({ ids: ["notes.list.v1", "a&b"] })).toBe("/api/v1/actions?context=current&ids=notes.list.v1,a%26b");
  expect(actionsPath({ ids: ["x.v1"], apps: ["dev.mini.agent"] })).toBe("/api/v1/actions?context=current&ids=x.v1&apps=dev.mini.agent");
});
