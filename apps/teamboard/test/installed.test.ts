import { expect, it, vi } from "vitest";
import { installedGuard } from "../src/installed";

it("refuses an action no installed app provides, without calling anything", async () => {
  const list = vi.fn(async () => ({ actions: [{ id: "agent.runs.list.v1" }] }));
  const guard = installedGuard(list);
  await expect(guard("agent.runs.list.v1")).resolves.toBeUndefined();
  await expect(guard("recipes.trigger.event.v1")).rejects.toThrow("No installed app provides recipes.trigger.event.v1 here.");
  expect(list).toHaveBeenCalledTimes(1);
});

it("lets the call through when the list cannot be read, and asks again after a few seconds", async () => {
  let t = 0;
  const list = vi.fn().mockRejectedValue(new Error("denied"));
  const guard = installedGuard(list, () => t);
  await expect(guard("x.v1")).resolves.toBeUndefined();
  t = 6000;
  list.mockResolvedValue({ actions: [] });
  await expect(guard("x.v1")).rejects.toThrow(/No installed app/);
});
