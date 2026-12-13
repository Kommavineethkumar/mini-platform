import { describe, expect, it, vi } from "vitest";
import { wv } from "./webview";

const cap = vi.hoisted(() => vi.fn(async () => ({ id: "page" })));
vi.mock("./mini", () => ({ mini: { cap }, viewInstance: () => "browser-view" }));

describe("native page creation", () => {
  it.each(["system", "chromium"])("includes the project storage key for %s", async (engine) => {
    await wv.create({
      url: "https://example.test/", bounds: { x: 0, y: 0, w: 500, h: 300 },
      project: "local:project-123", engine,
    });
    expect(cap).toHaveBeenLastCalledWith("host.webview", "create", expect.objectContaining({
      project: "local:project-123", engine, visible: false, private: false, agent: false,
    }));
  });
});

describe("native page bounds", () => {
  const b = { x: 0, y: 0, w: 500, h: 300 };
  it("sends the bottom-corner radius next to the bounds", async () => {
    await wv.setBounds("page", b, undefined, 18);
    expect(cap).toHaveBeenLastCalledWith("host.webview", "setBounds", { id: "page", bounds: b, radius: 18 });
    await wv.setBounds("page", b, 2, 0);
    expect(cap).toHaveBeenLastCalledWith("host.webview", "setBounds", { id: "page", bounds: b, scale: 2, radius: 0 });
  });
  it("leaves the field out when the shell gave none, so an older host sees the old message", async () => {
    await wv.setBounds("page", b);
    expect(cap).toHaveBeenLastCalledWith("host.webview", "setBounds", { id: "page", bounds: b });
  });
});
