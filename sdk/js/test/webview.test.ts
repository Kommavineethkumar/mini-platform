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
