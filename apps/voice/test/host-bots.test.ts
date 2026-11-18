// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { createHost } from "../src/platform/host";
import { DEFAULTS } from "../src/core/settings";
import type { Mini } from "@mini/sdk";

it("stops a run by its id only (without one the Agent would stop whichever run is newest)", async () => {
  const invoke = vi.fn().mockResolvedValue({ status: "ok", output: { cancelled: true } });
  const host = createHost({ invoke } as unknown as Mini, () => DEFAULTS);
  await host.platform.cancelRun!("run_7");
  expect(invoke).toHaveBeenCalledWith("agent.run.cancel.v1", { task: "run_7" });
  await host.platform.cancelRun!("");
  expect(invoke).toHaveBeenCalledTimes(1);
  invoke.mockResolvedValueOnce({ status: "denied", error: { code: "denied", message: "no" } });
  await expect(host.platform.cancelRun!("run_8")).rejects.toThrow("could not be stopped");
});

it("discovers only active bot conversations", async () => {
  const invoke = vi.fn().mockResolvedValue({ status: "ok", output: { conversations: [
    { id: "active", title: "Scout", bot: true },
    { id: "archived", title: "Old", bot: true, archived: true },
    { id: "chat", title: "Chat", bot: false },
  ] } });
  const host = createHost({ invoke } as unknown as Mini, () => DEFAULTS);
  expect(await host.platform.bots!()).toEqual([{ id: "active", title: "Scout" }]);
  expect(invoke).toHaveBeenCalledWith("agent.conversations.list.v1", { limit: 100 });
});

it("does not ask a missing Agent for bots (the host would answer 404)", async () => {
  const invoke = vi.fn();
  const list = vi.fn().mockResolvedValue([{ id: "voice.speak.v1" }]);
  const host = createHost({ invoke, actions: { list } } as unknown as Mini, () => DEFAULTS);
  await expect(host.platform.bots!()).rejects.toThrow("not installed");
  expect(invoke).not.toHaveBeenCalled();
  list.mockResolvedValue([{ id: "agent.ask.v1" }]); // installed later: the next look finds it
  invoke.mockResolvedValue({ status: "ok", output: { conversations: [{ id: "a", title: "Scout", bot: true }] } });
  expect(await host.platform.bots!()).toEqual([{ id: "a", title: "Scout" }]);
});
