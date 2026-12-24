import { describe, expect, it } from "vitest";
import {
  addPrompt, AUTH_TTL_MS, DIALOG_TTL_MS, dropExpired, dropForTab, dropPrompt, FILE_TTL_MS, forget, forgetOne, MAX_PROMPTS, originLabel, parsePrompt,
  PERMISSION_TTL_MS, permissionPhrase, remember, remembered, ttlOf, type Prompt,
} from "./prompts";

const ctx = { wvId: "wv1", tabId: "t1", now: 1000 };

describe("page questions from the engine", () => {
  it("permission", () => {
    expect(parsePrompt({ event: "permission", requestId: "r1", permission: "geolocation", origin: "https://a.example" }, ctx)).toEqual({ kind: "permission", requestId: "r1", wvId: "wv1", tabId: "t1", origin: "https://a.example", permission: "geolocation", at: 1000 });
    expect(parsePrompt({ event: "permission", requestId: "r1", permission: "camera" }, ctx)).toBeNull();
  });
  it("sign-in carries the scheme, the realm and whether a proxy asks", () => {
    expect(parsePrompt({ event: "authRequest", requestId: "u1", host: "a.example", realm: "Staging", scheme: "digest", isProxy: true }, ctx)).toMatchObject({ kind: "auth", host: "a.example", realm: "Staging", scheme: "digest", isProxy: true });
    expect(parsePrompt({ event: "authRequest", requestId: "u1", host: "a.example", scheme: "weird" }, ctx)).toMatchObject({ scheme: "basic", isProxy: false, realm: "" });
  });
  it("dialog needs a known kind", () => {
    expect(parsePrompt({ event: "dialog", requestId: "d1", kind: "prompt", message: "Name?", defaultText: "Sam" }, ctx)).toMatchObject({ kind: "dialog", dialog: "prompt", message: "Name?", defaultText: "Sam" });
    expect(parsePrompt({ event: "dialog", requestId: "d1", kind: "bogus" }, ctx)).toBeNull();
  });
  it("file chooser keeps a bounded accept list", () => {
    expect(parsePrompt({ event: "fileChooser", requestId: "f1", multiple: true, accept: [".pdf", 3, "image/*"] }, ctx)).toMatchObject({ kind: "file", multiple: true, accept: [".pdf", "image/*"] });
    expect((parsePrompt({ event: "fileChooser", requestId: "f1", accept: Array.from({ length: 99 }, () => ".x") }, ctx) as any).accept).toHaveLength(20);
  });
  it("no request id, no question; unknown events are not questions", () => {
    expect(parsePrompt({ event: "dialog", kind: "alert" }, ctx)).toBeNull();
    expect(parsePrompt({ event: "loaded", requestId: "x" }, ctx)).toBeNull();
  });
});

describe("the queue", () => {
  const p = (id: string, kind: unknown, at: number, tabId = "t1") => ({ kind, requestId: id, tabId, at }) as Prompt;
  it("each kind has its own deadline, and expired ones are dropped", () => {
    expect([ttlOf({ kind: "permission" }), ttlOf({ kind: "dialog" }), ttlOf({ kind: "auth" }), ttlOf({ kind: "file" })]).toEqual([PERMISSION_TTL_MS, DIALOG_TTL_MS, AUTH_TTL_MS, FILE_TTL_MS]);
    const q = [p("a", "permission", 0), p("b", "auth", 0), p("c", "dialog", 100_000)];
    expect(dropExpired(q, PERMISSION_TTL_MS + 1).map((x) => x.requestId)).toEqual(["b", "c"]);
    expect(dropExpired(q, 10)).toBe(q); // nothing to drop: the same array, so signals do not fire
  });
  it("add ignores a repeated id and keeps the newest MAX_PROMPTS", () => {
    let q: Prompt[] = [];
    for (let i = 0; i < MAX_PROMPTS + 3; i++) q = addPrompt(q, p(`r${i}`, "dialog", i));
    expect(q).toHaveLength(MAX_PROMPTS);
    expect(addPrompt(q, p("r10", "dialog", 0))).toBe(q);
    expect(dropPrompt(q, "r10")).toHaveLength(MAX_PROMPTS - 1);
    expect(dropForTab([p("a", "file", 0, "x"), p("b", "file", 0, "y")], "x").map((x) => x.requestId)).toEqual(["b"]);
  });
});

describe("words and remembered answers", () => {
  it("phrases", () => {
    expect(permissionPhrase("geolocation")).toBe("know your location");
    expect(permissionPhrase("clipboard-write")).toBe("put text on your clipboard");
    expect(permissionPhrase("window-management")).toBe('use "window management"');
    expect(originLabel("https://www.a.example:8080/x")).toBe("a.example:8080");
    expect(originLabel("weird")).toBe("weird");
  });
  it("remember, look up, take back one answer, then the whole site", () => {
    let s = remember({}, "https://a.example", "camera", "allow");
    s = remember(s, "https://a.example", "geolocation", "deny");
    expect(remembered(s, "https://a.example", "camera")).toBe("allow");
    expect(remembered(s, "https://a.example", "midi")).toBeNull();
    s = forgetOne(s, "https://a.example", "camera");
    expect(s).toEqual({ "https://a.example": { geolocation: "deny" } });
    expect(forgetOne(s, "https://a.example", "camera")).toBe(s);
    expect(forgetOne(s, "https://a.example", "geolocation")).toEqual({});
    expect(forget(remember({}, "https://b.example", "midi", "allow"), "https://b.example")).toEqual({});
  });
});
