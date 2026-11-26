import { expect, it, vi } from "vitest";
import { guardedInvoke } from "../src/service";

it("calls an action only when an installed app provides it", async () => {
  const list = vi.fn(async () => ({ actions: [{ id: "notes.list.v1" }] }));
  const call = vi.fn(async () => "ok");
  const invoke = guardedInvoke(list, call as never);
  await expect(invoke("notes.list.v1", {})).resolves.toBe("ok");
  await expect(invoke("teamboard.tasks.list.v1", {})).rejects.toThrow("No installed app provides teamboard.tasks.list.v1 here.");
  expect(call).toHaveBeenCalledTimes(1);
  expect(list).toHaveBeenCalledTimes(1);
});

it("asks again after a few seconds, and tries the call when the list is unreadable", async () => {
  let t = 0;
  const list = vi.fn().mockRejectedValue(new Error("denied"));
  const call = vi.fn(async () => "ok");
  const invoke = guardedInvoke(list, call as never, () => t);
  await expect(invoke("x.v1", {})).resolves.toBe("ok");
  t = 6000;
  list.mockResolvedValue({ actions: [] });
  await expect(invoke("x.v1", {})).rejects.toThrow(/No installed app/);
  expect(list).toHaveBeenCalledTimes(2);
});
