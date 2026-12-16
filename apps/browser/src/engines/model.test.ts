import { describe, expect, it } from "vitest";
import {
  engineFailureText, isUnsupported,
  alwaysFor, badgeFor, chooseTarget, currentOf, engineActions, kindOf, needsAsk, parseEngines, readRules, returnsEvalValues, ruleFor, ruleHostOf, shortName, siteOf, staleAlways, usable, withRule,
  type EngineInfo,
} from "./model";

const sys: EngineInfo = { id: "system", family: "webkit", label: "System", builtIn: true, installed: true, downloaded: true, available: true };
const chr: EngineInfo = { id: "dev.mini.engine.chromium", family: "chromium", label: "Chromium", builtIn: false, installed: true, downloaded: true, available: true, version: "157.0.8103.38" };
const wk: EngineInfo = { id: "dev.mini.engine.webkit", family: "webkit", label: "WebKit", builtIn: false, installed: true, downloaded: false, available: true };

describe("adapter selection", () => {
  it("uses the host's kind when it says", () => {
    expect(kindOf({ ...chr, kind: "native" })).toBe("native");
    expect(kindOf({ ...sys, kind: "offscreen" })).toBe("offscreen");
  });
  it("otherwise: built-in is a native view, a downloaded pack streams frames, whatever its family", () => {
    expect(kindOf(sys)).toBe("native");
    expect(kindOf({ ...sys, family: "chromium" })).toBe("native"); // WebView2 on Windows
    expect(kindOf(chr)).toBe("offscreen");
    expect(kindOf(wk)).toBe("offscreen");
    expect(kindOf(undefined)).toBe("native");
  });
  it("only engines that run here and are on disk can open a page", () => {
    expect(usable(sys)).toBe(true);
    expect(usable(chr)).toBe(true);
    expect(usable(wk)).toBe(false);
    expect(usable({ ...chr, available: false })).toBe(false);
  });
});

describe("which engine a tab opens in", () => {
  const engines = [sys, chr];
  it("follows the engine Mini browses with", () => {
    expect(chooseTarget({ engines, current: "system" })).toMatchObject({ id: "system", kind: "native", why: "default" });
    expect(chooseTarget({ engines, current: chr.id })).toMatchObject({ id: chr.id, kind: "offscreen", why: "default" });
  });
  it("lets a site rule send a tab elsewhere, and the person's own choice for the tab win over the rule", () => {
    expect(chooseTarget({ engines, current: "system", siteEngine: chr.id })).toMatchObject({ id: chr.id, why: "site" });
    expect(chooseTarget({ engines, current: "system", siteEngine: chr.id, tabEngine: "system" })).toMatchObject({ id: "system", why: "tab" });
    expect(chooseTarget({ engines, current: chr.id, tabEngine: "system", siteEngine: chr.id })).toMatchObject({ id: "system", why: "tab", kind: "native" });
  });
  it("a rule for the engine already in use is no rule", () => {
    expect(chooseTarget({ engines, current: chr.id, siteEngine: chr.id })).toMatchObject({ why: "default" });
  });
  it("ignores a choice for an engine that is gone or not downloaded", () => {
    expect(chooseTarget({ engines: [sys, wk], current: "system", tabEngine: wk.id })).toMatchObject({ id: "system", why: "default" });
    expect(chooseTarget({ engines, current: "system", siteEngine: "removed" })).toMatchObject({ id: "system" });
  });
  it("leaves the choice to the host when it never listed engines", () => {
    expect(chooseTarget({ engines: [], current: undefined })).toEqual({ id: undefined, kind: "native", why: "default" });
  });
});

