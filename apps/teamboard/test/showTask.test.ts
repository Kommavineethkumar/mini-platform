// The task a view is opened for: by a link, by My tasks, or by another app's `show.task` (CONTRACT § 3.8).
import { expect, it, vi } from "vitest";

vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: { on: () => () => {} } }));
import { taskParam } from "../src/Board";

it("reads the task another app asks for by its id, and nothing else it sent", () => {
  expect(taskParam({ taskId: "t1" })).toBe("t1");
  expect(taskParam({ task: "t1" })).toBe("t1");
  expect(taskParam({ intent: "show.task", data: { id: "t9", newTask: true }, from: "com.example.app" })).toBe("t9");
  for (const params of [undefined, {}, { intent: "show.task", data: { id: "" } }, { intent: "show.note", data: { id: "t9" } }]) expect(taskParam(params)).toBeUndefined();
});
