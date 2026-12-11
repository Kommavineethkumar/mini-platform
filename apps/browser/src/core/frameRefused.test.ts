import { describe, expect, it } from "vitest";
import { frameRefused, refusedHost } from "./frameRefused";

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
