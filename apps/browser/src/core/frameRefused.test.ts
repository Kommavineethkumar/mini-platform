import { describe, expect, it } from "vitest";
import { frameRefused, refusedHost, refusesFraming } from "./frameRefused";

// SET-39: a frame a site refused to be shown in is told apart from a page that loaded, from what the frame lets us read.
describe("frameRefused", () => {
  it("sees a refusal where the browser leaves a readable blank or error page", () => {
    expect(frameRefused("https://bank.example/", "about:blank")).toBe(true);
    expect(frameRefused("https://bank.example/", "about:neterror?e=xfo")).toBe(true);
    expect(frameRefused("https://bank.example/", "chrome-error://chromewebdata/")).toBe(true);
  });
  it("says nothing for a page from another site that loaded, which can't be read", () => {
    expect(frameRefused("https://news.example/a", null)).toBe(false);
  });
  it("says nothing for a same-origin page that loaded, or for what was never a web address", () => {
    expect(frameRefused("http://localhost:4000/doc", "http://localhost:4000/doc")).toBe(false);
    expect(frameRefused("about:blank", "about:blank")).toBe(false);
    expect(frameRefused("mini://newtab", "about:blank")).toBe(false);
  });
  it("names the site's host", () => {
    expect(refusedHost("https://accounts.example.com/login?x=1")).toBe("accounts.example.com");
    expect(refusedHost("not a url")).toBe("not a url");
  });
});

// What the two headers mean for a page in the Browser's own pane, whose origin is opaque: never the site's own, never one it lists.
describe("refusesFraming", () => {
  const xfo = (v: string) => ({ "x-frame-options": v }), csp = (v: string) => ({ "content-security-policy": v });
  it.each([
    ["nothing said", {}, false],
    ["DENY", xfo("DENY"), true],
    ["SAMEORIGIN", xfo(" SameOrigin "), true],
    ["the same header twice", xfo("SAMEORIGIN, SAMEORIGIN"), true],
    ["two that disagree", xfo("ALLOWALL, https://a.example"), true],
    ["a value browsers do not know", xfo("ALLOW-FROM https://partner.example"), false],
    ["ALLOWALL alone", xfo("ALLOWALL"), false],
    ["frame-ancestors 'none'", csp("default-src 'self'; frame-ancestors 'none'"), true],
    ["frame-ancestors with nothing after it", csp("frame-ancestors"), true],
    ["frame-ancestors 'self'", csp("Frame-Ancestors 'self'"), true],
    ["frame-ancestors with a list of sites", csp("frame-ancestors https://partner.example http://127.0.0.1:7410"), true],
    ["frame-ancestors for everyone", csp("frame-ancestors *"), false],
    ["everyone in one policy, nobody in the next", csp("frame-ancestors *, frame-ancestors 'none'"), true],
    ["the first one in a policy counts", csp("frame-ancestors *; frame-ancestors 'none'"), false],
    ["a policy about something else", csp("default-src 'self'; script-src https://frame-ancestors.example"), false],
    ["frame-ancestors wins over X-Frame-Options", { ...csp("frame-ancestors *"), ...xfo("DENY") }, false],
    ["a policy without it leaves X-Frame-Options", { ...csp("default-src 'self'"), ...xfo("DENY") }, true],
    ["a policy that is only reported", { "content-security-policy-report-only": "frame-ancestors 'none'" }, false],
  ])("%s", (_what, headers, refuses) => { expect(refusesFraming(200, headers as Record<string, string>)).toBe(refuses); });

  it("takes a page that was not found as a page, and any other answer as saying nothing", () => {
    expect(refusesFraming(404, xfo("DENY"))).toBe(true);
    for (const status of [301, 401, 403, 405, 429, 500, 503]) expect(refusesFraming(status, xfo("SAMEORIGIN"))).toBeNull();
  });
});
