import { describe, expect, it } from "vitest";
import { applyDownload, fileName, inProgress, statusLine, storable } from "./downloads";
import { canPlace, claim, heartbeat, lostTabs, ownerOf, OWNER_TTL, release } from "./ownership";
import { addPrompt, dropForTab, dropPrompt, forget, originLabel, parsePrompt, permissionPhrase, remember, remembered } from "./prompts";
import { loadPercent } from "./progress";
import { fallbackIcon, siteLetter, validIcon, MAX_ICON } from "./icon";
import { fieldText, pageTitle, securityOf } from "./url";

describe("downloads", () => {
  let n = 0; const id = () => `d${++n}`;
  it("started, then completed: one row that ends", () => {
    let l = applyDownload([], { state: "started", url: "https://x.example/a.zip", filename: "a.zip", path: "/dl/a.zip" }, { now: 1000, id });
    expect(l).toEqual([expect.objectContaining({ name: "a.zip", state: "started", path: "/dl/a.zip" })]);
    expect(inProgress(l)).toBe(1);
    l = applyDownload(l, { state: "completed", url: "https://x.example/a.zip", path: "/dl/a.zip" }, { now: 4000, id });
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ state: "completed", endedAt: 4000, name: "a.zip" });
    expect(statusLine(l[0], 9000)).toBe("Done");
  });
  it("a failure marks the row; a completion with no start still shows", () => {
    let l = applyDownload([], { state: "started", url: "u", name: "b.pdf" }, { now: 1, id });
    l = applyDownload(l, { state: "failed", url: "u" }, { now: 2, id });
    expect(l[0]).toMatchObject({ state: "failed", name: "b.pdf" });
    expect(statusLine(l[0], 3)).toMatch(/Failed/);
    l = applyDownload(l, { state: "completed", url: "other", path: "/x/y.txt" }, { now: 3, id });
    expect(l[0]).toMatchObject({ name: "y.txt", state: "completed" });
  });
  it("names come from the event, the path or the address", () => {
    expect(fileName({ filename: "f.zip" })).toBe("f.zip");
    expect(fileName({ path: "/a/b/c.txt" })).toBe("c.txt");
    expect(fileName({ url: "https://x.example/files/report%20q3.pdf?x=1" })).toBe("report q3.pdf");
    expect(fileName({ url: "https://x.example/" })).toBe("x.example");
    expect(fileName({})).toBe("Download");
  });
  it("keeps 30 rows, and never stores private ones or in-progress ones as running", () => {
    let l: ReturnType<typeof applyDownload> = [];
    for (let i = 0; i < 40; i++) l = applyDownload(l, { state: "completed", url: `u${i}`, filename: `f${i}` }, { now: i, id });
    expect(l).toHaveLength(30);
    const mixed = applyDownload(applyDownload([], { state: "started", url: "a", filename: "a" }, { now: 1, id, private: true }), { state: "started", url: "b", filename: "b" }, { now: 2, id });
    expect(storable(mixed).map((d) => [d.name, d.state])).toEqual([["b", "failed"]]);
  });
});

describe("page ownership between Browser views", () => {
  it("only one live view can hold a tab", () => {
    let o = claim({}, "t1", "A", 1000);
    expect(canPlace(o, "t1", "A", 2000)).toBe(true);
    expect(canPlace(o, "t1", "B", 2000)).toBe(false);
    expect(ownerOf(o, "t1", 2000)).toBe("A");
    expect(canPlace(o, "t1", "B", 1000 + OWNER_TTL + 1)).toBe(true);
    expect(ownerOf(o, "t1", 1000 + OWNER_TTL + 1)).toBeNull();
    o = release(o, "t1", "B"); expect(ownerOf(o, "t1", 2000)).toBe("A");
    o = release(o, "t1", "A"); expect(ownerOf(o, "t1", 2000)).toBeNull();
  });
  it("heartbeat refreshes mine, keeps live others, forgets stale and vanished tabs", () => {
    const o = { a: { instance: "A", at: 1000 }, b: { instance: "B", at: 9000 }, c: { instance: "B", at: 100 }, d: { instance: "B", at: 9500 } };
    const next = heartbeat(o, ["a"], "A", 10_000, new Set(["a", "b", "c"]));
    expect(next.a).toEqual({ instance: "A", at: 10_000 });
    expect(next.b.instance).toBe("B");
    expect(next.c).toBeUndefined(); // stale
    expect(next.d).toBeUndefined(); // tab closed
  });
  it("does not renew a closed tab still in the local page teardown list", () => {
    const now = 10_000;
    const o = { gone: { instance: "A", at: now - 10, wvId: "old-page" }, open: { instance: "A", at: now - 10 } };
    const next = heartbeat(o, ["gone", "open", "pending-gone"], "A", now, new Set(["open"]));
    expect(next.open).toEqual({ instance: "A", at: now });
    expect(next.gone).toBeUndefined();
    expect(next["pending-gone"]).toBeUndefined();
  });
  it("tells which of my tabs another view took", () => {
    const o = { a: { instance: "B", at: 9000 }, b: { instance: "A", at: 9000 } };
    expect(lostTabs(o, ["a", "b"], "A", 10_000)).toEqual(["a"]);
  });
  it("does not steal a claim another view made since", () => {
    const o = { a: { instance: "B", at: 9000 } };
    expect(heartbeat(o, ["a"], "A", 10_000).a.instance).toBe("B");
  });
});

