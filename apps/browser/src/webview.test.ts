import { describe, expect, it, vi } from "vitest";
import { wv } from "./webview";

const cap = vi.hoisted(() => vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ id: "page" })));
const create = vi.hoisted(() => vi.fn(async (o: Record<string, unknown>) => {
  const r = await cap("host.webview", "create", o);
  return { id: r.id, created: r };
}));
vi.mock("./mini", () => ({ mini: { cap, webview: { create, attach: (id: string) => ({ call: (op: string, a: Record<string, unknown> = {}) => cap("host.webview", op, { ...a, id }) }) } }, viewInstance: () => "browser-view" }));

describe("native page creation", () => {
  it.each(["system", "chromium"])("includes the project storage key for %s", async (engine) => {
    await wv.create({
      url: "https://example.test/", bounds: { x: 0, y: 0, w: 500, h: 300 },
      project: "local:project-123", engine,
    });
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({
      project: "local:project-123", engine, visible: false, private: false, agent: false, viewInstance: "browser-view",
    }));
  });
  it("draws the page's right-click menu itself, except on the agent's own pages", async () => {
    const at = { url: "https://example.test/", bounds: { x: 0, y: 0, w: 5, h: 5 } };
    await wv.create(at);
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ pageMenu: true }));
    await wv.create({ ...at, agent: true });
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ pageMenu: false }));
  });
  it("returns the host's full answer, falling back to the id from an older SDK", async () => {
    cap.mockResolvedValueOnce({ id: "p2", engine: "chromium", navigationError: "dns" } as never);
    expect(await wv.create({ url: "https://example.test/", bounds: { x: 0, y: 0, w: 5, h: 5 } }))
      .toEqual({ id: "p2", engine: "chromium", navigationError: "dns" });
    create.mockResolvedValueOnce({ id: "p3" } as never);
    expect(await wv.create({ url: "https://example.test/", bounds: { x: 0, y: 0, w: 5, h: 5 } })).toEqual({ id: "p3" });
  });
});

describe("downloads that wait for an answer (CONTRACT § 3.1.1)", () => {
  it("asks every page it creates to hold its downloads", async () => {
    await wv.create({ url: "https://example.test/", bounds: { x: 0, y: 0, w: 500, h: 300 } });
    expect(cap).toHaveBeenLastCalledWith("host.webview", "create", expect.objectContaining({ holdDownloads: true }));
  });
  it("answers a download by its page and id", async () => {
    await wv.answerDownload("page", "g-1", false);
    expect(cap).toHaveBeenLastCalledWith("host.webview", "answerDownload", { id: "page", downloadId: "g-1", allow: false });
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
