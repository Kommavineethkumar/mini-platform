import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ fetch: vi.fn(), openOutside: vi.fn(), standalone: false }));
vi.mock("./mini", async (orig) => ({
  ...(await orig<typeof import("./mini")>()),
  get standalone() { return host.standalone; },
  mini: { net: { fetch: host.fetch }, ui: { openOutside: host.openOutside } },
}));
const { settings } = await import("./state");
const { orgPolicy } = await import("./orgPolicy");
const { forgetFrame, frameWords, noteFrameLoad, openRefusedOutside, readFrameDocument, refusedFor, unsureFor } = await import("./frameRefused");

// SET-39: a framed page whose site refused to be shown inside Mini.
const BANK = "https://bank.example/login?next=%2Fhome#top", NEWS = "https://news.example/";
const on = (v: boolean) => { settings.value = { ...settings.value, labsFrameRefused: v }; };
const answers = (status: number, headers: Record<string, string> = {}) => ({ status, ok: status < 300, headers });
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const REFUSES = answers(200, { "x-frame-options": "DENY" });

beforeEach(() => { on(true); host.standalone = false; host.fetch.mockReset().mockResolvedValue(REFUSES); host.openOutside.mockReset().mockResolvedValue(true); });
afterEach(() => { for (const id of ["t1", "t2"]) forgetFrame(id); frameWords.value = {}; vi.unstubAllGlobals(); });

it("reads accessible documents without probing a sandboxed window", () => {
  const frame = document.createElement("iframe");
  const read = vi.fn(() => document);
  Object.defineProperty(frame, "contentDocument", { get: read });
  vi.stubGlobal("origin", "null");
  expect(readFrameDocument(frame)).toBeNull();
  expect(read).not.toHaveBeenCalled();
  vi.stubGlobal("origin", "https://example.org");
  expect(readFrameDocument(frame)).toBe(document);
});

describe("a frame that can be read", () => {
  it("says it by itself, and nobody is asked", async () => {
    noteFrameLoad("t1", BANK, "about:blank");
    await settle();
    expect(refusedFor("t1", BANK)).toBe(BANK);
    expect(refusedFor("t1", NEWS)).toBeUndefined();
    noteFrameLoad("t1", NEWS, NEWS);
    expect(frameWords.value).toEqual({});
    expect(host.fetch).not.toHaveBeenCalled();
  });
});

