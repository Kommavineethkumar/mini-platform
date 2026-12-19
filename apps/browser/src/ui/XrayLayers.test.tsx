// X-ray (Labs), scripts as layers in site information: one read of the engine's request log, from when this page's
// counts began, shown as layers with counts and sizes. Without cutting it only shows; with it, each other sites' layer has
// Cut, which cuts on the person's press only, with Reload and Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const network = vi.fn();
vi.mock("../webview", () => ({ wv: { network } }));
const { XrayLayers } = await import("./XrayLayers");
const { LOG_READ } = await import("../core/xrayLayers");

let root: HTMLElement;
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (since = 50) => { await act(async () => { render(h(XrayLayers, { wvId: "wv_1", top: "https://news.test", since }), root); }); await settle(); };
let seq = 0;
const e = (url: string, bytes?: number, ts = 100, type = "script") => ({ seq: ++seq, url, type, ts, ...(bytes != null ? { bytes } : {}) });
const layers = () => [...root.querySelectorAll(".xray-layer")].map((li) => li.querySelector("div")?.textContent);

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); network.mockReset(); });
afterEach(() => { render(null, root); root.remove(); });

describe("X-ray, scripts by layer", () => {
  it("reads the newest requests once and shows this page's scripts as layers", async () => {
    network.mockResolvedValue({ next: 9, complete: true, entries: [
      e("https://news.test/old.js", 999, 10),
      e("https://news.test/app.js", 61 * 1024),
      e("https://securepubads.g.doubleclick.net/t.js", 300 * 1024),
      e("https://c.amazon-adsystem.com/a.js", 110 * 1024),
      e("https://www.google-analytics.com/ga.js", 88 * 1024),
    ] });
    await show();
    expect(network).toHaveBeenCalledTimes(1);
    expect(network).toHaveBeenCalledWith("wv_1", { limit: LOG_READ });
    expect(root.textContent).toContain("Scripts by layer");
    expect(root.textContent).toContain("4 scripts, 3 of them from other sites, which sent 89% of the script code.");
    expect(layers()).toEqual(["This site · 1 script · 61 kB", "Ads · 2 scripts · 410 kB2 sites", "Analytics · 1 script · 88 kB"]);
    expect(root.textContent).not.toContain("old.js");
    expect(root.textContent).not.toContain("may be missing");
  });

  it("opens a layer's sites on a press, each with its own figures", async () => {
    network.mockResolvedValue({ next: 3, complete: true, entries: [e("https://securepubads.g.doubleclick.net/t.js", 300 * 1024), e("https://c.amazon-adsystem.com/a.js")] });
    await show();
    const btn = [...root.querySelectorAll("button")].find((b) => b.textContent === "2 sites") as HTMLButtonElement;
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { btn.click(); });
    const sites = [...root.querySelectorAll('ul[aria-label="Sites in Ads"] li')].map((li) => li.textContent);
    expect(sites).toEqual(["doubleclick.net1 script · 300 kB", "amazon-adsystem.com1 script"]);
    expect(layers()[0]).toBe("Ads · 2 scripts · over 300 kB2 sites");
  });

  it("says when the log may have rolled past the start of the page", async () => {
    network.mockResolvedValue({ next: LOG_READ, complete: true, entries: Array.from({ length: LOG_READ }, (_, i) => e(`https://news.test/${i}.js`, 10)) });
    await show();
    expect(root.textContent).toContain(`Mini read this page's newest ${LOG_READ} requests, so some early scripts may be missing.`);
  });

  it("shows a temporary script-layer read failure and retries that exact read once per press", async () => {
    let finish!: (value: { entries: ReturnType<typeof e>[] }) => void;
    const next = new Promise<{ entries: ReturnType<typeof e>[] }>(resolve => { finish = resolve; });
    network.mockRejectedValueOnce(new Error("Fixture temporarily unavailable")).mockReturnValueOnce(next);
    await show();
    expect(root.textContent).toContain("Couldn’t read the scripts for this page.");
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent === "Retry scripts")!;
    await act(async () => { retry.click(); retry.click(); });
    expect(network.mock.calls).toEqual([["wv_1", { limit: LOG_READ }], ["wv_1", { limit: LOG_READ }]]);
    expect(root.textContent).toContain("Checking scripts…");
    expect(layers()).toEqual([]);
    await act(async () => { finish({ entries: [e("https://news.test/new.js", 1024)] }); await next; });
    await settle();
    expect(layers()).toEqual(["This site · 1 script · 1 kB"]);
    expect(root.textContent).not.toContain("Retry scripts");
    expect(root.textContent).not.toContain("Checking scripts…");
  });

  it("keeps focus on Retry scripts across a pending reread and never reclaims it from outside", async () => {
    let refuseFirst!: (error: Error) => void;
    let refuseSecond!: (error: Error) => void;
    const first = new Promise<never>((_resolve, reject) => { refuseFirst = reject; });
    const second = new Promise<never>((_resolve, reject) => { refuseSecond = reject; });
    network.mockRejectedValueOnce(new Error("Fixture temporarily unavailable"))
      .mockReturnValueOnce(first).mockReturnValueOnce(second)
      .mockResolvedValueOnce({ entries: [e("https://news.test/accepted.js", 1024)] });
    const outside = document.createElement("button");
    outside.textContent = "Outside control";
    document.body.appendChild(outside);
    const findRetry = () => [...root.querySelectorAll("button")].find(b => b.textContent === "Retry scripts");
    const requireRetry = () => {
      const button = findRetry();
      if (!button) throw new Error("Missing Retry scripts button");
      return button;
    };
    const expectedRead = ["wv_1", { limit: LOG_READ }];
    try {
      await show();
      const retry = requireRetry();
      expect(retry).toBeDefined();
      retry.focus();
      expect(document.activeElement).toBe(retry);

      await act(async () => { retry.click(); retry.click(); });
      await settle();
      expect(network.mock.calls).toEqual([expectedRead, expectedRead]);
      expect(root.textContent).toContain("Checking scripts…");
      const pending = { button: findRetry(), focused: document.activeElement, disabled: retry.getAttribute("aria-disabled"), nativeDisabled: retry.disabled };

      await act(async () => { refuseFirst(new Error("Fixture still unavailable")); await first.catch(() => {}); });
      await settle();
      const current = requireRetry();
      expect(current).toBeDefined();
      const refused = { button: current, focused: document.activeElement, disabled: current.getAttribute("aria-disabled") };
      expect(root.textContent).toContain("Couldn’t read the scripts for this page.");

      await act(() => { current.click(); });
      await settle();
      expect(network.mock.calls).toEqual([expectedRead, expectedRead, expectedRead]);
      outside.focus();
      expect(document.activeElement).toBe(outside);
      await act(async () => { refuseSecond(new Error("Fixture still unavailable")); await second.catch(() => {}); });
      await settle();
      expect(document.activeElement).toBe(outside);

      const activeRetry = requireRetry();
      await act(async () => { activeRetry.focus(); activeRetry.click(); });
      await settle();
      expect(network.mock.calls).toEqual([expectedRead, expectedRead, expectedRead, expectedRead]);
      expect(layers()).toEqual(["This site · 1 script · 1 kB"]);
      expect(findRetry()).toBeUndefined();

      expect(pending.button).toBe(retry);
      expect(pending.focused).toBe(retry);
      expect(pending.disabled).toBe("true");
      expect(pending.nativeDisabled).toBe(false);
      expect(refused.button).toBe(retry);
      expect(refused.focused).toBe(retry);
      expect(refused.disabled).toBeNull();
    } finally { outside.remove(); }
  });

  it("ignores a delayed script-layer retry from a former page", async () => {
    let finish!: (value: { entries: ReturnType<typeof e>[] }) => void;
    const next = new Promise<{ entries: ReturnType<typeof e>[] }>(resolve => { finish = resolve; });
    network.mockRejectedValueOnce(new Error("Fixture temporarily unavailable")).mockReturnValueOnce(next);
    await show();
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent === "Retry scripts")!;
    expect(retry).toBeDefined();
    await act(async () => retry.click());
    network.mockResolvedValueOnce({ entries: [e("https://new-site.test/new.js", 100, 300)] });
    await show(200);
    expect(root.textContent).toContain("new-site.test");
    await act(async () => { finish({ entries: [e("https://former-page.test/old.js", 1024)] }); await next; });
    await settle();
    expect(root.textContent).toContain("new-site.test");
    expect(root.textContent).not.toContain("former-page.test");
    expect(network).toHaveBeenCalledTimes(3);
  });

  it("shows nothing when the engine can't read its request log", async () => {
    network.mockRejectedValue({ code: "unsupported" });
    await show();
    expect(root.textContent).toBe("");
  });

  it("has no button that cuts or sends", async () => {
    network.mockResolvedValue({ next: 2, complete: true, entries: [e("https://news.test/a.js", 10), e("https://px.test/b.js", 10)] });
    await show();
    expect([...root.querySelectorAll("button")]).toHaveLength(0);
    expect(root.textContent).toContain("Sites Mini doesn't know");
    expect(root.textContent).toContain("px.test");
  });
});

