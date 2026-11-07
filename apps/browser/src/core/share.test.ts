import { describe, expect, it } from "vitest";
import { shareData, openUrlOf } from "./share";
import { downloadStatus, type Download } from "./downloads";

describe("Browser intents", () => {
  it("shares web pages only", () => {
    expect(shareData({ url: "https://example.com/a", title: " A page " }, "  First   paragraph ")).toEqual({ url: "https://example.com/a", title: "A page", excerpt: "First paragraph" });
    expect(shareData({ url: "mini://start", title: "Start" })).toBeNull();
    expect(shareData({ url: "https://example.com/x", title: "" })).toEqual({ url: "https://example.com/x", title: "example.com" });
    expect(shareData(null)).toBeNull();
  });
  it("opens http(s) links from open.url", () => {
    expect(openUrlOf({ intent: "open.url", data: { url: "https://a.example" } })).toBe("https://a.example");
    expect(openUrlOf({ intent: "open.url", data: { url: "file:///etc/passwd" } })).toBeNull();
    expect(openUrlOf({ intent: "share.url", data: { url: "https://a.example" } })).toBeNull();
  });
  it("shows a status item only while downloads run", () => {
    const d = (id: string, state: Download["state"]): Download => ({ id, name: `${id}.zip`, url: `https://a/${id}`, state, startedAt: 1 });
    expect(downloadStatus([d("a", "completed")])).toBeNull();
    expect(downloadStatus([d("a", "started"), d("b", "failed")])).toEqual({ icon: "download", text: "1", tooltip: "Downloading a.zip", tint: "accent" });
    expect(downloadStatus([d("a", "started"), d("b", "started")])!.tooltip).toBe("2 downloads in progress");
  });
});