describe("engine list", () => {
  it("parses rows and drops junk", () => {
    const rows = parseEngines([{ id: "system", family: "webkit", label: "Built-in", builtIn: true, available: true, installed: true, downloaded: true }, { nope: 1 }, null, { id: "x", family: "chromium", available: false, reason: "No." }]);
    expect(rows.map((r) => r.id)).toEqual(["system", "x"]);
    expect(rows[1]).toMatchObject({ family: "chromium", available: false, reason: "No.", builtIn: false });
    expect(parseEngines("nope")).toEqual([]);
  });
  it("finds the current engine", () => {
    expect(currentOf([sys, { ...chr, current: true }])).toBe(chr.id);
    expect(currentOf([sys, chr], chr.id)).toBe(chr.id);
    expect(currentOf([sys, chr], "gone")).toBe("system");
    expect(currentOf([])).toBeUndefined();
  });
  it("names engines and badges the ones that are not built in", () => {
    expect([shortName(sys), shortName(chr), shortName(wk), shortName(undefined)]).toEqual(["Built-in", "Chromium", "WebKit", "Built-in"]);
    expect(badgeFor(sys)).toBeNull();
    expect(badgeFor(undefined)).toBeNull();
    expect(badgeFor(chr)).toEqual({ label: "Chromium", title: "This tab is in Chromium 157" });
  });
  it("badges a tab only when its engine differs from the person's default engine", () => {
    expect(badgeFor(chr, chr.id)).toBeNull();
    expect(badgeFor(chr, sys.id)).toEqual({ label: "Chromium", title: "This tab is in Chromium 157" });
    expect(badgeFor(wk, chr.id)?.label).toBe("WebKit");
    expect(badgeFor(sys, chr.id)).toBeNull();
  });
});

describe("site rules", () => {
  it("reads the host without www and only for web addresses", () => {
    expect(siteOf("https://www.Example.com/a?b")).toBe("example.com");
    expect(siteOf("mini://newtab")).toBe("");
    expect(siteOf("nonsense")).toBe("");
  });
  it("matches the host, then its parent domains, never a bare top-level domain", () => {
    const rules = { "google.com": chr.id, "meet.google.com": "system" };
    expect(ruleFor(rules, "https://meet.google.com/abc")).toBe("system");
    expect(ruleFor(rules, "https://docs.google.com/")).toBe(chr.id);
    expect(ruleFor(rules, "https://google.com/")).toBe(chr.id);
    expect(ruleFor({ com: chr.id }, "https://example.com/")).toBeUndefined();
    expect(ruleFor(rules, "https://example.org/")).toBeUndefined();
  });
  it("adds, replaces and removes without touching the input", () => {
    const a = {};
    const b = withRule(a, "www.Meet.google.com", chr.id);
    expect(b).toEqual({ "meet.google.com": chr.id });
    expect(a).toEqual({});
    expect(withRule(b, "meet.google.com", "system")).toEqual({ "meet.google.com": "system" });
    expect(withRule(b, "meet.google.com", null)).toEqual({});
    expect(withRule(b, "", chr.id)).toBe(b);
    expect(readRules({ a: "x", b: 3, "": "y" })).toEqual({ a: "x" });
    expect(readRules(null)).toEqual({});
  });
});

describe("tab menu", () => {
  const tab = { id: "t1", url: "https://meet.google.com/x", private: false, agent: false };
  const ctx = (over: Partial<Parameters<typeof engineActions>[1]> = {}) => ({ engines: [sys, chr, wk], current: "system", rules: {}, effective: () => "system" as string | undefined, ...over });
  it("offers Reopen in … for every other engine that is ready, and Always open … in …", () => {
    expect(engineActions(tab, ctx()).map((a) => [a.id, a.label])).toEqual([
      ["reopen:dev.mini.engine.chromium", "Reopen in Chromium"],
      ["site:system", "Always open meet.google.com in Built-in"],
      ["site:dev.mini.engine.chromium", "Always open meet.google.com in Chromium"],
    ]);
  });
  it("in Chromium it offers going back to Built-in", () => {
    const a = engineActions(tab, ctx({ effective: () => chr.id }));
    expect(a[0]).toEqual({ id: "reopen:system", label: "Reopen in Built-in" });
  });
  it("offers to drop an existing rule", () => {
    const a = engineActions(tab, ctx({ rules: { "meet.google.com": chr.id } }));
    expect(a.map((x) => x.id)).toContain("site:none");
    expect(a.find((x) => x.id === "site:none")!.label).toBe("Stop opening meet.google.com in Chromium");
    expect(a.map((x) => x.id)).not.toContain(`site:${chr.id}`);
  });
  it("offers no site rule for private tabs or internal pages", () => {
    expect(engineActions({ ...tab, private: true }, ctx()).map((a) => a.id)).toEqual(["reopen:dev.mini.engine.chromium"]);
    expect(engineActions({ ...tab, url: "mini://newtab" }, ctx()).map((a) => a.id)).toEqual(["reopen:dev.mini.engine.chromium"]);
  });
  it("asks only when a site rule moves the tab and the person wants to be asked", () => {
    const site = chooseTarget({ engines: [sys, chr], current: "system", siteEngine: chr.id });
    expect(needsAsk(site, "meet.google.com", true, new Set())).toEqual({ engine: chr.id, host: "meet.google.com" });
    expect(needsAsk(site, "meet.google.com", false, new Set())).toBeNull();
    expect(needsAsk(site, "meet.google.com", true, new Set(["meet.google.com"]))).toBeNull();
    expect(needsAsk(chooseTarget({ engines: [sys, chr], current: "system", tabEngine: chr.id }), "meet.google.com", true, new Set())).toBeNull();
    expect(needsAsk(chooseTarget({ engines: [sys, chr], current: "system" }), "x.com", true, new Set())).toBeNull();
  });
});

