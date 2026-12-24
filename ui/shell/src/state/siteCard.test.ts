// @vitest-environment node
// What the sidebar may draw of a live card: a web page wrote it, so only plain text and numbers in three shapes get through.
import { describe, expect, it } from "vitest";
import { LIVE_ROWS, mayHaveLiveCard, readLiveCard } from "./siteCard";
import type { SbEntry } from "./sidebarModel";

const B = "dev.mini.browser";
const card = (data: unknown, over = {}) => ({ ok: true, card: { state: "live", name: "Order", at: 5, data, ...over } });

describe("readLiveCard", () => {
  it("reads a number, a share and a list", () => {
    expect(readLiveCard(card({ kind: "metric", value: "3", unit: "unread" }))).toEqual({ name: "Order", at: 5, kept: false, note: "", data: { kind: "metric", value: "3", unit: "unread" } });
    expect(readLiveCard(card({ kind: "progress", progress: { value: 50, max: 100, label: "10 min left" } }, { state: "kept", note: "tab is asleep" }))).toMatchObject({ kept: true, note: "tab is asleep", data: { progress: { value: 50 } } });
    expect(readLiveCard(card({ kind: "list", items: [{ title: "Open", icon: "clock", tint: "accent" }] }))?.data).toEqual({ kind: "list", items: [{ title: "Open", icon: "clock", tint: "accent" }] });
  });
  it("lets no link, button, picture or unknown colour through", () => {
    const out = readLiveCard(card({ kind: "list", action: { run: "x" }, footer: "f", items: [{ title: "A\u202eB", open: { href: "javascript:1" }, icon: "https://x.test/a.png", image: "data:x", tint: "url(x)", action: { id: "pay" } }] }));
    expect(out?.data).toEqual({ kind: "list", items: [{ title: "A B" }] });
  });
  it.each([
    ["markdown", { kind: "markdown", markdown: "<img src=x>" }], ["a table", { kind: "table", rows: [] }], ["an empty list", { kind: "list", items: [{ title: "" }] }],
    ["a share past its end", { kind: "progress", progress: { value: 9, max: 5 } }], ["no value", { kind: "metric", value: 3 }], ["nothing", null],
  ])("refuses %s", (_, data) => { expect(readLiveCard(card(data))).toBeNull(); });
  it("cuts long lists and long words", () => {
    const d = readLiveCard(card({ kind: "list", items: Array.from({ length: 50 }, () => ({ title: "x".repeat(5000) })) }))?.data;
    expect(d?.kind === "list" && [d.items.length, d.items[0]?.title.length]).toEqual([LIVE_ROWS, 140]);
  });
  it("reads a sentence when there is nothing to show, and null when the tab has no card", () => {
    expect(readLiveCard({ ok: true, card: { state: "say", name: "Order", note: "Still loading." } })).toEqual({ name: "Order", note: "Still loading.", data: null });
    for (const raw of [null, undefined, "x", { ok: true }, { ok: true, card: null }, { ok: true, card: { state: "say", name: "" } }]) expect(readLiveCard(raw)).toBeNull();
  });
});

describe("mayHaveLiveCard", () => {
  const e = (over: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id: "t", kind: "tab", title: "T", url: "https://a.example/", ...over });
  it("is a Browser tab on a web page the person drives, in sight", () => {
    expect(mayHaveLiveCard(e(), B)).toBe(true);
    for (const over of [{ private: true }, { redacted: true }, { kind: "item" as const }, { appId: "dev.mini.portal" }, { url: "mini://newtab" }, { url: undefined }]) expect(mayHaveLiveCard(e(over), B)).toBe(false);
  });
});
