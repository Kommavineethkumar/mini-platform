// Site icons in answers: which action to use, which addresses may ask, and how the store batches, caches and fails quietly.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerIcons, displayAddress, iconSourceOf, linkHost } from "../src/ui/answerIcons";

const PNG = "data:image/png;base64,AAAA";
const SVG = "data:image/svg+xml;utf8,<svg/>";
const BROWSER = "dev.mini.browser";

type Reply = { status: string; output?: unknown };
let calls: { action: string; urls: string[]; opts?: { waitMs?: number } }[];
let answer: (urls: string[]) => Promise<Reply>;
const mini = {
  invoke: (action: string, input: unknown, opts?: { waitMs?: number }) => {
    const urls = (input as { urls: string[] }).urls;
    calls.push({ action, urls, opts });
    return answer(urls);
  },
};
const okWith = (map: Record<string, string>) => async (urls: string[]): Promise<Reply> =>
  ({ status: "ok", output: { icons: Object.fromEntries(urls.filter((u) => map[new URL(u).host.replace(/^www\./, "")]).map((u) => [u, map[new URL(u).host.replace(/^www\./, "")]])) } });
const settle = async (ms = 150) => { await vi.advanceTimersByTimeAsync(ms); };

let store: AnswerIcons;
beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  answer = okWith({ "example.com": PNG });
  store = new AnswerIcons();
  store.setSource(mini, "browser.icons.v1");
});
afterEach(() => { vi.useRealTimers(); });

describe("iconSourceOf", () => {
  it("finds the Browser's action and nothing else", () => {
    const ok = { id: "browser.icons.v1", appId: BROWSER, sideEffect: "none" };
    expect(iconSourceOf([{ id: "files.search.v1", appId: "dev.mini.files", sideEffect: "none" }, ok])).toBe("browser.icons.v1");
    expect(iconSourceOf([])).toBeUndefined();
    expect(iconSourceOf([{ ...ok, appId: "dev.other.app" }])).toBeUndefined();
    expect(iconSourceOf([{ ...ok, sideEffect: "write" }])).toBeUndefined();
    expect(iconSourceOf([{ ...ok, id: "browser.icons.extra" }])).toBeUndefined();
  });
  it("takes the newest version when there are several", () => {
    const a = (v: number) => ({ id: `browser.icons.v${v}`, appId: BROWSER, sideEffect: "none" });
    expect(iconSourceOf([a(1), a(2)])).toBe("browser.icons.v2");
    expect(iconSourceOf([a(9), a(10)])).toBe("browser.icons.v10");
  });
});

describe("linkHost", () => {
  it("reads http and https only, drops www, keeps the port", () => {
    expect(linkHost("https://www.Example.com/a?b=1")).toBe("example.com");
    expect(linkHost("http://localhost:3000/x")).toBe("localhost:3000");
    expect(linkHost("mailto:a@example.com")).toBeNull();
    expect(linkHost("javascript:alert(1)")).toBeNull();
    expect(linkHost("data:image/png;base64,AAAA")).toBeNull();
    expect(linkHost("/relative")).toBeNull();
    expect(linkHost("not a url")).toBeNull();
  });
});

describe("displayAddress", () => {
  it("shows the host and a short path, and leaves the query out", () => {
    expect(displayAddress("https://www.example.com/")).toBe("example.com");
    expect(displayAddress("https://example.com/a/b?x=1#top")).toBe("example.com/a/b");
    expect(displayAddress("https://example.com/a-very-long-path/that-goes-on/and-on")).toBe("example.com/a-very-long-path/that-g…");
    expect(displayAddress("not a url")).toBe("not a url");
  });
});