describe("X-ray, cutting a layer", () => {
  type Cutting = { page: string; here: string[]; cut: string[]; letThrough: string[]; onCut: (sites: string[], on: boolean) => void; onReload: () => void; widen?: { everywhere: string[]; isPrivate: boolean; onEverywhere: (sites: string[], on: boolean) => void } };
  let state: { here: string[]; every: string[]; widens: [string[], boolean][]; isPrivate: boolean; calls: [string[], boolean][]; reloads: number };
  const cutting = (): Cutting => ({
    page: "news.test", here: state.here, cut: [...state.here, ...state.every], letThrough: [],
    widen: { everywhere: state.every, isPrivate: state.isPrivate, onEverywhere: (sites, on) => {
      state.widens.push([[...sites], on]);
      state.every = on ? [...state.every, ...sites] : state.every.filter((s) => !sites.includes(s));
      state.here = on ? state.here.filter((s) => !sites.includes(s)) : [...state.here, ...sites];
    } },
    onCut: (sites, on) => { state.calls.push([[...sites], on]); state.here = on ? [...new Set([...state.here, ...sites])] : state.here.filter((s) => !sites.includes(s)); },
    onReload: () => { state.reloads++; },
  });
  const draw = async () => { await act(async () => { render(h(XrayLayers, { wvId: "wv_1", top: "https://news.test", since: 50, cutting: cutting() }), root); }); await settle(); };
  const button = (text: string, scope: ParentNode = root) => [...scope.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement | undefined;
  const ads = () => root.querySelector(".xray-layer-ads") as HTMLElement;

  beforeEach(() => {
    state = { here: [], every: [], widens: [], isPrivate: false, calls: [], reloads: 0 };
    network.mockResolvedValue({ next: 4, complete: true, entries: [
      e("https://news.test/app.js", 1024),
      e("https://securepubads.g.doubleclick.net/t.js", 2048),
      e("https://c.amazon-adsystem.com/a.js", 1024),
      e("https://px.test/p.js", 512),
    ] });
  });

  it("cuts nothing until the press, and never offers this site's own layer", async () => {
    await draw();
    expect(state.calls).toEqual([]);
    expect(button("Cut", root.querySelector(".xray-layer-own") as Element)).toBeUndefined();
    expect(button("Cut 2", ads())?.title).toBe("Pages of news.test load nothing more from doubleclick.net and amazon-adsystem.com.");
    expect(button("Cut", root.querySelector(".xray-layer-unknown") as Element)?.title).toContain("Mini doesn't know what these sites are for");
  });

  it("cuts the layer's sites on this site on a press, then offers Reload and Undo, which lifts only that press", async () => {
    await draw();
    await act(async () => { (button("Cut 2", ads()) as HTMLButtonElement).click(); });
    expect(state.calls).toEqual([[["doubleclick.net", "amazon-adsystem.com"], true]]);
    await draw();
    expect(ads().querySelector(".xray-layer-done")?.textContent).toContain("Cut 2 sites on news.test. Reload to see this page without them.");
    expect(button("Cut 2", ads())).toBeUndefined();
    await act(async () => { (button("Reload", ads()) as HTMLButtonElement).click(); });
    expect(state.reloads).toBe(1);
    // A cut made since then, elsewhere, of another site stays: Undo lifts only what this press cut and still holds.
    state.here = ["doubleclick.net", "px.test"];
    await draw();
    expect(ads().querySelector(".xray-layer-done")?.textContent).toContain("Cut 1 site on news.test. Reload to see this page without it.");
    await act(async () => { (button("Undo", ads()) as HTMLButtonElement).click(); });
    expect(state.calls[1]).toEqual([["doubleclick.net"], false]);
    expect(state.here).toEqual(["px.test"]);
    await draw();
    expect(button("Cut 2", ads())).toBeDefined();
    expect(root.querySelector(".xray-layer-unknown .xray-layer-cut")?.textContent).toBe("Cut on news.test");
  });
  it("widens a layer's cut to every site on a second press, says when that holds in private tabs only, and Undo narrows it back", async () => {
    state.isPrivate = true;
    await draw();
    await act(async () => { (button("Cut 2", ads()) as HTMLButtonElement).click(); });
    await draw();
    const widen = button("Cut everywhere", ads()) as HTMLButtonElement;
    expect(widen.title).toBe("Cut doubleclick.net and amazon-adsystem.com on every site in private tabs, until the Browser closes. Pages the same company runs still load them.");
    await act(async () => { widen.click(); });
    expect(state.widens).toEqual([[["doubleclick.net", "amazon-adsystem.com"], true]]);
    await draw();
    expect(ads().querySelector(".xray-layer-done")?.textContent).toContain("Cut 2 sites on every site in private tabs.");
    expect(button("Cut 2", ads()), "the layer is all cut, so no Cut").toBeUndefined();
    // One of them let through here since: Undo narrows back only the one still cut on every site.
    state.every = ["amazon-adsystem.com"];
    await draw();
    await act(async () => { (button("Undo", ads()) as HTMLButtonElement).click(); });
    expect(state.widens.at(-1)).toEqual([["amazon-adsystem.com"], false]);
    expect(state.calls).toEqual([[["doubleclick.net", "amazon-adsystem.com"], true]]);
  });
});

it("does not render the former page's Cut buttons while reading the next page", async () => {
  const onCut = vi.fn();
  const first = { page: "news.test", here: [], cut: [], letThrough: [], onCut, onReload: vi.fn() };
  network.mockResolvedValueOnce({ entries: [e("https://old-media.test/script.js", 512)] });
  await act(async () => render(h(XrayLayers, { wvId: "wv_1", top: "https://news.test", since: 50, cutting: first }), root));
  await settle();
  expect(root.textContent).toContain("old-media.test");
  network.mockResolvedValueOnce({ entries: [e("https://new-media.test/script.js", 512, 300)] });
  render(h(XrayLayers, { wvId: "wv_1", top: "https://news.test", since: 200, cutting: first }), root);
  expect(root.querySelector(".xray-layer")).toBeNull();
  expect(root.querySelector("button")).toBeNull();
  await settle();
  expect(root.textContent).toContain("new-media.test");
  expect(root.textContent).not.toContain("old-media.test");
  expect(onCut).not.toHaveBeenCalled();
});