describe("page prompts", () => {
  const ctx = { wvId: "w1", tabId: "t1", now: 5 };
  it("parses permission and auth events, and rejects malformed ones", () => {
    expect(parsePrompt({ event: "permission", requestId: "r1", permission: "geolocation", origin: "https://m.example" }, ctx)).toEqual({ kind: "permission", requestId: "r1", wvId: "w1", tabId: "t1", origin: "https://m.example", permission: "geolocation", at: 5 });
    expect(parsePrompt({ event: "authRequest", requestId: "r2", host: "intranet.example", realm: "Staging" }, ctx)).toMatchObject({ kind: "auth", host: "intranet.example", realm: "Staging" });
    for (const bad of [{ event: "permission", permission: "camera", origin: "x" }, { event: "permission", requestId: "r", origin: "x" }, { event: "authRequest", requestId: "r" }, { event: "loaded", requestId: "r" }]) expect(parsePrompt(bad, ctx)).toBeNull();
    expect(parsePrompt({ event: "permission", requestId: "x".repeat(500), permission: "p".repeat(500), origin: "o".repeat(900) }, ctx)).toMatchObject({ requestId: "x".repeat(120), permission: "p".repeat(60) });
  });
  it("queues without duplicates, caps the queue, and drops by request or tab", () => {
    const p = (id: string, tabId = "t1") => parsePrompt({ event: "permission", requestId: id, permission: "camera", origin: "https://a.example" }, { ...ctx, tabId })!;
    let q = addPrompt(addPrompt([], p("1")), p("1"));
    expect(q).toHaveLength(1);
    for (let i = 2; i < 15; i++) q = addPrompt(q, p(String(i)));
    expect(q).toHaveLength(8);
    expect(dropPrompt(q, q[0].requestId)).toHaveLength(7);
    expect(dropForTab([p("a", "t1"), p("b", "t2")], "t1").map((x) => x.requestId)).toEqual(["b"]);
  });
  it("words each permission for a person and names the site", () => {
    expect(permissionPhrase("geolocation")).toBe("know your location");
    expect(permissionPhrase("camera")).toBe("use your camera");
    expect(permissionPhrase("window-management")).toBe('use "window management"');
    expect(originLabel("https://www.maps.example.com")).toBe("maps.example.com");
  });
  it("remembers answers per site and permission", () => {
    let p = remember({}, "https://a.example", "camera", "allow");
    p = remember(p, "https://a.example", "microphone", "deny");
    expect(remembered(p, "https://a.example", "camera")).toBe("allow");
    expect(remembered(p, "https://a.example", "microphone")).toBe("deny");
    expect(remembered(p, "https://b.example", "camera")).toBeNull();
    expect(forget(p, "https://a.example")).toEqual({});
  });
});

describe("progress, icons, addresses", () => {
  it("keeps the loading indicator indeterminate until the engine reports progress", () => {
    for (const value of [undefined, 0, -1, NaN, Infinity]) expect(loadPercent(value)).toBeUndefined();
    expect(loadPercent(0.002)).toBe(1);
    expect(loadPercent(0.62)).toBe(62);
    expect(loadPercent(1)).toBe(100);
    expect(loadPercent(2)).toBe(100);
  });
  it("a site's letter comes from its name, not a subdomain in front of it", () => {
    expect(siteLetter("en.wikipedia.org")).toBe("W");
    expect(siteLetter("developer.mozilla.org")).toBe("M");
    expect(siteLetter("news.ycombinator.com")).toBe("Y");
    expect(siteLetter("www.bbc.co.uk")).toBe("B");
    expect(siteLetter("github.com")).toBe("G");
    expect(siteLetter("localhost:8080")).toBe("L");
    expect(siteLetter("127.0.0.1")).toBe("1");
    expect(siteLetter("")).toBe("?");
  });
  it("fallback icons are small SVG data URLs; only small image data URLs count as real icons", () => {
    const u = fallbackIcon("https://github.com/x");
    expect(u).toMatch(/^data:image\/svg\+xml,/);
    expect(decodeURIComponent(u)).toContain(">G<");
    expect(u.length).toBeLessThan(MAX_ICON);
    expect(decodeURIComponent(fallbackIcon("x", { private: true }))).toContain(">P<");
    // The Browser's own pages each have a picture, not a letter a site could have too, and small enough for the shell.
    const own = ["newtab", "history", "bookmarks", "readlater", "collections", "answers", "watched", "extensions", "compare/a,b"].map((p) => fallbackIcon(`mini://${p}`));
    expect(new Set(own).size).toBe(own.length);
    for (const i of own) { expect(decodeURIComponent(i)).not.toContain("<text"); expect(validIcon(i)).toBe(true); }
    expect(validIcon("data:image/png;base64,AAAA")).toBe(true);
    expect(validIcon(`data:image/png;base64,${"A".repeat(MAX_ICON)}`)).toBe(false);
    expect(validIcon("https://x.example/f.ico")).toBe(false);
    expect(validIcon("data:text/html,<script>")).toBe(false);
  });
  it("the address field shows the domain; the lock reflects the scheme", () => {
    expect(fieldText("https://www.github.com/mini/pull/18?x=1")).toBe("github.com");
    expect(fieldText("http://localhost:3000/a")).toBe("localhost:3000");
    expect(fieldText("mini://newtab")).toBe("");
    expect(fieldText("mini://history")).toBe("History");
    expect(securityOf("https://a.example")).toBe("secure");
    expect(securityOf("http://a.example")).toBe("insecure");
    expect(securityOf("http://localhost:8080")).toBe("local");
    expect(securityOf("http://192.168.1.4/")).toBe("local");
    expect(securityOf("mini://history")).toBe("internal");
    expect(securityOf("")).toBe("none");
    expect(pageTitle({ title: "", url: "https://a.example/x" })).toBe("a.example/x");
  });
});
