// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { CITY_MADE, madeNotice } from "./quickAddMade";

afterEach(() => vi.restoreAllMocks());
it("says the city is kept, and Undo takes that one off", () => {
  const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: {}, invocation: "i" } as never);
  const n = madeNotice({ made: "Tokyo is on your World clock.", kind: CITY_MADE, appId: "dev.mini.platform" }, { cities: [{ zone: "Europe/Paris", label: "Paris" }, { zone: "Asia/Tokyo", label: "Tokyo" }] });
  expect(n.text).toBe("Tokyo is on your World clock.");
  expect(n.more.action).toBe("Undo");
  n.more.onAction?.();
  expect(invoke).toHaveBeenCalledWith({ action: "platform.clock.remove.v1", input: { zone: "Asia/Tokyo", label: "Tokyo" } });
});

it("a city that could not be taken off again is not taken as taken back", async () => {
  const n = madeNotice({ made: "Tokyo is on your World clock.", kind: CITY_MADE, appId: "dev.mini.platform" }, { cities: [{ zone: "Asia/Tokyo", label: "Tokyo" }] });
  const invoke = vi.spyOn(api, "invoke").mockRejectedValueOnce(new Error("offline"));
  expect(await n.more.onAction?.()).toBe(false);
  invoke.mockResolvedValueOnce({ status: "ok", invocation: "i", output: {} } as never);
  expect(await n.more.onAction?.()).toBe(true);
});
