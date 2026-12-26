import { describe, expect, it } from "vitest";
import { axisOf, byItself, callFrom, curlOf, digest, failedLines, filesLine, groupCalls, groupSaid, headline, isOwn, leftBehind, nameOf, reportText, resultSaid, sameKey, timeSaid, watchedLine, type Call } from "./calls";

let seq = 0;
const T = 1_766_000_000_000;
const call = (what: string, at: number, more: Partial<Call> = {}): Call => {
  const [method = "GET", path = "/"] = what.split(" ");
  return { seq: ++seq, method, url: path.startsWith("http") ? path : `https://shop.example${path}`, host: path.startsWith("http") ? new URL(path).host : "shop.example", kind: "fetch", at: T + at, ms: 80, status: 200, broke: false, ...more };
};

describe("an entry of the engine's", () => {
  it("is checked field by field, and one without a web address is left out", () => {
    expect(callFrom({ seq: 3, method: "post", url: "https://a.test/x?y=1", status: 500, type: "xhr", ms: 12, bytes: 9, ts: 50, failed: false })).toEqual({ seq: 3, method: "POST", url: "https://a.test/x?y=1", host: "a.test", kind: "xhr", at: 50, ms: 12, status: 500, bytes: 9, broke: false });
    for (const bad of [null, {}, { seq: 1, ts: 1, url: "data:text/plain,x" }, { seq: 1, ts: 1, url: "nonsense" }, { ts: 1, url: "https://a.test/" }]) expect(callFrom(bad)).toBeNull();
    expect(callFrom({ seq: 1, ts: 1, url: "https://a.test/", status: 9999, method: "GET; rm", ms: -4 })).toEqual({ seq: 1, method: "", url: "https://a.test/", host: "a.test", kind: "other", at: 1, broke: false });
  });
  it("an engine that notes the end has the start worked out", () => {
    expect(callFrom({ seq: 1, ts: 1000, ms: 300, url: "https://a.test/" }, true)?.at).toBe(700);
  });
});

describe("which calls are the page's own", () => {
  const ads = (h: string) => h === "ads.test";
  it("what its code asks for and the forms it sends, not its files or its trackers", () => {
    expect(isOwn(call("GET /cart", 0))).toBe(true);
    expect(isOwn(call("POST /join", 0, { kind: "document" }))).toBe(true);
    expect(isOwn(call("GET /join", 0, { kind: "document" }))).toBe(false);
    expect(isOwn(call("GET /a.png", 0, { kind: "image" }))).toBe(false);
    expect(isOwn(call("POST https://ads.test/hit", 0), ads)).toBe(false);
  });
  it("a picture is a file however it was asked for: the Browser reads a tab's own from inside the page", () => {
    expect(isOwn(call("GET /favicon.ico", 0, { status: 404 }))).toBe(false);
    expect(isOwn(call("GET /logo.svg?v=2", 0))).toBe(false);
    expect(isOwn(call("POST /avatar.png", 0))).toBe(true);
    expect(isOwn(call("GET /resize?file=a.png", 0))).toBe(true);
  });
  it("a lost call counts though the engine can't say what kind it was; a check before a call does not", () => {
    expect(isOwn(call("GET /stock", 0, { kind: "other", broke: true, status: undefined }))).toBe(true);
    expect(isOwn(call("GET /favicon.ico", 0, { kind: "other", status: 404 }))).toBe(false);
    expect(isOwn(call("OPTIONS /stock", 0, { kind: "other", broke: true }))).toBe(false);
  });
});

describe("how a call went, in words", () => {
  it("says failed, slow or OK with the one number that matters", () => {
    expect(resultSaid(call("POST /orders", 0, { status: 500 }))).toBe("Failed, 500");
    expect(resultSaid(call("POST /orders", 0, { status: undefined, broke: true }))).toBe("Failed, no answer");
    expect(resultSaid(call("GET /report", 0, { broke: true }))).toBe("Failed, cut off");
    expect(resultSaid(call("GET /report", 0, { ms: 3412 }))).toBe("Slow, 3.4 s");
    expect(resultSaid(call("GET /cart", 0, { ms: 84 }))).toBe("OK, 84 ms");
    expect(resultSaid(call("POST /join", 0, { status: 303 }))).toBe("Sent on, 80 ms");
    expect(resultSaid(call("GET /cart", 0, { status: undefined }))).toBe("Took 80 ms");
  });
  it("times read as a person would say them", () => { expect([timeSaid(999), timeSaid(1000), timeSaid(59_940), timeSaid(125_000)]).toEqual(["999 ms", "1.0 s", "59.9 s", "2 min 5 s"]); });
});

describe("the same call again", () => {
  it("is one row, whatever is added to keep it from being remembered", () => {
    expect(sameKey(call("GET /cart?_=1766558423000", 0))).toBe(sameKey(call("GET /cart?_=1766558429999", 0)));
    expect(sameKey(call("GET /cart?page=1", 0))).not.toBe(sameKey(call("GET /cart?page=2", 0)));
    const [g] = groupCalls([call("GET /cart", 0), call("GET /cart", 10, { status: 503 }), call("GET /cart", 20)]);
    expect(g && groupSaid(g)).toBe("1 of 3 failed, 503");
  });
  it("one that comes at an even pace is the page's own doing, one a person repeats is not", () => {
    const poll = [0, 1000, 2010, 2990].map((t) => call("GET /inbox", t)), person = [0, 300, 4000, 4500].map((t) => call("GET /cart", t));
    expect([...byItself([...poll, ...person])]).toEqual([sameKey(call("GET /inbox", 0))]);
  });
});

