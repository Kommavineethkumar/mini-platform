import { describe, expect, it, vi } from "vitest";
import type { ExtensionContribution } from "@mini/types";
import { makeExtensions } from "../src/extensions";

const item: ExtensionContribution = {
  id: "example.quote/quote", pluginId: "example.quote", title: "Quote",
  slot: "context-menu", point: "browser.reader.actions", calls: ["call"],
};

function setup() {
  const listeners = new Map<string, () => void>();
  const request = vi.fn();
  const api = makeExtensions({ request }, (key, fn) => {
    listeners.set(key, fn);
    return () => { listeners.delete(key); };
  });
  return { listeners, api, request };
}

describe("extension client", () => {
  it("lets the host identify the caller and resolve the action", async () => {
    const { request, api } = setup();
    request.mockResolvedValueOnce([item]).mockResolvedValueOnce({ output: { text: "> Hi" } });
    expect(await api.list(item.point)).toEqual([item]);
    expect(await api.call(item.point, item.id, "call", { text: "Hi" })).toEqual({ text: "> Hi" });
    expect(request.mock.calls).toEqual([
      ["GET", "/api/v1/extensions?point=browser.reader.actions"],
      ["POST", "/api/v1/extensions/call", { point: item.point, id: item.id, call: "call", input: { text: "Hi" } }],
    ]);
  });
  it("never restores stale, disabled or unmounted contributions", async () => {
    const { listeners, request, api } = setup();
    const pending: ((items: ExtensionContribution[]) => void)[] = [];
    request.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const changed = vi.fn();
    const stop = api.watch(item.point, changed);
    listeners.get("extensions.changed")?.();
    pending[1]([]);
    pending[0]([item]);
    await Promise.resolve();
    expect(changed.mock.calls).toEqual([[[]]]);
    listeners.get("context.changed")?.();
    stop();
    stop();
    pending[2]([item]);
    await Promise.resolve();
    expect(listeners.size).toBe(0);
    expect(changed).toHaveBeenCalledTimes(1);
  });
  it("clears a failed read and recovers on reconnect", async () => {
    const { listeners, request, api } = setup();
    request.mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce([item]);
    const changed = vi.fn();
    const stop = api.watch(item.point, changed);
    await Promise.resolve();
    expect(changed).toHaveBeenLastCalledWith([]);
    listeners.get("hello")?.();
    await Promise.resolve();
    expect(changed).toHaveBeenLastCalledWith([item]);
    stop();
  });
});
