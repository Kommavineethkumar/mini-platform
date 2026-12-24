import { expect, it } from "vitest";
import type { PresentedActivity } from "@mini/sdk/island";
import { addQuiet, dropQuiet, readQuiet, withoutQuiet } from "../src/model/quiet";

const a = (id: string, appId: string, priority: PresentedActivity["priority"] = "normal"): PresentedActivity => ({ key: `${appId}/${id}`, appId, appName: appId, id, kind: "progress", title: id, priority, stale: false } as PresentedActivity);

it("reads the setting as a clean list", () => {
  expect(readQuiet(undefined)).toEqual([]);
  expect(readQuiet("x")).toEqual([]);
  expect(readQuiet([{ id: "one", name: "One" }, { id: "one", name: "Again" }, null, { id: 3 }, { id: "two" }])).toEqual([{ id: "one", name: "One" }, { id: "two", name: "two" }]);
});

it("leaves a quiet app's entries out, but not the urgent ones", () => {
  const items = [a("build", "builder"), a("ask", "builder", "urgent"), a("run", "agent")];
  expect(withoutQuiet(items, [{ id: "builder", name: "Builder" }]).map((x) => x.id)).toEqual(["ask", "run"]);
  expect(withoutQuiet(items, [])).toEqual(items);
});

it("adds an app once and lets it go", () => {
  const one = addQuiet([], { id: "builder", name: "Builder" });
  expect(addQuiet(one, { id: "builder", name: "Builder" })).toEqual(one);
  expect(dropQuiet(one, "builder")).toEqual([]);
});