describe("a frame that can't be read", () => {
  it("asks that site alone, for the headers of that address, once it has loaded", async () => {
    noteFrameLoad("t1", BANK, null);
    expect(refusedFor("t1", BANK)).toBeUndefined();
    await settle();
    expect(host.fetch).toHaveBeenCalledExactlyOnceWith("https://bank.example/login?next=%2Fhome", { method: "HEAD", timeoutMs: expect.any(Number), followRedirects: false });
    expect(refusedFor("t1", BANK)).toBe(BANK);
    expect(unsureFor("t1", BANK)).toBeUndefined();
  });
  it("says nothing of a page that shows", async () => {
    host.fetch.mockResolvedValue(answers(200));
    noteFrameLoad("t1", NEWS, null);
    await settle();
    expect(frameWords.value).toEqual({});
  });
  it("claims nothing when the site gives no clear answer, and says that it does not know", async () => {
    host.fetch.mockResolvedValueOnce(answers(403, { "x-frame-options": "SAMEORIGIN" })).mockRejectedValueOnce(new Error("a private address"));
    noteFrameLoad("t1", BANK, null);
    noteFrameLoad("t2", "http://192.168.1.4/", null);
    await settle();
    expect(refusedFor("t1", BANK)).toBeUndefined();
    expect(unsureFor("t1", BANK)).toBe(BANK);
    expect(unsureFor("t2", "http://192.168.1.4/")).toBe("http://192.168.1.4/");
  });
  it("drops an answer that comes after the tab went on, and never notes a page that went on by itself", async () => {
    let first: (r: unknown) => void = () => {};
    host.fetch.mockReturnValueOnce(new Promise((r) => { first = r; })).mockResolvedValueOnce(answers(200));
    noteFrameLoad("t1", BANK, null);
    noteFrameLoad("t1", NEWS, null);
    first(REFUSES);
    await settle();
    expect(frameWords.value).toEqual({});

    host.fetch.mockReturnValueOnce(new Promise((r) => { first = r; }));
    noteFrameLoad("t2", BANK, null);
    noteFrameLoad("t2", BANK, null); // the page in the frame opened another one: there is a page, so it was not refused
    first(REFUSES);
    await settle();
    expect(frameWords.value).toEqual({});
    expect(host.fetch).toHaveBeenCalledTimes(3);
  });
  it("asks again on Reload and keeps the note up meanwhile; a site that changed its mind shows", async () => {
    noteFrameLoad("t1", BANK, null);
    await settle();
    host.fetch.mockResolvedValue(answers(200));
    noteFrameLoad("t1", "about:blank", null);
    expect(refusedFor("t1", BANK)).toBe(BANK);
    noteFrameLoad("t1", BANK, null);
    expect(refusedFor("t1", BANK)).toBe(BANK);
    await settle();
    expect(refusedFor("t1", BANK)).toBeUndefined();
  });
  it("goes on where the page is sent on to, and never to an address the organisation stops", async () => {
    const before = orgPolicy.value;
    try {
      host.fetch.mockResolvedValueOnce(answers(302, { location: "/in" })).mockResolvedValueOnce(REFUSES);
      noteFrameLoad("t1", NEWS, null);
      await settle();
      expect(host.fetch.mock.calls.map((c) => c[0])).toEqual([NEWS, `${NEWS}in`]);
      expect(refusedFor("t1", NEWS)).toBe(NEWS);

      host.fetch.mockClear();
      orgPolicy.value = { ...before, blockedDomains: ["bank.example"] };
      host.fetch.mockResolvedValueOnce(answers(301, { location: BANK }));
      noteFrameLoad("t2", "https://short.example/b", null);
      await settle();
      expect(host.fetch.mock.calls.map((c) => c[0])).toEqual(["https://short.example/b"]);
      expect(unsureFor("t2", "https://short.example/b")).toBe("https://short.example/b");
      noteFrameLoad("t2", BANK, null);
      await settle();
      expect(host.fetch).toHaveBeenCalledTimes(1);
    } finally { orgPolicy.value = before; }
  });
  it("stops after a few addresses that lead on and on", async () => {
    host.fetch.mockResolvedValue(answers(302, { location: "/again" }));
    noteFrameLoad("t1", NEWS, null);
    await vi.waitFor(() => expect(unsureFor("t1", NEWS)).toBe(NEWS));
    expect(host.fetch).toHaveBeenCalledTimes(6);
  });
  it("asks nothing for a private tab or an agent's", async () => {
    noteFrameLoad("t1", BANK, null, false);
    await settle();
    expect(host.fetch).not.toHaveBeenCalled();
    expect(unsureFor("t1", BANK)).toBe(BANK);
  });
  it("asks and keeps nothing with the setting off, and forgets a closed tab", async () => {
    on(false);
    noteFrameLoad("t1", BANK, null);
    noteFrameLoad("t1", BANK, "about:blank");
    await settle();
    expect(host.fetch).not.toHaveBeenCalled();
    expect(frameWords.value).toEqual({});
    on(true);
    noteFrameLoad("t2", BANK, null);
    forgetFrame("t2");
    await settle();
    expect(frameWords.value).toEqual({});
  });
  it("has no host to ask through in the standalone preview, so it does not know", () => {
    host.standalone = true;
    noteFrameLoad("t1", BANK, null);
    expect(host.fetch).not.toHaveBeenCalled();
    expect(unsureFor("t1", BANK)).toBe(BANK);
  });
});

describe("opening the page outside Mini", () => {
  it("has the shell open it, and opens it from here only when the shell did not", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    openRefusedOutside(BANK);
    await settle();
    expect(host.openOutside).toHaveBeenCalledExactlyOnceWith(BANK);
    expect(open).not.toHaveBeenCalled();
    host.openOutside.mockResolvedValue(false);
    openRefusedOutside(BANK);
    await settle();
    expect(open).toHaveBeenCalledExactlyOnceWith(BANK, "_blank", "noopener");
    open.mockRestore();
  });
});
