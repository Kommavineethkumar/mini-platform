// The Tasks page's Recent list can show all finished runs, only the done ones, or the ones stopped or failed.
import { expect, it } from "vitest";
import { recentOf } from "../src/ui/Tasks";

it("picks recent runs by how they ended", () => {
  const runs = [{ id: "a", status: "done" }, { id: "b", status: "error" }, { id: "c", status: "stopped" }, { id: "d", status: "done" }];
  expect(recentOf(runs, "all").map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
  expect(recentOf(runs, "done").map((r) => r.id)).toEqual(["a", "d"]);
  expect(recentOf(runs, "unfinished").map((r) => r.id)).toEqual(["b", "c"]);
});
