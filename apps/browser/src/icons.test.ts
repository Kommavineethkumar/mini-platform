import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "./mini";
import { fetchIcon, forgetMovingIcons, learnIcon, movingIcons, siteIcons } from "./icons";

vi.mock("./mini", () => ({ mini: { kv: { get: vi.fn(async () => null), set: vi.fn(async () => {}), compareExchange: vi.fn(async () => true) } } }));

const origin = "https://docs.example";
const png = "data:image/png;base64,aWNvbg==";

beforeEach(() => { vi.useFakeTimers(); siteIcons.value = {}; forgetMovingIcons(); });
afterEach(async () => { await vi.runAllTimersAsync(); vi.useRealTimers(); });

/** The native page bridge returns JSON immediately, even when the page starts async work. */
function page(title = "Docs") {
  const location = { origin };
  const window = {};
  const drawImage = vi.fn();
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toDataURL: () => png };
  const document = {
    title,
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

it("takes the file the site keeps for its icon, not the count a page opened with", async () => {
  const p = page("Inbox (3)");
  await asked(origin, p);
  expect(p.fetch).toHaveBeenCalledExactlyOnceWith(`${origin}/favicon.ico`, expect.anything());
  const none = page("Inbox (3)");
  none.location.origin = "https://chat.example";
  none.fetch.mockResolvedValue(new Response("", { status: 404 }));
  await asked("https://chat.example", none);
  expect(none.fetch).toHaveBeenCalledTimes(1);
  expect(siteIcons.value).toEqual({ "docs.example": png });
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

const moving = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle r="4"><animate attributeName="r" values="2;6;2" dur="1s" repeatCount="indefinite"/></circle></svg>';
const asked = async (url: string, p: ReturnType<typeof page>) => { const r = fetchIcon(url, p.evaluate); await vi.advanceTimersByTimeAsync(100); await r; };

it("keeps a site's moving icon beside the still one, and never in the store", async () => {
  const p = page();
  p.fetch.mockResolvedValueOnce(new Response(moving, { headers: { "Content-Type": "image/svg+xml" } }));
  await asked(origin, p);
  expect(siteIcons.value).toEqual({ "docs.example": png });
  expect(movingIcons.value).toEqual({ "docs.example": `data:image/svg+xml;base64,${btoa(moving)}` });
  await vi.advanceTimersByTimeAsync(2000);
  expect(JSON.stringify(vi.mocked(mini.kv.compareExchange)?.mock.calls)).not.toContain("svg+xml");
});

it("asks a site whose still icon is kept once whether its icon moves, and leaves the kept one if not", async () => {
  const old = "data:image/png;base64,b2xk";
  siteIcons.value = { "docs.example": old, "live.example": old };
  const p = page();
  await asked(origin, p);
  expect(p.fetch).toHaveBeenCalledTimes(1);
  expect(siteIcons.value["docs.example"]).toBe(old);
  await asked(`${origin}/again`, p);
  expect(p.fetch).toHaveBeenCalledTimes(1);
  const live = page();
  live.location.origin = "https://live.example";
  live.fetch.mockResolvedValueOnce(new Response(moving));
  await asked("https://live.example/", live);
  expect(siteIcons.value["live.example"]).toBe(png); // a frame of the one that moves
  expect(Object.keys(movingIcons.value)).toEqual(["live.example"]);
});

it("does not take a moving icon on the page's word, and holds the newest 24", async () => {
  const p = page();
  p.evaluate.mockImplementation(async (script: string) => (script.includes("querySelectorAll") ? true : { icon: png, motion: "data:image/gif;base64,aWNvbg==" }));
  await asked(origin, p);
  expect(movingIcons.value).toEqual({});
  const motion = `data:image/svg+xml;base64,${btoa(moving)}`;
  p.evaluate.mockImplementation(async (script: string) => (script.includes("querySelectorAll") ? true : { icon: png, motion }));
  for (let i = 0; i < 26; i++) await asked(`https://s${i}.example/`, p);
  expect(Object.keys(movingIcons.value)).toHaveLength(24);
  expect(movingIcons.value["s1.example"]).toBeUndefined();
  const calls = p.evaluate.mock.calls.length;
  await asked("https://s1.example/", p); // let go, so its next load reads it again
  expect(p.evaluate.mock.calls.length).toBeGreaterThan(calls);
  expect(movingIcons.value["s1.example"]).toBe(motion);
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
