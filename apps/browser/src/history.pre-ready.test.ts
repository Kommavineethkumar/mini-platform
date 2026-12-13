// The production SDK's context getter throws until ready(). Importing app state must not access it.
import { expect, it } from "vitest";
import { MiniApiError } from "@mini/sdk";

it("can import Browser History state before the real Mini SDK has performed its handshake", async () => {
  const { mini } = await import("./mini");
  expect(mini.isReady).toBe(false);
  expect(() => mini.context).toThrow(MiniApiError);
  const { hostHistory, hostHistoryStatus } = await import("./state");
  expect(hostHistory.peek()).toEqual([]);
  expect(hostHistoryStatus.peek()).toBeUndefined();
});
