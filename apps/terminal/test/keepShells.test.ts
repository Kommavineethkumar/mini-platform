import { describe, expect, it, vi } from "vitest";
import { syncKeepShells } from "../src/keepShells";
import { readSettings } from "../src/settings";

const host = (mode: "off" | "ask" | "on", extra: { available?: boolean; forcedByEnvironment?: boolean } = {}) => {
  let cur = mode;
  return {
    keep: vi.fn(async () => ({ mode: cur, available: extra.available ?? true, forcedByEnvironment: extra.forcedByEnvironment ?? false })),
    setKeep: vi.fn(async (m: "off" | "ask" | "on") => { cur = m; return { mode: cur, available: true, forcedByEnvironment: false }; }),
  };
};

describe("keep terminals after quitting", () => {
  it("defaults to off and ignores a value it does not know", () => {
    expect(readSettings({}).keepShells).toBe("off");
    expect(readSettings({ keepShells: "always" }).keepShells).toBe("off");
    expect(readSettings({ keepShells: "ask" }).keepShells).toBe("ask");
  });

  it("writes to the host only when it differs", async () => {
    const h = host("off");
    expect(await syncKeepShells(h, "ask")).toEqual({ ok: true, mode: "ask", changed: true });
    expect(h.setKeep).toHaveBeenCalledWith("ask");
    expect(await syncKeepShells(h, "ask")).toEqual({ ok: true, mode: "ask", changed: false });
    expect(h.setKeep).toHaveBeenCalledTimes(1);
  });

  it("leaves a run forced on by the environment alone", async () => {
    const h = host("on", { forcedByEnvironment: true });
    expect(await syncKeepShells(h, "off")).toEqual({ ok: true, mode: "on", changed: false });
    expect(h.setKeep).not.toHaveBeenCalled();
  });

  it("says so when there is no host to keep shells in, and when the host refuses", async () => {
    const none = host("off", { available: false });
    const r = await syncKeepShells(none, "on");
    expect(r.ok).toBe(false);
    expect(none.setKeep).not.toHaveBeenCalled();
    expect((await syncKeepShells(none, "off")).ok).toBe(true);
    const refusing = { keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async () => { throw new Error("forbidden"); } };
    expect(await syncKeepShells(refusing, "on")).toEqual({ ok: false, error: "forbidden" });
  });
});