describe("Always open this site in … on the question (ENG-06)", () => {
  const rules = { "meet.example": chr.id, "other.example": chr.id };
  it("finds the host whose rule applies, exact or the closest parent", () => {
    expect(ruleHostOf(rules, "https://meet.example/room")).toBe("meet.example");
    expect(ruleHostOf(rules, "https://app.meet.example/x")).toBe("meet.example");
    expect(ruleHostOf(rules, "https://www.meet.example/")).toBe("meet.example");
    expect(ruleHostOf(rules, "https://plain.example/")).toBeUndefined();
    expect(ruleHostOf(rules, "mini://newtab")).toBeUndefined();
  });
  it("skips the question only while the same rule still names the engine the person agreed to", () => {
    const always = { "meet.example": chr.id };
    expect(alwaysFor(rules, always, "https://meet.example/room", chr.id)).toBe(true);
    expect(alwaysFor(rules, always, "https://app.meet.example/room", chr.id)).toBe(true);
    expect(alwaysFor(rules, always, "https://other.example/", chr.id)).toBe(false);
    expect(alwaysFor(rules, always, "https://meet.example/", "system")).toBe(false);
    expect(alwaysFor(rules, always, "https://meet.example/", undefined)).toBe(false);
    // The rule was removed, or now names another engine: the answer no longer counts.
    expect(alwaysFor({ "other.example": chr.id }, always, "https://meet.example/", chr.id)).toBe(false);
    expect(alwaysFor({ "meet.example": "webkit-pack" }, always, "https://meet.example/", "webkit-pack")).toBe(false);
  });
  it("lists answers whose rule is gone or changed", () => {
    expect(staleAlways(rules, { "meet.example": chr.id })).toEqual([]);
    expect(staleAlways({ "meet.example": "webkit-pack" }, { "meet.example": chr.id, "gone.example": chr.id })).toEqual(["meet.example", "gone.example"]);
  });
});

describe("host list object", () => {
  it("reads {engines, current, platform} with selected or the top-level current", () => {
    const rows = parseEngines({ engines: [{ id: "system", family: "webkit", builtIn: true, selected: false }, { id: "dev.mini.engine.chromium", family: "chromium" }], current: "dev.mini.engine.chromium", platform: "linux-x64" });
    expect(rows.map((r) => [r.id, r.current])).toEqual([["system", undefined], ["dev.mini.engine.chromium", true]]);
    expect(parseEngines({ engines: [{ id: "system", selected: true }] })[0]!.current).toBe(true);
  });
});

describe("features.automation", () => {
  it("is read from the engine list; an engine that says nothing stays unknown", () => {
    const [a, b, c] = parseEngines([
      { id: "system", features: { automation: { snapshot: true, inspect: false, network: "timing" } } },
      { id: "dev.mini.engine.chromium", features: { devtools: true } },
      { id: "dev.mini.engine.webkit" },
    ]);
    expect(a!.features!.automation).toEqual({ snapshot: true, inspect: false, network: "timing" });
    expect(b!.features!.automation).toBeUndefined();
    expect(c!.features).toBeUndefined();
  });
});

