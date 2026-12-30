import { describe, expect, it, vi } from "vitest";
import { makeWebview, type WebviewDeps } from "../src/webview";

function deps(answer: Record<string, unknown> = { id: "p1" }) {
  const offs: Array<ReturnType<typeof vi.fn>> = [];
  let handler: ((e: { id: string; type: string }) => void) | undefined;
  const d = {
    cap: vi.fn(async (_c: string, op: string) => (op === "create" ? answer : {})),
    hostEvent: vi.fn((_t: string, cb: (e: never) => void) => {
      handler = cb as never;
      const off = vi.fn(() => { handler = undefined; });
      offs.push(off);
      return off;
    }),
    rect: vi.fn(async () => ({ x: 0, y: 0, w: 0, h: 0 })),
    onRect: vi.fn(() => () => {}),
  } as unknown as WebviewDeps & { cap: ReturnType<typeof vi.fn>; hostEvent: ReturnType<typeof vi.fn> };
  return { d, offs, fire: (e: { id: string; type: string }) => handler?.(e) };
}
const bounds = { x: 0, y: 0, w: 10, h: 10 };

describe("mini.webview.create", () => {
  it("passes visible and project through, and leaves them out when not given", async () => {
    const { d } = deps();
    await makeWebview(d).create({ url: "https://a.test/", bounds, visible: true, project: "local:p" });
    expect(d.cap).toHaveBeenLastCalledWith("host.webview", "create", expect.objectContaining({ visible: true, project: "local:p" }));
    await makeWebview(d).create({ url: "https://a.test/", bounds });
    const body = d.cap.mock.calls.at(-1)?.[2] as Record<string, unknown>;
    expect("visible" in body || "project" in body).toBe(false);
  });

  it("passes holdDownloads through so the engine can wait for answerDownload (F3-4)", async () => {
    const { d } = deps();
    await makeWebview(d).create({ url: "https://a.test/", bounds, holdDownloads: true });
    expect(d.cap).toHaveBeenLastCalledWith("host.webview", "create", expect.objectContaining({ holdDownloads: true }));
    await makeWebview(d).create({ url: "https://a.test/", bounds });
    expect(d.cap.mock.calls.at(-1)?.[2]).not.toHaveProperty("holdDownloads");
  });

  it("passes the ground a page opens on, and leaves it out when none is asked (Dark websites)", async () => {
    const { d } = deps();
    await makeWebview(d).create({ url: "https://a.test/", bounds, startGround: "#18181b" });
    expect(d.cap).toHaveBeenLastCalledWith("host.webview", "create", expect.objectContaining({ startGround: "#18181b" }));
    await makeWebview(d).create({ url: "https://a.test/", bounds });
    expect(d.cap.mock.calls.at(-1)?.[2]).not.toHaveProperty("startGround");
  });

  it("passes the sites whose pages wait to be drawn, and leaves the list out when it is empty (Hide parts of a site)", async () => {
    const { d } = deps();
    await makeWebview(d).create({ url: "https://a.test/", bounds, startHold: ["a.test"] });
    expect(d.cap).toHaveBeenLastCalledWith("host.webview", "create", expect.objectContaining({ startHold: ["a.test"] }));
    await makeWebview(d).create({ url: "https://a.test/", bounds, startHold: [] });
    expect(d.cap.mock.calls.at(-1)?.[2]).not.toHaveProperty("startHold");
    await makeWebview(d).create({ url: "https://a.test/", bounds, pageMenu: true });
    expect(d.cap).toHaveBeenLastCalledWith("host.webview", "create", expect.objectContaining({ pageMenu: true }));
    await makeWebview(d).create({ url: "https://a.test/", bounds, popups: true, popup: "wv_1" });
    expect(d.cap).toHaveBeenLastCalledWith("host.webview", "create", expect.objectContaining({ popups: true, popup: "wv_1" }));
  });

  it("keeps the host's full answer", async () => {
    const { d } = deps({ id: 7, engine: "chromium", navigationError: "dns" });
    const w = await makeWebview(d).create({ url: "https://a.test/", bounds });
    expect(w.id).toBe("7");
    expect(w.created).toMatchObject({ id: "7", engine: "chromium", navigationError: "dns" });
  });

  it("listens for host events only while someone is subscribed", async () => {
    const { d, offs, fire } = deps();
    const w = await makeWebview(d).create({ url: "https://a.test/", bounds });
    expect(d.hostEvent).not.toHaveBeenCalled();
    const seen: string[] = [];
    const a = w.on((e) => seen.push(`a:${e.type}`));
    const b = w.on((e) => seen.push(`b:${e.type}`));
    expect(d.hostEvent).toHaveBeenCalledTimes(1);
    fire({ id: "p1", type: "loaded" });
    fire({ id: "other", type: "loaded" });
    expect(seen).toEqual(["a:loaded", "b:loaded"]);
    a();
    expect(offs[0]).not.toHaveBeenCalled();
    b();
    expect(offs[0]).toHaveBeenCalledTimes(1);
    w.on(() => {});
    expect(d.hostEvent).toHaveBeenCalledTimes(2);
  });
});

describe("mini.webview.attach", () => {
  it("drives an existing page by id without creating anything", async () => {
    const { d } = deps();
    const w = makeWebview(d).attach("p9");
    expect(w).toMatchObject({ id: "p9", native: true, created: undefined });
    expect(d.cap).not.toHaveBeenCalled();
    await w.navigate("https://b.test/");
    await w.call("input", { events: [] });
    expect(d.cap).toHaveBeenCalledWith("host.webview", "navigate", { url: "https://b.test/", id: "p9" });
    expect(d.cap).toHaveBeenCalledWith("host.webview", "input", { events: [], id: "p9" });
  });

  it("refuses an empty id", () => {
    const { d } = deps();
    expect(() => makeWebview(d).attach("")).toThrow(/page id/);
  });

  it("hears only its own page's events", async () => {
    const { d, fire } = deps();
    const seen: string[] = [];
    makeWebview(d).attach("p9").on((e) => seen.push(e.event));
    fire({ id: "other", type: "webview.event", event: "loaded" } as never);
    fire({ id: "p9", type: "webview.event", event: "loaded" } as never);
    expect(seen).toEqual(["loaded"]);
  });
});
