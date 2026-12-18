import { beforeEach, describe, expect, it } from "vitest";
import { allowWarned, assertLinkSafe, forgetLinkTab, stopTab, warnedTabs } from "./linkWarn";
import { settings } from "./state";

const tab = (url: string, id = "t1") => ({ id, url, agent: false });

describe("link warning", () => {
  beforeEach(() => { warnedTabs.value = {}; forgetLinkTab("t1"); settings.value = { ...settings.value, linkSafety: true }; });

  it("holds a look-alike address and keeps where the tab came from", () => {
    const w = stopTab(tab("https://paypal-login.example.com/"), undefined, { from: "https://example.org/" });
    expect(w).toMatchObject({ why: "brand_in_host", from: "https://example.org/" });
    expect(warnedTabs.value.t1).toBeTruthy();
  });
  it("lets an ordinary address through and clears an earlier warning", () => {
    stopTab(tab("https://paypal-login.example.com/"));
    expect(stopTab(tab("https://example.com/"))).toBeNull();
    expect(warnedTabs.value.t1).toBeUndefined();
  });
  it("opens anyway for this tab only", () => {
    const w = stopTab(tab("https://paypal-login.example.com/"));
    allowWarned("t1", (w as { host: string }).host);
    expect(stopTab(tab("https://paypal-login.example.com/"))).toBeNull();
    expect(stopTab(tab("https://paypal-login.example.com/", "t2"))).not.toBeNull();
  });
  it("does nothing when the setting is off", () => {
    settings.value = { ...settings.value, linkSafety: false };
    expect(stopTab(tab("https://paypal-login.example.com/"))).toBeNull();
    expect(() => assertLinkSafe("https://paypal-login.example.com/")).not.toThrow();
  });
  it("refuses an agent's navigation to a look-alike", () => {
    expect(() => assertLinkSafe("https://paypal-login.example.com/")).toThrow(/looks like a fake/);
    expect(() => assertLinkSafe("https://example.com/")).not.toThrow();
  });
});

describe("Go back target", () => {
  beforeEach(() => { warnedTabs.value = {}; forgetLinkTab("t1"); settings.value = { ...settings.value, linkSafety: true }; });
  it("never points at an address that is itself warned", () => {
    const w = stopTab(tab("https://secure-paypal.example.com/"), undefined, { from: "https://paypal-login.example.org/" });
    expect(w).toMatchObject({ why: "brand_in_host" });
    expect((w as { from?: string }).from).toBeUndefined();
  });
  it("keeps an earlier address the person opened anyway", () => {
    allowWarned("t1", "paypal-login.example.org");
    const w = stopTab(tab("https://secure-paypal.example.com/"), undefined, { from: "https://paypal-login.example.org/" });
    expect((w as { from?: string }).from).toBe("https://paypal-login.example.org/");
  });
});