describe("features.page", () => {
  const pageOf = (e: EngineInfo | undefined) => e?.features?.page;
  const autoOf = (e: EngineInfo | undefined) => e?.features?.automation;
  const cefPage = { evalReturnsValues: true, find: false, contextMenu: false, download: false, fullscreen: false, print: false, savePdf: false, popupWidgets: false, capture: false };

  it("reads every flag the host sends, as the host sent it", () => {
    const [cef] = parseEngines([{ id: "cef", family: "chromium", features: { page: cefPage, automation: { snapshot: false } } }]);
    expect(pageOf(cef)).toEqual(cefPage);
    expect(autoOf(cef)).toEqual({ snapshot: false });
  });

  it("reads the flag a script's answer depends on, and a missing one means it comes back", () => {
    const [no, yes, bare, old] = parseEngines([
      { id: "a", features: { page: { evalReturnsValues: false } } },
      { id: "b", features: { page: { evalReturnsValues: true } } },
      { id: "c", features: { page: { find: false } } },
      { id: "d", features: { drm: [] } },
    ]);
    expect(pageOf(no)).toEqual({ evalReturnsValues: false });
    expect(returnsEvalValues(no)).toBe(false);
    expect(returnsEvalValues(yes)).toBe(true);
    expect(returnsEvalValues(bare)).toBe(true);
    expect(returnsEvalValues(old)).toBe(true);
    expect(returnsEvalValues(undefined)).toBe(true);
  });

  it("still reads an engine row from before the block existed", () => {
    const [old, none] = parseEngines([
      { id: "system", family: "webkit", builtIn: true, features: { automation: { snapshot: true } } },
      { id: "dev.mini.engine.chromium", family: "chromium" },
    ]);
    expect(pageOf(old)).toBeUndefined();
    expect(autoOf(old)).toEqual({ snapshot: true });
    expect(none?.features).toBeUndefined();
  });

  it("leaves out whatever is not a true or false flag", () => {
    const [odd, empty, wrong] = parseEngines([
      { id: "a", features: { page: { find: "no", print: false, capture: 0, unknown: false } } },
      { id: "b", features: { page: {} } },
      { id: "c", features: { page: "none" } },
    ]);
    expect(pageOf(odd)).toEqual({ print: false });
    expect(pageOf(empty)).toBeUndefined();
    expect(pageOf(wrong)).toBeUndefined();
  });
});

describe("isUnsupported", () => {
  it("reads the host's wire code and the older short code as the same answer", () => {
    expect(isUnsupported({ code: "unsupported_role", message: "This page's engine does not support overlay yet." })).toBe(true);
    expect(isUnsupported({ code: "unsupported" })).toBe(true);
  });
  it("does not read any other failure, or a non-error, as unsupported", () => {
    for (const e of [{ code: "not_found" }, { code: "timeout" }, { code: undefined }, new Error("unsupported"), "unsupported_role", null, undefined, 7]) expect(isUnsupported(e)).toBe(false);
  });
});

describe("engineFailureText", () => {
  const chromium = { builtIn: false, family: "chromium" as const, label: "Chromium" };
  it("keeps the host's sentence when it already names the way out", () => {
    const m = "macOS stopped the engine as it started. Download the engine again; if it keeps happening, use Built-in.";
    expect(engineFailureText({ code: "upstream_error", message: m }, chromium)).toBe(m);
  });
  it("adds the way out when the host's sentence does not", () => {
    expect(engineFailureText({ code: "conflict", message: "Chromium is not downloaded yet." }, chromium)).toBe("Chromium is not downloaded yet. You can try again, or open this tab in Built-in.");
    expect(engineFailureText({ code: "upstream_error", message: "The engine stopped" }, chromium)).toBe("The engine stopped. You can try again, or open this tab in Built-in.");
  });
  it("says something plain when Mini itself did not answer, or said nothing", () => {
    expect(engineFailureText({ code: "timeout", message: "x" }, chromium)).toBe("Mini did not answer in time while opening Chromium. Try again, or open this tab in Built-in.");
    expect(engineFailureText(new Error(""), chromium)).toBe("Chromium could not open this page. Try again, or open this tab in Built-in.");
  });
});

it("retains download state, footprint, channel, selection and start errors", () => {
  const row = { ...chr, selected: true, channel: "stable", diskBytes: 400, downloadBytes: 197, download: { phase: "downloading", received: 80, total: 197, error: "offline" }, startError: { message: "blocked", cause: "os", at: 10 } };
  expect(parseEngines({ engines: [row] })[0]).toMatchObject(row);
});
