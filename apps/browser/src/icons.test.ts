import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchIcon, siteIcons } from "./icons";

vi.mock("./mini", () => ({ mini: { kv: { set: vi.fn(async () => {}) } } }));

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
