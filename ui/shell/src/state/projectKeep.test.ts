// "Keep pages I open here": which page may go in a project by itself, and after how long in front.
import { describe, expect, it } from "vitest";
import { KEEP_AFTER_MS, stay, stayingOn } from "./projectKeep";
import type { SbEntry } from "./sidebarModel";

const B = "dev.mini.browser";
const tab = (x: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id: "t1", kind: "tab", title: "Tram", url: "https://a.test/tram?token=s3", selected: true, ...x });
const p = { items: [], keep: true as const };
const v = { opened: new Set(["t1"]), refused: () => false };
const on = (x: Partial<SbEntry> = {}) => stayingOn(p, tab(x), B, v);

describe("which page", () => {
  it("is one the person opened there, named by its tab and its address without a sign-in", () => {
    expect(on()).toBe("t1 https://a.test/tram");
  });
  it("is none while the choice is off, for a tab not said to be opened there, or with nothing in front", () => {
    expect(stayingOn({ items: [] }, tab(), B, v)).toBeNull();
    expect(on({ id: "t2" })).toBeNull();
    expect(stayingOn(p, undefined, B, v)).toBeNull();
    expect(on({ appId: "dev.mini.notes" })).toBeNull();
  });
  it("is never a private or an agent's tab, one another app opened, a hidden row or a page with no address to keep", () => {
    for (const x of [{ private: true }, { subtitle: "Private" }, { subtitle: "Microphone · Private" }, { state: { agent: true } }, { redacted: true }, { url: undefined }, { url: "file:///etc/hosts" }, { url: "mini://history" },
      { from: [{ rel: "opened", id: "s1", appId: "dev.mini.terminal" }] }, { from: [{ rel: "found", id: "c1", appId: "dev.mini.agent" }] }] as Partial<SbEntry>[]) expect(on(x)).toBeNull();
    // A link pressed on another page of the Browser is the person's.
    expect(on({ from: [{ rel: "opened", id: "t0" }] })).not.toBeNull();
  });
  it("is not one that is in already, by its tab or its address, or that the person took out", () => {
    const item = { appId: B, id: "x", kind: "tab" as const, title: "Tram", url: "https://a.test/tram", addedAt: 0 };
    expect(stayingOn({ ...p, items: [item] }, tab(), B, v)).toBeNull();
    expect(stayingOn(p, tab(), B, { ...v, refused: (e) => e.id === "t1" })).toBeNull();
  });
});

describe("how long", () => {
  it("is ten seconds at one address without a break", () => {
    const a = stay(null, "t1 a", 1000);
    expect(a).toEqual({ stay: { on: "t1 a", at: 1000 }, left: KEEP_AFTER_MS });
    expect(stay(a.stay, "t1 a", 7000).left).toBe(4000);
    expect(stay(a.stay, "t1 a", 11_000).left).toBe(0);
    expect(stay(a.stay, "t1 b", 10_900)).toEqual({ stay: { on: "t1 b", at: 10_900 }, left: KEEP_AFTER_MS });
    expect(stay(a.stay, null, 10_900).stay).toBeNull();
  });
});
