// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { SbEntry } from "../../state/sidebarModel";
import { CARD_THUMB_MAX, CARD_TITLE_MAX, tabCardOf, type CardContext } from "./tabCard";

const calm: CardContext = { audience: "you", dragging: false, picking: false };
const tab = (over: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id: "t1", kind: "tab", title: "Docs", url: "https://www.example.com/a", ...over });
const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("tabCardOf", () => {
  it("shows the title, site and picture of a tab", () => {
    expect(tabCardOf(tab({ thumbnail: PNG }), calm)).toEqual({ title: "Docs", site: "example.com", engine: "", thumbnail: PNG });
  });
  it("names the engine as the row's tooltip would, when it is not the usual one", () => {
    expect(tabCardOf(tab({ appId: "dev.mini.browser", badge: "Chromium" }), calm)?.engine).toBe("Opened in Chromium");
  });
  it("has no card for a row that is not a tab", () => {
    expect(tabCardOf(tab({ kind: "session" }), calm)).toBeNull();
  });
  it("has no card for a private or redacted row", () => {
    expect(tabCardOf(tab({ private: true }), calm)).toBeNull();
    expect(tabCardOf(tab({ redacted: true }), calm)).toBeNull();
  });
  it("has no card while anyone but you can see the screen", () => {
    expect(tabCardOf(tab(), { ...calm, audience: "sharing" })).toBeNull();
    expect(tabCardOf(tab(), { ...calm, audience: "away" })).toBeNull();
    expect(tabCardOf(tab(), { ...calm, audience: "beside" })).toBeNull();
  });
  it("has no card during a drag, a lift or a pick", () => {
    expect(tabCardOf(tab(), { ...calm, dragging: true })).toBeNull();
    expect(tabCardOf(tab(), { ...calm, picking: true })).toBeNull();
  });
  it("falls back to the site when the title is empty, and none when both are", () => {
    expect(tabCardOf(tab({ title: "  " }), calm)).toMatchObject({ title: "example.com", site: "" });
    expect(tabCardOf(tab({ title: "", url: undefined }), calm)).toBeNull();
  });
  it("caps a long title", () => {
    expect(tabCardOf(tab({ title: "x".repeat(500) }), calm)?.title).toHaveLength(CARD_TITLE_MAX);
  });
  it("drops a picture that is not a small image data URL", () => {
    expect(tabCardOf(tab({ thumbnail: "https://x.test/a.png" }), calm)?.thumbnail).toBeNull();
    expect(tabCardOf(tab({ thumbnail: "javascript:alert(1)" }), calm)?.thumbnail).toBeNull();
    expect(tabCardOf(tab({ thumbnail: "data:image/svg+xml;base64,AAAA" }), calm)?.thumbnail).toBeNull();
    expect(tabCardOf(tab({ thumbnail: `data:image/png;base64,${"A".repeat(CARD_THUMB_MAX)}` }), calm)?.thumbnail).toBeNull();
  });
});