describe("what it comes to", () => {
  const since = "since the page opened";
  it("the first line says the trouble plainly", () => {
    const d = digest([call("POST /orders", 0, { status: 500 }), call("GET /stock", 5, { status: 404 }), call("GET /report", 9, { ms: 3400 }), call("GET /cart", 9)]);
    expect(headline(d, since)).toBe("2 calls failed and 1 was slow since the page opened.");
    expect(headline(digest([call("GET /cart", 0)]), since)).toBe("No call failed since the page opened.");
    expect(headline(digest([]), since)).toBe("No calls since the page opened.");
  });
  it("an engine with timings only never says that nothing failed", () => {
    const d = digest([call("GET /cart", 0, { status: undefined })]);
    expect(d.told).toBe(false);
    expect(headline(d, since)).toBe("No call was slow since the page opened.");
    expect(watchedLine(d)).toBe("That sent 1 call.");
  });
  it("one press, in one line", () => {
    expect(watchedLine(digest([call("POST /orders", 0, { status: 500 }), call("GET /cart", 9)]))).toBe("That sent 2 calls. 1 failed.");
    expect(watchedLine(digest([call("GET /a", 0), call("GET /b", 9)]))).toBe("That sent 2 calls. All went well.");
    expect(watchedLine(digest([]))).toBe("That sent no calls.");
  });
  it("files are one line; a missing one is said, a missing tab picture and a tracker are not", () => {
    const d = digest([call("GET /a.png", 0, { kind: "image", bytes: 1_600_000 }), call("GET /b.js", 0, { kind: "script", status: 404, bytes: 500_000 }), call("GET /favicon.ico", 0, { kind: "other", status: 404 }), call("GET https://ads.test/x.js", 0, { kind: "script", status: 404 })], (h) => h === "ads.test");
    expect(filesLine(d.files)).toBe("4 files, 2.1 MB, 1 missing");
    expect(d.failed).toBe(0);
  });
  it("a call that goes out again and again is worth a line", () => {
    expect(digest(Array.from({ length: 14 }, (_, i) => call("GET /cart", i * 10))).repeated?.calls.length).toBe(14);
    expect(digest([call("GET /cart", 0), call("GET /cart", 1)]).repeated).toBeUndefined();
  });
  it("a call cut off because the page moved on is no failure", () => {
    const lost = call("GET /slow", 0, { broke: true, status: undefined, ms: 500 }), doc = call("GET /next", 400, { kind: "document" });
    expect(leftBehind(lost, [lost, doc])).toBe(true);
    expect(leftBehind(lost, [lost])).toBe(false);
    expect(leftBehind({ ...lost, status: 500, broke: false }, [lost, doc])).toBe(false);
  });
});

describe("the time axis", () => {
  it("keeps what waits for what in order, and leaves long quiet out", () => {
    const a = call("GET /a", 0, { ms: 100 }), b = call("GET /b", 100, { ms: 100 }), late = call("GET /c", 600_000, { ms: 200 });
    const x = axisOf([late, a, b]);
    expect(x.ms).toBe(400);
    expect(x.breaks).toHaveLength(1);
    expect(x.x(a.at)).toBe(0);
    expect(x.x(b.at)).toBeCloseTo(x.x(a.at + 100));
    expect(x.x(late.at)).toBeGreaterThan(x.x(b.at + 100));
    expect(x.x(late.at + 200)).toBeCloseTo(1);
  });
  it("holds with nothing, and with calls no time was given for", () => {
    expect(axisOf([]).x(5)).toBe(0);
    expect(axisOf([call("GET /a", 0, { ms: undefined })]).x(T)).toBe(0);
  });
});

describe("taking a call along", () => {
  it("as curl, with nothing in the address read by the command line", () => {
    expect(curlOf("POST", "https://a.test/o'x?a=$(rm)&b=1")).toBe(`curl -X POST 'https://a.test/o'\\''x?a=$(rm)&b=1'`);
    expect(curlOf("GET", "https://a.test/")).toBe("curl 'https://a.test/'");
  });
  it("the site is named only when it is another one", () => {
    const path = (c: Call) => new URL(c.url).pathname;
    expect(nameOf(call("POST /orders", 0), "shop.example", "/orders")).toBe("POST /orders");
    expect(nameOf(call("GET https://api.test/v1", 0), "shop.example", "/v1")).toBe("GET api.test/v1");
    expect(failedLines([call("POST /orders", 0, { status: 500 }), call("POST /orders", 1, { status: 500 }), call("GET /x", 2, { status: undefined, broke: true })], path, "shop.example")).toEqual(["POST /orders, 500 (2 times)", "GET /x, no answer"]);
  });
  it("a bug report names the page, the engine and each call that went wrong", () => {
    const d = digest([call("POST /orders", 0, { status: 500, ms: 210 }), call("GET /cart", 5), call("GET /report", 9, { ms: 3400 })]);
    const text = reportText(d, headline(d, since2), { page: "https://shop.example/", when: "today", engine: "Chromium", pageHost: "shop.example", told: true, pathOf: (c) => new URL(c.url).pathname, clock: () => "14:03:22" });
    expect(text).toBe("1 call failed and 1 was slow since the page opened.\n\nPage: https://shop.example/\nWhen: today\nBrowser engine: Chromium\n\nFailed and slow calls\n- POST /orders: Failed, 500 after 210 ms, at 14:03:22\n- GET /report: Slow, 3.4 s, at 14:03:22\n");
  });
});
const since2 = "since the page opened";
