// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { createHost } from "../src/platform/host";
import { DEFAULTS } from "../src/core/settings";
import type { Mini } from "@mini/sdk";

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