describe("the store", () => {
  it("batches hosts, asks at most 20, and one call at a time", async () => {
    let release: (r: Reply) => void = () => {};
    answer = () => new Promise<Reply>((r) => { release = r; });
    for (let i = 0; i < 25; i++) store.want(`https://site${i}.test/page`);
    store.want("https://site0.test/other");
    expect(calls).toHaveLength(0);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.urls).toHaveLength(20);
    expect(calls[0]?.action).toBe("browser.icons.v1");
    expect(calls[0]?.opts).toEqual({ waitMs: 0 });
    await settle(1000);
    expect(calls).toHaveLength(1); // the first call has not answered yet
    release({ status: "ok", output: { icons: {} } });
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.urls).toHaveLength(5);
  });

  it("asks once per host however often it is wanted", async () => {
    store.want("https://example.com/a");
    store.want("https://www.example.com/b");
    store.want("https://example.com/a");
    await settle();
    store.want("https://example.com/c");
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.urls).toEqual(["https://example.com/a"]);
    expect(store.get("https://example.com/zzz")).toBe(PNG);
    expect(store.get("https://www.example.com/b")).toBe(PNG);
  });

  it("tells subscribers when icons arrive, and stops after unsubscribing", async () => {
    const seen = vi.fn();
    const off = store.subscribe(seen);
    store.want("https://example.com/");
    await settle();
    expect(seen).toHaveBeenCalledTimes(1);
    off();
    store.want("https://other.test/");
    await settle();
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("asks nothing for mailto, javascript and relative links, or without a source", async () => {
    store.want("mailto:a@example.com");
    store.want("javascript:alert(1)");
    store.want("/relative");
    await settle();
    expect(calls).toHaveLength(0);
    const idle = new AnswerIcons();
    idle.want("https://example.com/");
    await settle();
    expect(calls).toHaveLength(0);
    expect(idle.get("https://example.com/")).toBeUndefined();
  });

  it("a miss is remembered for five minutes and a failure for one", async () => {
    store.want("https://nothing.test/");
    await settle();
    expect(calls).toHaveLength(1);
    store.want("https://nothing.test/");
    await settle(4 * 60_000);
    expect(calls).toHaveLength(1);
    await settle(61_000);
    store.want("https://nothing.test/");
    await settle();
    expect(calls).toHaveLength(2);

    answer = async () => { throw new Error("offline"); };
    store.want("https://fails.test/");
    await settle();
    expect(calls).toHaveLength(3);
    store.want("https://fails.test/");
    await settle(30_000);
    expect(calls).toHaveLength(3);
    answer = okWith({ "fails.test": SVG });
    await settle(31_000);
    store.want("https://fails.test/");
    await settle();
    expect(calls).toHaveLength(4);
    expect(store.get("https://fails.test/")).toBe(SVG);
  });

  it("a denied, waiting or junk reply gives no icon and no throw", async () => {
    const replies: Reply[] = [
      { status: "denied" }, { status: "waiting" }, { status: "ok" }, { status: "ok", output: null },
      { status: "ok", output: { icons: "nope" } }, { status: "ok", output: { icons: [PNG] } },
    ];
    for (const [i, r] of replies.entries()) {
      answer = async () => r;
      const url = `https://j${i}.test/`;
      store.want(url);
      await settle();
      expect(store.get(url)).toBeUndefined();
    }
    expect(calls).toHaveLength(replies.length);
  });

  it("a value that is not an image data url is dropped", async () => {
    answer = async (urls) => ({ status: "ok", output: { icons: {
      [urls[0] as string]: "https://tracker.test/pixel.png", [urls[1] as string]: "javascript:alert(1)", [urls[2] as string]: "data:text/html;base64,AAAA",
      [urls[3] as string]: `data:image/png;base64,${"A".repeat(8 * 1024)}`, [urls[4] as string]: 7, [urls[5] as string]: PNG,
      "https://not-asked.test/": PNG,
    } } });
    const urls = ["a", "b", "c", "d", "e", "f"].map((h) => `https://${h}.test/`);
    for (const u of urls) store.want(u);
    await settle();
    expect(urls.map((u) => store.get(u))).toEqual([undefined, undefined, undefined, undefined, undefined, PNG]);
    expect(store.get("https://not-asked.test/")).toBeUndefined();
  });

  it("keeps at most 200 hosts, the oldest going first", async () => {
    answer = async (urls) => ({ status: "ok", output: { icons: Object.fromEntries(urls.map((u) => [u, PNG])) } });
    for (let i = 0; i < 210; i++) store.want(`https://h${i}.test/`);
    for (let i = 0; i < 12; i++) await settle();
    expect(store.get("https://h0.test/")).toBeUndefined();
    expect(store.get("https://h209.test/")).toBe(PNG);
    expect(store.size).toBeLessThanOrEqual(200);
  });

  it("forgets everything when the source changes or goes away, and ignores a late reply", async () => {
    let release: (r: Reply) => void = () => {};
    answer = () => new Promise<Reply>((r) => { release = r; });
    store.want("https://example.com/");
    await settle();
    store.setSource(mini, undefined);
    release({ status: "ok", output: { icons: { "https://example.com/": PNG } } });
    await settle();
    expect(store.get("https://example.com/")).toBeUndefined();
    answer = okWith({ "example.com": PNG });
    store.setSource(mini, "browser.icons.v1");
    store.want("https://example.com/");
    await settle();
    expect(store.get("https://example.com/")).toBe(PNG);
    const asked = calls.length;
    store.setSource(mini, "browser.icons.v1"); // the same source again changes nothing
    expect(store.get("https://example.com/")).toBe(PNG);
    store.want("https://example.com/");
    await settle();
    expect(calls).toHaveLength(asked);
  });

  it("leaves a call that needs the person's OK alone for a long while, so no request is raised again and again", async () => {
    answer = async () => ({ status: "pending" });
    store.want("https://example.com/");
    await settle();
    expect(calls).toHaveLength(1);
    await settle(5 * 60_000);
    store.want("https://example.com/");
    await settle();
    expect(calls).toHaveLength(1);
    expect(store.get("https://example.com/")).toBeUndefined();
  });
});
