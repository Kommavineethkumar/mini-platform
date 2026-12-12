import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "./mini";
import { fetchIcon, learnIcon, siteIcons } from "./icons";

vi.mock("./mini", () => ({ mini: { kv: { get: vi.fn(async () => null), set: vi.fn(async () => {}), compareExchange: vi.fn(async () => true) } } }));

const origin = "https://docs.example";
const png = "data:image/png;base64,aWNvbg==";

beforeEach(() => { vi.useFakeTimers(); siteIcons.value = {}; });
afterEach(async () => { await vi.runAllTimersAsync(); vi.useRealTimers(); });

/** The native page bridge returns JSON immediately, even when the page starts async work. */
function page() {
  const location = { origin };
  const window = {};
  const drawImage = vi.fn();
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toDataURL: () => png };
  const document = {
    querySelectorAll: () => [{ href: "javascript:alert(1)" }, { href: `${origin}/logo.png` }],
    createElement: () => canvas,
  };
  const fetch = vi.fn(async () => new Response(new Uint8Array(9000), { headers: { "Content-Type": "image/png" } }));
  const Image = class { naturalWidth = 256; naturalHeight = 128; async decode() {} };
  const URL = { createObjectURL: () => "blob:fixture", revokeObjectURL: vi.fn() };
  const evaluate = vi.fn(async (script: string) => {
    const run = new Function("window", "location", "document", "fetch", "Image", "URL", `return ${script}`);
    return JSON.parse(JSON.stringify(run(window, location, document, fetch, Image, URL)));
  });
  return { location, window, fetch, evaluate, drawImage, canvas, URL };
}

it("shares one nonblocking lookup per host and resizes a large image without stretching it", async () => {
  const p = page();
  const a = fetchIcon(`${origin}/one`, p.evaluate);
  const b = fetchIcon(`${origin}/two`, p.evaluate);
  expect(p.evaluate).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(100);
  await Promise.all([a, b]);
  expect(p.fetch).toHaveBeenCalledExactlyOnceWith(`${origin}/logo.png`, expect.objectContaining({ credentials: "same-origin", referrerPolicy: "no-referrer" }));
  expect(p.canvas).toMatchObject({ width: 32, height: 32 });
  expect(p.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 8, 32, 16);
  expect(p.URL.revokeObjectURL).toHaveBeenCalledWith("blob:fixture");
  expect(p.window).toEqual({});
  expect(siteIcons.value).toEqual({ "docs.example": png });
  await fetchIcon(origin, p.evaluate);
  expect(p.evaluate).toHaveBeenCalledTimes(2);
});

it("falls back to the site's icon when a declared response is too large", async () => {
  const p = page();
  p.fetch.mockResolvedValueOnce(new Response(new Uint8Array(256 * 1024 + 1)));
  const result = fetchIcon(origin, p.evaluate);
  await vi.advanceTimersByTimeAsync(100);
  await result;
  expect(p.fetch).toHaveBeenLastCalledWith(`${origin}/favicon.ico`, expect.anything());
  expect(p.drawImage).toHaveBeenCalledTimes(1);
  expect(siteIcons.value["docs.example"]).toBe(png);
});

it("does not carry an icon across navigation or ask internal pages", async () => {
  const p = page();
  await fetchIcon("mini://newtab", p.evaluate);
  expect(p.evaluate).not.toHaveBeenCalled();
  const result = fetchIcon(origin, p.evaluate);
  p.location.origin = "https://other.example";
  await vi.advanceTimersByTimeAsync(100);
  await result;
  expect(siteIcons.value).toEqual({});
  await fetchIcon(origin, p.evaluate);
  expect(p.fetch).toHaveBeenCalledTimes(1);
});

it("stops polling an unresponsive page and retries on a subsequent load", async () => {
  const evaluate = vi.fn().mockResolvedValueOnce(true).mockResolvedValue("pending");
  const result = fetchIcon(origin, evaluate);
  await vi.advanceTimersByTimeAsync(4000);
  await result;
  expect(evaluate).toHaveBeenCalledTimes(6);
  expect(siteIcons.value).toEqual({});
  const p = page();
  const retry = fetchIcon(origin, p.evaluate);
  await vi.advanceTimersByTimeAsync(100);
  await retry;
  expect(siteIcons.value["docs.example"]).toBe(png);
});


it("releases a host even when the view closes before replying", async () => {
  const result = fetchIcon(origin, () => new Promise(() => {}));
  await vi.advanceTimersByTimeAsync(4000);
  await result;
  const evaluate = vi.fn(async () => false);
  await fetchIcon(origin, evaluate);
  expect(evaluate).toHaveBeenCalledTimes(1);
});

it("merges independently learned favicons instead of replacing another pane's persisted icons", async () => {
  const key = "browser.icons";
  const old = { "first.example": png };
  const peer = { ...old, "peer.example": png };
  let stored = old;
  const get = vi.spyOn(mini.kv, "get").mockImplementation(async <T,>(): Promise<T> => stored as T);
  const swap = vi.mocked(mini.kv.compareExchange);
  if (!swap) throw new Error("Expected mocked compareExchange");
  swap.mockClear().mockImplementationOnce(async () => {
    stored = peer;
    return false;
  }).mockImplementationOnce(async (_key, _expected, next) => {
    stored = next as typeof old;
    return true;
  });
  const set = vi.spyOn(mini.kv, "set").mockImplementation(async (_key, next) => { stored = next as typeof old; }).mockClear();
  try {
    learnIcon("current.example", png);
    await vi.advanceTimersByTimeAsync(2000);
    expect(stored).toEqual({ ...peer, "current.example": png });
    expect(swap).toHaveBeenNthCalledWith(1, key, old, { ...old, "current.example": png }, undefined);
    expect(swap).toHaveBeenNthCalledWith(2, key, peer, { ...peer, "current.example": png }, undefined);
    expect(set).not.toHaveBeenCalled();
  } finally { get.mockRestore(); swap.mockReset().mockResolvedValue(true); set.mockRestore(); }
});
