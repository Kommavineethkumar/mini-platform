// Engine as a lens (Labs): the colour, the "why" sentence, the "what changes" sentence, the lenses offered and when a site can
// remember its engine. Pure model, no host.
import { describe, expect, it } from "vitest";
import { lensChange, lensKind, lensOptions, lensSite, lensWhy, ruleHostFor, turnable } from "./lens";
import type { EngineInfo } from "./model";

const builtIn: EngineInfo = { id: "system", family: "webkit", label: "Built-in", builtIn: true, installed: true, downloaded: true, available: true };
const chromium: EngineInfo = { id: "chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true };
const webkit: EngineInfo = { id: "webkit-pack", family: "webkit", label: "WebKit", builtIn: false, installed: true, downloaded: true, available: true };
const notDownloaded: EngineInfo = { ...chromium, downloaded: false, downloadBytes: 197 * 1024 * 1024 };

describe("lens colour", () => {
  it("is green for Built-in, blue for a WebKit pack, orange for Chromium, Built-in when unknown", () => {
    expect(lensKind(builtIn)).toBe("builtin");
    expect(lensKind(webkit)).toBe("webkit");
    expect(lensKind(chromium)).toBe("chromium");
    expect(lensKind(undefined)).toBe("builtin");
  });
});

describe("rule host", () => {
  it("names the host the matching rule was saved under, the address's own or a parent domain", () => {
    expect(ruleHostFor({ "huddle.example": "chromium" }, "https://www.huddle.example/room")).toBe("huddle.example");
    expect(ruleHostFor({ "huddle.example": "chromium" }, "https://call.huddle.example/")).toBe("huddle.example");
    expect(ruleHostFor({ "call.huddle.example": "system", "huddle.example": "chromium" }, "https://call.huddle.example/")).toBe("call.huddle.example");
    expect(ruleHostFor({}, "https://huddle.example/")).toBeUndefined();
    expect(ruleHostFor({ "huddle.example": "chromium" }, "mini://newtab")).toBeUndefined();
  });
});

describe("why this engine", () => {
  const base = { engines: [builtIn, chromium], current: "system", rules: {}, url: "https://huddle.example/" };
  it("says the person turned this tab", () => {
    expect(lensWhy({ ...base, here: "chromium", tabEngine: "chromium" })).toBe("You turned this tab to Chromium.");
  });
  it("says a site rule chose it, naming the site", () => {
    expect(lensWhy({ ...base, here: "chromium", rules: { "huddle.example": "chromium" } })).toBe("huddle.example is set to always open in Chromium.");
  });
  it("says when this tab stayed out of its site's rule", () => {
    expect(lensWhy({ ...base, here: "system", rules: { "huddle.example": "chromium" } })).toBe("huddle.example is set to open in Chromium, but this tab stayed in Built-in.");
  });
  it("says it is the engine new tabs use", () => {
    expect(lensWhy({ ...base, here: "system" })).toBe("Built-in is the engine new tabs use.");
    expect(lensWhy({ ...base, here: "chromium" })).toBe("This tab opened in Chromium.");
  });
  it("says plainly when the host listed no engines", () => {
    expect(lensWhy({ ...base, engines: [], here: undefined })).toMatch(/lists one engine/);
  });
});

describe("what changes", () => {
  it("says what the engine is, that the page reloads, and that other tabs stay", () => {
    const s = lensChange(builtIn, chromium);
    expect(s).toMatch(/^Chromium draws pages the way Chrome does/);
    expect(s).toContain("This tab reloads in Chromium");
    expect(s).toContain("Other tabs stay as they are.");
  });
  it("says the site turns with it when the site remembers its engine", () => {
    expect(lensChange(chromium, builtIn, { remembered: "huddle.example" })).toContain("huddle.example opens in Built-in from now on.");
  });
  it("says when the tab already uses that engine", () => {
    expect(lensChange(builtIn, builtIn)).toMatch(/^This tab already uses Built-in\./);
  });
});

describe("lenses offered", () => {
  it("puts Built-in first and only lets ready engines be turned to", () => {
    const opts = lensOptions([chromium, builtIn, { ...webkit, available: false, reason: "WebKit packs run on macOS only." }], "system");
    expect(opts.map((o) => [o.name, o.state])).toEqual([["Built-in", "here"], ["Chromium", "ready"], ["WebKit", "unavailable"]]);
    expect(opts[2].note).toBe("WebKit packs run on macOS only.");
  });
  it("shows a pack that is not downloaded honestly, with its size, and never as ready", () => {
    const [, c] = lensOptions([builtIn, notDownloaded], "system");
    expect(c.state).toBe("download");
    expect(c.note).toBe("Not downloaded yet (197 MB). Get it in How Mini browses.");
  });
  it("marks a pack that is downloading or cannot start", () => {
    expect(lensOptions([builtIn, { ...chromium, download: { phase: "downloading" } }], "system")[1].state).toBe("busy");
    expect(lensOptions([builtIn, { ...chromium, startError: { message: "x" } }], "system")[1].state).toBe("broken");
  });
  it("counts engines that can actually be turned to", () => {
    expect(turnable([builtIn])).toBe(1);
    expect(turnable([builtIn, notDownloaded])).toBe(1);
    expect(turnable([builtIn, chromium])).toBe(2);
    expect(turnable([builtIn, { ...chromium, startError: { message: "x" } }])).toBe(1);
  });
});

describe("remembering a site", () => {
  const two = [builtIn, chromium];
  it("can when there is a site, a normal tab, two engines and nobody else driving", () => {
    expect(lensSite({ url: "https://huddle.example/", private: false, driving: false, engines: two })).toEqual({ can: true });
  });
  it("says why not, in plain words", () => {
    expect(lensSite({ url: "mini://history", private: false, driving: false, engines: two }).note).toMatch(/web addresses/);
    expect(lensSite({ url: "https://huddle.example/", private: true, driving: false, engines: two }).note).toMatch(/Private tabs/);
    expect(lensSite({ url: "https://huddle.example/", private: false, driving: false, engines: [builtIn, notDownloaded] }).note).toMatch(/Only one engine can run/);
    expect(lensSite({ url: "https://huddle.example/", private: false, driving: true, engines: two }).note).toMatch(/Agent is using this tab/);
  });
});
