// Loose-coupling app view opener in Agent (ui/common.tsx): checks whether peer apps (Canvas, Builder, Creative)
// are installed and enabled before opening them, showing a plain-word toast if missing or turned off.
import { describe, expect, it, vi } from "vitest";
import { openAppView } from "../src/ui/common";
import type { Controller } from "../src/ui/controller";

function fakeController(opts: { apps?: unknown; requestErr?: boolean; noRequest?: boolean } = {}) {
  const openView = vi.fn();
  const toast = vi.fn();
  const mini: Record<string, unknown> = { ui: { openView, toast } };
  if (!opts.noRequest) {
    mini.request = opts.requestErr
      ? vi.fn(async () => { throw new Error("offline"); })
      : vi.fn(async () => opts.apps ?? []);
  }
  return {
    c: { mini } as unknown as Pick<Controller, "mini">,
    openView,
    toast,
  };
}

describe("Agent openAppView loose-coupling helper", () => {
  it("opens the peer app when installed and enabled", async () => {
    const { c, openView, toast } = fakeController({ apps: [{ id: "dev.mini.canvas", enabled: true }] });
    const ok = await openAppView(c, { id: "dev.mini.canvas", name: "Canvas" }, { view: "main", params: { work: "w1" } });
    expect(ok).toBe(true);
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.canvas", view: "main", params: { work: "w1" } });
    expect(toast).not.toHaveBeenCalled();
  });

  it("toasts a plain message and skips openView when peer app is absent or turned off", async () => {
    const absent = fakeController({ apps: [{ id: "dev.mini.notes", enabled: true }] });
    expect(await openAppView(absent.c, { id: "dev.mini.canvas", name: "Canvas" }, { view: "main" })).toBe(false);
    expect(absent.openView).not.toHaveBeenCalled();
    expect(absent.toast).toHaveBeenCalledWith("Canvas is not installed here. Install it from the Library, then try again.");

    const off = fakeController({ apps: [{ id: "dev.mini.builder", enabled: false }] });
    expect(await openAppView(off.c, { id: "dev.mini.builder", name: "Builder" }, { view: "main" })).toBe(false);
    expect(off.openView).not.toHaveBeenCalled();
    expect(off.toast).toHaveBeenCalledWith("Builder is turned off. Turn it on in the Library, then try again.");
  });

  it("still calls openView when mini.request is unavailable or rejects", async () => {
    const noReq = fakeController({ noRequest: true });
    expect(await openAppView(noReq.c, { id: "dev.mini.canvas", name: "Canvas" }, { view: "main" })).toBe(true);
    expect(noReq.openView).toHaveBeenCalledTimes(1);

    const errReq = fakeController({ requestErr: true });
    expect(await openAppView(errReq.c, { id: "dev.mini.canvas", name: "Canvas" }, { view: "main" })).toBe(true);
    expect(errReq.openView).toHaveBeenCalledTimes(1);
  });
});
