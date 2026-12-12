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
