// X-ray (Labs), first step: site information lists the other sites the page reached, grouped by site, from the host's
// counts. Nothing is stored; an engine that can't count says so.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const origins = vi.fn();
const overlay = vi.fn();
vi.mock("../webview", () => ({ wv: { origins, overlay } }));
const { XraySection, XRAY_FIRST } = await import("./XraySection");

let root: HTMLElement;
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async () => { await act(async () => { render(h(XraySection, { wvId: "wv_1" }), root); }); await settle(); };
const rows = () => [...root.querySelectorAll(".xray-list li")].map((li) => li.textContent);
const o = (origin: string, count: number, kinds = ["script"]) => ({ origin, count, failed: 0, kinds });

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); origins.mockReset(); overlay.mockReset().mockResolvedValue({}); });
afterEach(() => { render(null, root); root.remove(); });

describe("X-ray in site information", () => {
  it("asks the host for this page's counts and lists other sites, most requests first, without the page's own", async () => {
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://cdn.news.test", 9, ["image"]), o("https://px.ads.test", 3, ["image"]), o("https://ads.test", 2)] });
    await show();
    expect(origins).toHaveBeenCalledWith("wv_1");
    expect(root.textContent).toContain("Other sites this page reached");
    expect(root.textContent).toContain("1 other site, 5 requests");
    expect(rows()).toEqual(["ads.test · images and scripts5"]);
    expect(root.textContent).not.toContain("news.test ·");
    expect(root.textContent).not.toContain("may miss");
  });

  it("shows the first few and the rest on request, and says when the engine may miss requests", async () => {
    const many = Array.from({ length: XRAY_FIRST + 3 }, (_, i) => o(`https://s${i}.test`, 20 - i));
    origins.mockResolvedValue({ top: "https://a.test", other: 0, since: 1, complete: false, origins: many });
    await show();
    expect(rows()).toHaveLength(XRAY_FIRST);
    const more = [...root.querySelectorAll("button")].find((b) => b.textContent === `Show all ${XRAY_FIRST + 3}`)!;
    await act(async () => { more.click(); });
    expect(rows()).toHaveLength(XRAY_FIRST + 3);
    expect(root.textContent).toContain("may miss some requests");
  });

  it("says plainly when the engine can't count, or there is nothing yet", async () => {
    origins.mockRejectedValue({ code: "unsupported", message: "no" });
    await show();
    expect(root.textContent).toContain("This page's engine can't show this.");
    render(null, root);
    origins.mockResolvedValue({ top: "https://a.test", other: 0, since: 1, complete: true, origins: [] });
    await show();
    expect(root.textContent).toContain("No other sites so far");
  });
  it("outlines the other sites on the page itself while pressed, and takes them away when pressed again or closed", async () => {
    origins.mockResolvedValue({ top: "https://news.test", origins: [o("https://cdn.example", 3)], other: 0, since: 1, complete: true });
    await show();
    const btn = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Show on the page")!;
    expect(btn().getAttribute("aria-pressed")).toBe("false");
    await act(async () => { btn().click(); }); await settle();
    expect(overlay).toHaveBeenLastCalledWith("wv_1", { xray: true });
    expect(btn().getAttribute("aria-pressed")).toBe("true");
    await act(async () => { btn().click(); }); await settle();
    expect(overlay).toHaveBeenLastCalledWith("wv_1", { xray: false });
    await act(async () => { btn().click(); }); await settle();
    overlay.mockClear();
    await act(async () => { render(null, root); });
    expect(overlay).toHaveBeenCalledWith("wv_1", { xray: false });
  });
  it("says so when the page can't draw the outlines", async () => {
    origins.mockResolvedValue({ top: "https://news.test", origins: [o("https://cdn.example", 3)], other: 0, since: 1, complete: true });
    overlay.mockRejectedValue({ code: "unsupported" });
    await show();
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Show on the page")!.click(); }); await settle();
    expect(root.textContent).toContain("can't show outlines");
  });
});
