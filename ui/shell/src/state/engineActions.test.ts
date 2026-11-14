import { describe, expect, it, vi } from "vitest";
import { engineAction, parseEngineAction } from "./engineActions";
const id = "dev.mini.engine.chromium";
describe("shell engine broker", () => {
  it.each(["download", "warm", "repair", "check"] as const)("brokers %s with the user client", async (action) => {
    const send = vi.fn().mockResolvedValue({ accepted: true });
    expect(await engineAction(id, { engineId: id, action }, send)).toEqual({ ok: true, result: { accepted: true } });
    expect(send).toHaveBeenCalledWith("POST", `/api/v1/engines/${id}/${action}`);
  });
  it("rejects cross-pack actions before issuing any host call", async () => {
    const send = vi.fn();
    expect(await engineAction("untrusted", { action: "remove", engineId: id }, send)).toMatchObject({ ok: false });
    expect(await engineAction(id, { action: "switch", engineId: "system" }, send)).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
  });
  it("allows Browser to switch engines and defaults cookie copying on", async () => {
    const send = vi.fn().mockResolvedValue(null);
    await engineAction("dev.mini.browser", { action: "switch", engineId: "system" }, send);
    expect(send).toHaveBeenLastCalledWith("POST", "/api/v1/engines/switch", { engine: "system", copyCookies: true });
    await engineAction(id, { action: "switch", engineId: id, copyCookies: false }, send);
    expect(send).toHaveBeenLastCalledWith("POST", "/api/v1/engines/switch", { engine: id, copyCookies: false });
  });
  it("cancels without deleting the installed runtime", async () => {
    const send = vi.fn().mockResolvedValue({});
    await engineAction(id, { action: "cancel", engineId: id }, send);
    expect(send.mock.calls).toEqual([["POST", `/api/v1/engines/${id}/cancel`]]);
    await engineAction(id, { action: "remove", engineId: id }, send);
    expect(send).toHaveBeenLastCalledWith("DELETE", `/api/v1/engines/${id}/download`);
  });
  it.each([404, 405])("falls back only for an old host (%s)", async (status) => {
    const send = vi.fn().mockRejectedValueOnce({ status }).mockResolvedValueOnce({});
    expect(await engineAction(id, { action: "cancel", engineId: id }, send)).toMatchObject({ ok: true });
    expect(send).toHaveBeenLastCalledWith("DELETE", `/api/v1/engines/${id}/download`);
  });
  it.each([401, 403, 409, 500])("does not delete on a cancel failure (%s)", async (status) => {
    const send = vi.fn().mockRejectedValue(Object.assign(new Error("Cannot cancel"), { status }));
    expect(await engineAction(id, { action: "cancel", engineId: id }, send)).toEqual({ ok: false, error: "Cannot cancel" });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("encodes ids and returns host failures as results", async () => {
    const send = vi.fn().mockRejectedValue(new Error("Disk full"));
    expect(await engineAction("dev.mini.browser", { action: "download", engineId: "pack/a?b" }, send)).toEqual({ ok: false, error: "Disk full" });
    expect(send).toHaveBeenCalledWith("POST", "/api/v1/engines/pack%2Fa%3Fb/download");
  });
  it.each([null, {}, { action: "evil", engineId: id }, { action: "warm", engineId: "" }, { action: "switch", engineId: id, copyCookies: 1 }])("rejects malformed input %j", (value) => {
    expect(parseEngineAction(value)).toBeNull();
  });
});

it("preserves HTTP status for an old host that returns a plain-text 404", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response("Unknown route", { status: 404 })).mockResolvedValueOnce(new Response("{}"));
  vi.stubGlobal("fetch", fetch);
  try {
    expect(await engineAction(id, { action: "cancel", engineId: id })).toMatchObject({ ok: true });
    expect(fetch.mock.calls.map(([path, init]) => `${init.method} ${path}`)).toEqual([`POST /api/v1/engines/${id}/cancel`, `DELETE /api/v1/engines/${id}/download`]);
  } finally { vi.unstubAllGlobals(); }
});
