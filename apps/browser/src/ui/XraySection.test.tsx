// X-ray (Labs), first step: site information lists the other sites the page reached, grouped by site, from the host's
// counts. Nothing is stored; an engine that can't count says so.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const origins = vi.fn();
const overlay = vi.fn();
const stored = vi.fn();
const network = vi.fn();
vi.mock("../webview", () => ({ wv: { origins, overlay, stored, network } }));
const cutState = vi.hoisted(() => ({ page: "", sites: [] as string[], paused: false, pausedOutside: false, isPrivate: false, everywhere: [] as string[], everywhereOutside: [] as string[], spared: [] as string[], letThrough: [] as string[], letThroughOutside: [] as string[], lets: [] as [string, string, boolean][], every: [] as [string, string, boolean][], everySites: [] as [string, string[], boolean][], widens: [] as [string, string[], boolean][], calls: [] as [string, string, boolean][], noted: [] as [string, unknown][], onOther: [] as [string, string, string[], boolean, boolean][], pauses: [] as [string, boolean][], reloads: [] as string[] }));
vi.mock("../xrayCuts", async () => {
  const { signal } = await import("@preact/signals");
  return {
    cuts: signal({}),
    privateCuts: signal({}),
    paused: signal([]),
    privatePaused: signal([]),
    everywhere: signal([]),
    privateEverywhere: signal([]),
    letThrough: signal({}),
    privateLetThrough: signal({}),
    cutUnsupported: signal(new Set()),
    cutsForPage: () => ({ page: cutState.page, sites: cutState.sites, isPrivate: cutState.isPrivate, paused: cutState.paused, pausedOutside: cutState.pausedOutside, everywhere: cutState.everywhere, everywhereOutside: cutState.everywhereOutside, spared: cutState.spared, letThrough: cutState.letThrough, letThroughOutside: cutState.letThroughOutside }),
    setLetThrough: (id: string, site: string, on: boolean) => { cutState.lets.push([id, site, on]); },
    setEverywhere: (id: string, site: string, on: boolean) => { cutState.every.push([id, site, on]); },
    setEverywhereSites: (id: string, sites: string[], on: boolean) => { cutState.everySites.push([id, [...sites], on]); },
    setEverywhereFromHere: (id: string, sites: string[], on: boolean) => { cutState.widens.push([id, [...sites], on]); },
    setPaused: (id: string, on: boolean) => { cutState.pauses.push([id, on]); },
    reloadPage: async (id: string) => { cutState.reloads.push(id); },
    setCut: (id: string, site: string, cut: boolean) => { cutState.calls.push([id, site, cut]); },
    setCuts: (id: string, sites: string[], cut: boolean) => { for (const site of sites) cutState.calls.push([id, site, cut]); },
    blockedHostsFor: (now: { paused: boolean; sites: string[]; everywhere: string[] }) => (now.paused ? [] : [...new Set([...now.sites, ...now.everywhere])].sort()),
    noteStopped: (id: string, r: unknown) => { cutState.noted.push([id, r]); },
    setCutsOn: (page: string, sites: string[], cut: boolean, isPrivate: boolean) => { cutState.onOther.push(["cuts", page, [...sites], cut, isPrivate]); },
    setLetThroughOn: (page: string, sites: string[], on: boolean, isPrivate: boolean) => { cutState.onOther.push(["let", page, [...sites], on, isPrivate]); },
    liftEverywhere: (site: string, isPrivate: boolean) => { cutState.onOther.push(["lift", site, [], false, isPrivate]); return () => { cutState.onOther.push(["unlift", site, [], true, isPrivate]); }; },
  };
});
// What the panel reads of agent storage: which site it asked about (never answered for a site it was not given), and what came back.
const agentState = vi.hoisted(() => ({ store: null as import("../agentStorage").AgentSiteStore | null, failed: false, asked: [] as (string | undefined)[] }));
vi.mock("./useAgentStorage", () => ({
  useAgentStorage: (origin: string | undefined) => {
    agentState.asked.push(origin);
    return { store: origin ? agentState.store : null, failed: origin ? agentState.failed : false, reload: async () => {} };
  },
}));
const copied = vi.hoisted(() => ({ texts: [] as string[], ok: true }));
vi.mock("../clipboard", () => ({ copyText: async (t: string) => { copied.texts.push(t); return copied.ok; } }));
const saved = vi.hoisted(() => ({ files: [] as [string, string][], ok: true }));
vi.mock("../saveText", () => ({ saveText: (name: string, text: string) => { saved.files.push([name, text]); return saved.ok; } }));
const { XraySection, XRAY_FIRST, cutNote, letThroughNote, sparedNote, xrayThreadsOn } = await import("./XraySection");
const { xrayKept } = await import("../xrayKeepState");
const { watchKept } = await import("../xrayWatchKept");
const { loadsBefore } = await import("../xrayBefore");
const mocked = (await import("../xrayCuts")) as unknown as { cuts: { value: unknown }; everywhere: { value: unknown } };

let root: HTMLElement;
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async () => { await act(async () => { render(h(XraySection, { wvId: "wv_1", storageTab: null }), root); }); await settle(); };
const rows = () => [...root.querySelectorAll(".xray-list li")].map((li) => {
  const visible = li.cloneNode(true) as HTMLElement;
  for (const annotation of visible.querySelectorAll(".xray-watch-description")) annotation.remove();
  return visible.textContent;
});
const o = (origin: string, count: number, kinds = ["script"]) => ({ origin, count, failed: 0, kinds });
/** The element, or a failure that says it wasn't there. */
function found<T>(el: T | null | undefined): T { if (el == null) throw new Error("element not found"); return el; }

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); origins.mockReset(); overlay.mockReset().mockResolvedValue({}); stored.mockReset().mockResolvedValue({ top: null, cookies: null, local: null, session: null }); network.mockReset().mockRejectedValue({ code: "unsupported" }); watchKept.value = {}; });
afterEach(() => { render(null, root); root.remove(); });

it("provides plain-language X-ray list annotations without a tooltip", async () => {
  const { XrayWatchMark } = await import("./XrayWatchMark");
  const fresh = "fresh.fixture.invalid", busy = "busy.fixture.invalid", unchanged = "quiet.fixture.invalid";
  const delta = { fresh: [fresh], grew: { [fresh]: 1, [busy]: 3 }, added: 4 };
  const seen = { [fresh]: 4000 };
  const before = [agentState.asked.length, cutState.noted.length, cutState.calls.length, cutState.reloads.length, copied.texts.length, saved.files.length];
  const present = (active: typeof delta | null) => act(() => {
    render(h("ul", null, [fresh, busy, unchanged].map(site =>
      h("li", { key: site, "data-fixture-site": site }, h(XrayWatchMark, { delta: active, seen, sites: [site] })))), root);
  });
  const row = (site: string) => found(root.querySelector<HTMLElement>(`li[data-fixture-site="${site}"]`));
  const description = (site: string) => [...row(site).querySelectorAll<HTMLElement>('.sr-only, [role="img"][aria-label]')]
    .filter(el => !el.closest('[aria-hidden="true"]'))
    .map(el => el.getAttribute("aria-label") ?? el.textContent)
    .join(" ").trim();

  await present(delta);
  const newMark = found(row(fresh).querySelector<HTMLElement>(".xray-new"));
  const grewMark = found(row(busy).querySelector<HTMLElement>(".xray-grew"));
  expect(newMark.textContent).toBe("new 0:04");
  expect(newMark.title).toBe("First reached about 4 seconds after you started watching");
  expect(grewMark.textContent).toBe("+3");
  expect(grewMark.title).toBe("3 more requests since you started watching");
  expect(row(unchanged).textContent).toBe("");
  const annotations = [description(fresh), description(busy)];

  await present(null);
  expect(root.querySelector(".xray-new, .xray-grew, .sr-only")).toBeNull();
  expect([description(fresh), description(busy), description(unchanged)]).toEqual(["", "", ""]);
  expect([origins, overlay, stored, network].map(call => call.mock.calls.length)).toEqual([0, 0, 0, 0]);
  expect([agentState.asked.length, cutState.noted.length, cutState.calls.length, cutState.reloads.length, copied.texts.length, saved.files.length]).toEqual(before);
  expect(annotations).toEqual([
    "new, first reached about 4 seconds after you started watching",
    "3 more requests since you started watching",
  ]);
  expect([newMark, grewMark].map(mark => mark.getAttribute("aria-hidden"))).toEqual(["true", "true"]);
});

describe("X-ray in site information", () => {
  it("shows the page's scripts by layer, counted from the same moment as its other sites", async () => {
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 50, complete: true, origins: [o("https://securepubads.g.doubleclick.net", 2)] });
    network.mockResolvedValue({ next: 3, complete: true, entries: [
      { seq: 1, url: "https://ads.old/x.js", type: "script", ts: 10, bytes: 10 },
      { seq: 2, url: "https://news.test/app.js", type: "script", ts: 60, bytes: 2048 },
      { seq: 3, url: "https://securepubads.g.doubleclick.net/t.js", type: "script", ts: 70, bytes: 6144 },
    ] });
    await show();
    expect(network).toHaveBeenCalledWith("wv_1", { limit: 500 });
    expect([...root.querySelectorAll(".xray-layer")].map((li) => li.textContent)).toEqual(["This site · 1 script · 2 kB", "Ads · 1 script · 6 kBdoubleclick.net"]);
    expect(root.textContent).not.toContain("ads.old");
  });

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
  it("keeps the outlines on in this tab after the panel closes, on a press, until unticked", async () => {
    origins.mockResolvedValue({ top: "https://news.test", origins: [o("https://cdn.example", 3)], other: 0, since: 1, complete: true });
    xrayKept.value = new Set();
    await act(async () => { render(h(XraySection, { wvId: "wv_1", tabId: "t1", storageTab: null }), root); }); await settle();
    const box = () => found(root.querySelector<HTMLInputElement>(".xray-keep input[type=checkbox]"));
    const btn = () => found([...root.querySelectorAll("button")].find((b) => b.textContent === "Show on the page"));
    expect(root.textContent).toContain("Keep on in this tab");
    expect(box().checked).toBe(false);
    expect(overlay, "nothing drawn until a press").not.toHaveBeenCalled();
    await act(async () => { box().click(); }); await settle();
    expect(overlay).toHaveBeenLastCalledWith("wv_1", { xray: true });
    expect(xrayKept.value.has("t1")).toBe(true);
    expect(btn().getAttribute("aria-pressed")).toBe("true");
    overlay.mockClear();
    await act(async () => { render(null, root); });
    expect(overlay, "closing the panel leaves kept outlines").not.toHaveBeenCalled();
    // Opened again: the box and the button say so, and unticking takes the outlines away.
    await act(async () => { render(h(XraySection, { wvId: "wv_1", tabId: "t1", storageTab: null }), root); }); await settle();
    expect(box().checked).toBe(true);
    expect(btn().getAttribute("aria-pressed")).toBe("true");
    await act(async () => { box().click(); }); await settle();
    expect(overlay).toHaveBeenLastCalledWith("wv_1", { xray: false });
    expect(xrayKept.value.has("t1")).toBe(false);
    expect(btn().getAttribute("aria-pressed")).toBe("false");
  });
  it("stops keeping when Show on the page is pressed off, and keeps nothing when the page can't draw", async () => {
    origins.mockResolvedValue({ top: "https://news.test", origins: [o("https://cdn.example", 3)], other: 0, since: 1, complete: true });
    xrayKept.value = new Set(["t1"]);
    await act(async () => { render(h(XraySection, { wvId: "wv_1", tabId: "t1", storageTab: null }), root); }); await settle();
    await act(async () => { found([...root.querySelectorAll("button")].find((b) => b.textContent === "Show on the page")).click(); }); await settle();
    expect(overlay).toHaveBeenLastCalledWith("wv_1", { xray: false });
    expect(xrayKept.value.has("t1")).toBe(false);
    overlay.mockRejectedValue({ code: "unsupported" });
    await act(async () => { found(root.querySelector<HTMLInputElement>(".xray-keep input[type=checkbox]")).click(); }); await settle();
    expect(xrayKept.value.has("t1")).toBe(false);
    expect(root.textContent).toContain("can't show outlines");
  });
  it("offers no keep-on box in an Agent tab", async () => {
    origins.mockResolvedValue({ top: "https://news.test", origins: [o("https://cdn.example", 3)], other: 0, since: 1, complete: true });
    await act(async () => { render(h(XraySection, { wvId: "wv_1", tabId: "t1", agentTab: true, storageTab: null }), root); }); await settle();
    expect(root.textContent).toContain("Show on the page");
    expect(root.querySelector(".xray-keep")).toBeNull();
  });
  it("says so when the page can't draw the outlines", async () => {
    origins.mockResolvedValue({ top: "https://news.test", origins: [o("https://cdn.example", 3)], other: 0, since: 1, complete: true });
    overlay.mockRejectedValue({ code: "unsupported" });
    await show();
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Show on the page")!.click(); }); await settle();
    expect(root.textContent).toContain("can't show outlines");
  });

  it("says what this device keeps for the page's sites, as counts per site, the page's own first", async () => {
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://px.ads.test", 3)] });
    stored.mockResolvedValue({
      top: "https://www.news.test",
      cookies: { count: 5, session: 1, longestDays: 400, otherDomains: 0, domains: [
        { domain: "www.news.test", count: 1, session: 1, longestDays: 0, own: true },
        { domain: "news.test", count: 1, session: 0, longestDays: 30, own: true },
        { domain: "ads.test", count: 3, session: 0, longestDays: 400, own: false },
      ] },
      data: { otherDomains: 0, sites: [{ domain: "news.test", own: true, kinds: ["databases", "httpCache"], bytes: 2048 }] },
      local: { keys: 4, bytes: 3 * 1024 * 1024 + 300 * 1024 },
      session: null,
    });
    await show();
    expect(stored).toHaveBeenCalledWith("wv_1");
    const part = root.querySelector(".xray-stored")?.textContent ?? "";
    expect(part).toContain("5 cookies, the longest lasts about 13 months");
    expect(part).toContain("3.3 MB in this site's storage (4 entries)");
    expect([...root.querySelectorAll(".xray-cookies li")].map((li) => li.textContent)).toEqual(["news.test (this site) · lasts 30 days2", "ads.test · lasts about 13 months3"]);
    expect([...root.querySelectorAll(".xray-data li")].map((li) => li.textContent)).toEqual(["news.test (this site): databases and cached files, 2 kB"]);
  });

  it("says so when the engine can't tell what is kept", async () => {
    origins.mockResolvedValue({ top: "https://a.test", other: 0, since: 1, complete: true, origins: [] });
    stored.mockRejectedValue({ code: "unsupported" });
    await show();
    expect(root.querySelector(".xray-stored")?.textContent).toContain("This page's engine can't show this.");
  });

  it("cuts another site for this page's site, and lists cut sites with Uncut even when they send nothing now", async () => {
    cutState.page = "news.test"; cutState.sites = ["px.test"]; cutState.calls = [];
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://ads.test", 2)] });
    await show();
    const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
    await act(async () => { button("Cut")?.click(); });
    expect(cutState.calls).toEqual([["wv_1", "ads.test", true]]);
    expect(root.querySelector(".xray-cut")?.textContent).toContain("Cut on news.test");
    expect(root.querySelector(".xray-cut")?.textContent).toContain("px.test");
    await act(async () => { button("Uncut")?.click(); });
    expect(cutState.calls.at(-1)).toEqual(["wv_1", "px.test", false]);
    cutState.page = ""; cutState.sites = [];
  });

  it("folds a company's sites into one row; its Cut cuts them all at once, and Sites opens them to cut one", async () => {
    cutState.page = "news.test"; cutState.sites = ["googletagmanager.com"]; cutState.calls = [];
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [
      o("https://stats.g.doubleclick.net", 4, ["image"]), o("https://www.google-analytics.com", 3), o("https://www.googletagmanager.com", 1), o("https://px.ads.test", 2),
    ] });
    await show();
    const top = () => [...root.querySelectorAll(".xray-list > li")];
    expect(top().map((li) => li.querySelector("span")?.textContent)).toEqual([
      "Google · ads, analytics and more, 3 sites", "ads.test · scripts",
    ]);
    expect(root.textContent).toContain("4 other sites, 10 requests");
    expect(root.textContent).toContain("From 1 company Mini knows, and 1 other site.");
    const google = top()[0];
    const btn = (el: Element, label: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === label);
    expect(btn(google, "Cut")?.getAttribute("title")).toBe("Pages of news.test load nothing more from doubleclick.net, google-analytics.com and googletagmanager.com.");
    await act(async () => { btn(google, "Cut")?.click(); });
    expect(cutState.calls, "only the sites not cut already").toEqual([["wv_1", "doubleclick.net", true], ["wv_1", "google-analytics.com", true]]);
    cutState.calls = [];
    expect(btn(google, "Sites")?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { btn(google, "Sites")?.click(); });
    const inner = [...google.querySelectorAll(".xray-sites li")];
    expect(inner.map((li) => li.firstElementChild?.textContent)).toEqual(["doubleclick.net · images", "google-analytics.com · scripts", "googletagmanager.com · scripts"]);
    expect(btn(inner[2], "Cut"), "a cut site has no Cut").toBeUndefined();
    await act(async () => { btn(inner[1], "Cut")?.click(); });
    expect(cutState.calls).toEqual([["wv_1", "google-analytics.com", true]]);
    expect(root.querySelector(".xray-cut")?.textContent).toContain("googletagmanager.com · Google, a tag manager");
    cutState.page = ""; cutState.sites = []; cutState.calls = [];
  });

  it("marks the page's own company and warns that cutting it may break the page", async () => {
    cutState.page = "youtube.com"; cutState.sites = [];
    origins.mockResolvedValue({ top: "https://www.youtube.com", other: 0, since: 1, complete: true, origins: [o("https://i.ytimg.com", 40, ["image"]), o("https://ads.test", 1)] });
    await show();
    const top = [...root.querySelectorAll(".xray-list > li")];
    expect(top.map((li) => li.querySelector("span")?.textContent)).toEqual(["ads.test · scripts", "Google · video, same owner as this site"]);
    expect(top[1].textContent).toContain("ytimg.com");
    expect([...top[1].querySelectorAll("button")].find((b) => b.textContent === "Cut")?.getAttribute("title")).toContain("Google also runs youtube.com, so this may break the page.");
    cutState.page = "";
  });

  it("pauses the cuts for this site on a press, keeping the list, then resumes them; Reload reloads this page", async () => {
    cutState.page = "news.test"; cutState.sites = ["ads.test", "px.test"]; cutState.paused = false; cutState.pauses = []; cutState.reloads = [];
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [] });
    await show();
    const part = () => root.querySelector(".xray-cut") as HTMLElement;
    const btn = (label: string) => [...part().querySelectorAll("button")].find((b) => b.textContent === label);
    expect(part().textContent).toContain("Cut on news.test");
    expect(part().textContent).toContain(cutNote("news.test", false, false));
    expect(btn("Resume cuts")).toBeUndefined();
    await act(async () => { btn("Pause cuts")?.click(); });
    expect(cutState.pauses).toEqual([["wv_1", true]]);
    await act(async () => { btn("Reload")?.click(); });
    expect(cutState.reloads).toEqual(["wv_1"]);

    cutState.paused = true;
    render(null, root);
    await show();
    expect(part().classList.contains("paused")).toBe(true);
    expect(part().textContent).toContain("Cut on news.test, paused");
    expect(part().textContent).toContain("Paused: pages of news.test load from these sites again. The list stays for when you resume.");
    expect([...part().querySelectorAll("li")].map((li) => li.firstElementChild?.textContent), "the list stays, with Uncut").toEqual(["ads.test", "px.test"]);
    expect(btn("Pause cuts")).toBeUndefined();
    await act(async () => { btn("Resume cuts")?.click(); });
    expect(cutState.pauses.at(-1)).toEqual(["wv_1", false]);

    cutState.pausedOutside = true;
    render(null, root);
    await show();
    expect(btn("Resume cuts"), "a private tab can't resume a pause saved from a regular tab").toBeUndefined();
    expect(part().textContent).toContain("Resume from a regular tab.");
    expect(btn("Reload")).toBeDefined();
    cutState.page = ""; cutState.sites = []; cutState.paused = false; cutState.pausedOutside = false;
  });

  it("cuts a cut site on every site on a press, lists those with their own Uncut, and says which this company's pages spare", async () => {
    cutState.page = "news.test"; cutState.sites = ["px.test"]; cutState.everywhere = ["doubleclick.net"]; cutState.every = []; cutState.calls = [];
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://doubleclick.net", 4), o("https://ads.test", 2)] });
    await show();
    const part = () => root.querySelector(".xray-cut") as HTMLElement;
    const inPart = (label: string) => [...part().querySelectorAll("button")].filter((b) => b.textContent === label);
    expect(rows().find((r) => r?.startsWith("Google")), "a site cut on every site offers no Cut in the list above").not.toContain("Cut");
    expect(part().querySelector(".xray-everywhere")?.textContent).toContain("doubleclick.net · Google, ads");
    expect(part().textContent).toContain("Cut on every site");
    expect(inPart("Cut everywhere"), "only this site's own cuts can be cut everywhere").toHaveLength(1);
    expect(inPart("Cut everywhere")[0].title).toBe("Cut px.test on every site, not just news.test");
    await act(async () => { inPart("Cut everywhere")[0].click(); });
    expect(cutState.every).toEqual([["wv_1", "px.test", true]]);
    expect(cutState.calls, "nothing else changes").toEqual([]);
    await act(async () => { ([...part().querySelectorAll<HTMLButtonElement>(".xray-everywhere button")].find((b) => b.textContent === "Uncut") as HTMLButtonElement).click(); });
    expect(cutState.every.at(-1)).toEqual(["wv_1", "doubleclick.net", false]);

    render(null, root);
    cutState.isPrivate = true; cutState.everywhereOutside = ["doubleclick.net"];
    await show();
    expect([...part().querySelectorAll(".xray-everywhere button")].map((b) => b.textContent), "a private tab can't lift a saved one").toEqual(["Let through here"]);
    expect(part().querySelector(".xray-everywhere")?.textContent).toContain("Uncut from a regular tab");
    expect(inPart("Cut everywhere")[0].title).toBe("Cut px.test on every site in private tabs, until the Browser closes");

    render(null, root);
    cutState.page = "youtube.com"; cutState.sites = []; cutState.everywhere = []; cutState.everywhereOutside = []; cutState.isPrivate = false; cutState.spared = ["doubleclick.net"];
    await show();
    expect(part().textContent).toContain("doubleclick.net isn't cut here: Google runs it and youtube.com.");
    expect(inPart("Pause cuts"), "nothing is cut here, so nothing to pause").toHaveLength(0);
    expect(sparedNote("youtube.com", ["doubleclick.net", "google-analytics.com"])).toBe("doubleclick.net and google-analytics.com aren't cut here: Google runs them and youtube.com.");
    expect(sparedNote("news.test", [])).toBe("");
    cutState.page = ""; cutState.spared = [];
  });

  it("lets a site cut on every site through on this site on a press, lists it with Cut here again, and keeps Reload", async () => {
    cutState.page = "news.test"; cutState.sites = []; cutState.everywhere = ["doubleclick.net", "px.test"]; cutState.letThrough = []; cutState.lets = []; cutState.every = []; cutState.calls = [];
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [] });
    await show();
    const part = () => root.querySelector(".xray-cut") as HTMLElement;
    const let_ = () => [...part().querySelectorAll<HTMLButtonElement>(".xray-everywhere button")].filter((b) => b.textContent === "Let through here");
    expect(let_(), "each site cut on every site can be let through here").toHaveLength(2);
    expect(let_()[1].title).toBe("Let pages of news.test load from px.test. It stays cut on every other site.");
    await act(async () => { let_()[1].click(); });
    expect(cutState.lets).toEqual([["wv_1", "px.test", true]]);
    expect(cutState.every, "the every-site cut is untouched").toEqual([]);
    expect(part().querySelector(".xray-let"), "nothing is listed until the state says so").toBeNull();

    render(null, root);
    cutState.everywhere = ["doubleclick.net"]; cutState.letThrough = ["px.test"];
    await show();
    const list = part().querySelector(".xray-let") as HTMLElement;
    expect(list.getAttribute("aria-label")).toBe("Let through on news.test");
    expect(part().textContent).toContain("Let through on news.test");
    expect(part().textContent).toContain(letThroughNote("news.test"));
    await act(async () => { ([...list.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Cut here again") as HTMLButtonElement).click(); });
    expect(cutState.lets.at(-1)).toEqual(["wv_1", "px.test", false]);

    render(null, root);
    cutState.everywhere = []; cutState.isPrivate = true; cutState.letThroughOutside = ["px.test"];
    await show();
    expect(part().querySelector(".xray-let button"), "a private tab can't cut again what a regular tab let through").toBeNull();
    expect(part().querySelector(".xray-let")?.textContent).toContain("Cut again from a regular tab");
    const btns = [...part().querySelectorAll("button")].map((b) => b.textContent);
    expect(btns, "nothing is cut here, so no pause, but Reload stays").toEqual(["Reload"]);
    expect(letThroughNote("shop.test")).toBe("Pages of shop.test load from these sites, which stay cut on every other site. Reload to see this page with them.");
    cutState.page = ""; cutState.letThrough = []; cutState.letThroughOutside = []; cutState.isPrivate = false;
  });
  it("cuts the trackers Mini knows on this site in one press, lists them on Which, and undoes exactly that press", async () => {
    cutState.page = "news.test"; cutState.sites = ["criteo.com"]; cutState.everywhere = []; cutState.letThrough = []; cutState.calls = []; cutState.reloads = []; cutState.paused = false;
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://doubleclick.net", 9), o("https://hotjar.com", 3), o("https://criteo.com", 2), o("https://fonts.gstatic.com", 8), o("https://ads.test", 4)] });
    await show();
    const part = () => root.querySelector(".xray-trackers") as HTMLElement | null;
    const btn = (label: string) => [...(part()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === label);
    expect(part()?.textContent, "a site already cut here is left out").toContain("Mini knows 2 of these sites as ads or session recording.");
    expect(cutState.calls, "nothing is cut before the press").toEqual([]);
    await act(async () => { btn("Which")?.click(); });
    expect([...(part() as HTMLElement).querySelectorAll("li")].map((li) => li.textContent)).toEqual(["doubleclick.net · Google, ads", "hotjar.com · Hotjar, session recording"]);
    expect(btn("Cut these 2")?.title).toBe("Pages of news.test load nothing more from doubleclick.net and hotjar.com.");
    await act(async () => { btn("Cut these 2")?.click(); });
    expect(cutState.calls).toEqual([["wv_1", "doubleclick.net", true], ["wv_1", "hotjar.com", true]]);

    // The state now says they are cut here, and the saved list changes, as setCuts does.
    cutState.sites = ["criteo.com", "doubleclick.net", "hotjar.com"]; cutState.calls = [];
    const { cuts } = await import("../xrayCuts");
    await act(async () => { cuts.value = { "news.test": cutState.sites }; });
    expect(part()?.textContent).toContain("Cut 2 sites on news.test. Reload to see this page without them.");
    await act(async () => { btn("Reload")?.click(); });
    expect(cutState.reloads).toEqual(["wv_1"]);
    await act(async () => { btn("Undo")?.click(); });
    expect(cutState.calls, "Undo lifts only what the press cut, not criteo.com").toEqual([["wv_1", "doubleclick.net", false], ["wv_1", "hotjar.com", false]]);
    cutState.page = ""; cutState.sites = []; cutState.calls = []; cutState.reloads = [];
  });

  it("offers no tracker cut while this site's cuts are paused, on the page's own company, or with nothing known", async () => {
    cutState.page = "news.test"; cutState.sites = ["px.test"]; cutState.paused = true;
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://doubleclick.net", 9)] });
    await show();
    expect(root.querySelector(".xray-trackers")).toBeNull();
    render(null, root);
    cutState.paused = false; cutState.page = "youtube.com"; cutState.sites = [];
    origins.mockResolvedValue({ top: "https://www.youtube.com", other: 0, since: 1, complete: true, origins: [o("https://doubleclick.net", 9), o("https://ads.test", 2)] });
    await show();
    expect(root.querySelector(".xray-trackers"), "Google runs youtube.com").toBeNull();
    cutState.page = "";
  });
  it("cuts the trackers Mini knows on every site in one press, and Undo lifts exactly those on every site", async () => {
    cutState.page = "news.test"; cutState.sites = []; cutState.everywhere = ["criteo.com"]; cutState.letThrough = []; cutState.calls = []; cutState.everySites = []; cutState.reloads = []; cutState.paused = false; cutState.isPrivate = false;
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://doubleclick.net", 9), o("https://hotjar.com", 3), o("https://criteo.com", 2), o("https://fonts.gstatic.com", 8)] });
    await show();
    const part = () => root.querySelector(".xray-trackers") as HTMLElement | null;
    const btn = (label: string) => [...(part()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === label);
    expect(part()?.textContent, "a site already cut on every site is left out").toContain("Mini knows 2 of these sites as ads or session recording.");
    expect(part()?.textContent).toContain("From Mini's own list, on news.test or on every site.");
    expect(btn("Cut everywhere")?.title).toBe("Pages of every site load nothing more from doubleclick.net and hotjar.com, except pages the same company runs.");
    expect(cutState.everySites, "nothing is cut before the press").toEqual([]);
    await act(async () => { btn("Cut everywhere")?.click(); });
    expect(cutState.everySites).toEqual([["wv_1", ["doubleclick.net", "hotjar.com"], true]]);
    expect(cutState.calls, "not cut on this site only").toEqual([]);

    // The state now says they are cut on every site, as setEverywhereSites does; the person then lets hotjar.com through here.
    cutState.everywhere = ["criteo.com", "doubleclick.net"]; cutState.letThrough = ["hotjar.com"]; cutState.everySites = [];
    const { everywhere } = await import("../xrayCuts");
    await act(async () => { everywhere.value = ["criteo.com", "doubleclick.net", "hotjar.com"]; });
    expect(part()?.textContent).toContain("Cut 1 site on every site. Reload to see this page without it.");
    expect(btn("Undo")?.title).toBe("Let every site load from it again");
    await act(async () => { btn("Undo")?.click(); });
    expect(cutState.everySites, "Undo lifts only what the press cut and still holds here, not criteo.com").toEqual([["wv_1", ["doubleclick.net"], false]]);
    cutState.page = ""; cutState.everywhere = []; cutState.letThrough = []; cutState.everySites = []; cutState.reloads = [];
  });

  it("says a tracker cut on every site from a private tab holds in private tabs only", async () => {
    cutState.page = "news.test"; cutState.sites = []; cutState.everywhere = []; cutState.letThrough = []; cutState.everySites = []; cutState.paused = false; cutState.isPrivate = true;
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://hotjar.com", 3)] });
    await show();
    const btn = [...root.querySelectorAll<HTMLButtonElement>(".xray-trackers button")].find((b) => b.textContent === "Cut everywhere");
    expect(btn?.title).toBe("Pages in private tabs load nothing more from hotjar.com, until the Browser closes, except pages the same company runs.");
    await act(async () => { btn?.click(); });
    cutState.everywhere = ["hotjar.com"];
    const { privateEverywhere } = await import("../xrayCuts");
    await act(async () => { privateEverywhere.value = ["hotjar.com"]; });
    expect(root.querySelector(".xray-trackers")?.textContent).toContain("Cut 1 site on every site in private tabs.");
    cutState.page = ""; cutState.everywhere = []; cutState.everySites = []; cutState.isPrivate = false;
  });
  it("says how many requests to the cut sites didn't go through on this page, per cut site, and nothing while paused", async () => {
    cutState.page = "news.test"; cutState.sites = ["px.test"]; cutState.everywhere = ["doubleclick.net"]; cutState.paused = false; cutState.noted = []; cutState.calls = [];
    const r = { top: "https://news.test", other: 0, since: 1, complete: true, origins: [{ origin: "https://ad.doubleclick.net", count: 6, failed: 6, kinds: ["script"] }, { origin: "https://px.test", count: 2, failed: 2, kinds: ["image"] }, { origin: "https://cdn.example", count: 5, failed: 1, kinds: ["image"] }] };
    origins.mockResolvedValue(r);
    await show();
    const part = () => root.querySelector(".xray-cut") as HTMLElement;
    expect(part().querySelector(".xray-stopped")?.textContent).toBe("8 requests to cut sites didn't go through on this page, 6 of them to sites Mini knows as trackers.");
    expect([...part().querySelectorAll(".xray-stopped-n")].map((n) => [n.textContent, n.getAttribute("title")])).toEqual([["2", "2 requests to px.test didn't go through on this page"], ["6", "6 requests to doubleclick.net didn't go through on this page"]]);
    expect(cutState.noted, "the same counts go to the address field's mark").toEqual([["wv_1", r]]);
    expect(cutState.calls, "nothing is cut or lifted by reading").toEqual([]);

    cutState.paused = true;
    render(null, root);
    await show();
    expect(part().querySelector(".xray-stopped"), "paused: the page is told to block nothing").toBeNull();
    expect(part().querySelector(".xray-stopped-n")).toBeNull();
    cutState.page = ""; cutState.sites = []; cutState.everywhere = []; cutState.paused = false;
  });

  it("gives each other sites' layer a Cut on this site, through the same cut path, but not while cuts are paused", async () => {
    cutState.page = "news.test"; cutState.sites = ["px.test"]; cutState.everywhere = []; cutState.letThrough = []; cutState.paused = false; cutState.calls = []; cutState.reloads = [];
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 50, complete: true, origins: [o("https://securepubads.g.doubleclick.net", 1)] });
    network.mockResolvedValue({ next: 3, complete: true, entries: [
      { seq: 1, url: "https://news.test/app.js", type: "script", ts: 60, bytes: 2048 },
      { seq: 2, url: "https://securepubads.g.doubleclick.net/t.js", type: "script", ts: 70, bytes: 6144 },
      { seq: 3, url: "https://px.test/p.js", type: "script", ts: 80, bytes: 100 },
    ] });
    await show();
    expect(cutState.calls).toEqual([]);
    const ads = root.querySelector(".xray-layer-ads") as HTMLElement;
    const cut = [...ads.querySelectorAll("button")].find((b) => b.textContent === "Cut") as HTMLButtonElement;
    expect(root.querySelector(".xray-layer-unknown .xray-layer-cut")?.textContent).toBe("Cut on news.test");
    await act(async () => { cut.click(); });
    expect(cutState.calls).toEqual([["wv_1", "doubleclick.net", true]]);
    cutState.paused = true;
    render(null, root);
    await show();
    expect(root.querySelector(".xray-layer-ads")).not.toBeNull();
    expect([...root.querySelectorAll(".xray-layer button")].map((b) => b.textContent)).not.toContain("Cut");
    cutState.page = ""; cutState.sites = []; cutState.paused = false; cutState.calls = [];
  });

  it("draws the sites as threads on Threads, in place of the list, each with a Cut through the same path, none while paused", async () => {
    cutState.page = "news.test"; cutState.sites = []; cutState.everywhere = []; cutState.letThrough = []; cutState.paused = false; cutState.calls = [];
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://stats.g.doubleclick.net", 4), o("https://px.ads.test", 2)] });
    await show();
    const toggle = [...root.querySelectorAll("button")].find((b) => b.textContent === "Threads") as HTMLButtonElement;
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(root.querySelector(".xray-threads")).toBeNull();
    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".xray-list")).toBeNull();
    expect(root.querySelector(".xray-threads")?.textContent).toContain("Threads to 1 company and 1 other site.");
    expect(cutState.calls).toEqual([]);
    const google = root.querySelector(".xray-thread") as HTMLElement;
    await act(async () => { ([...google.querySelectorAll("button")].find((b) => b.textContent === "Cut") as HTMLButtonElement).click(); });
    expect(cutState.calls).toEqual([["wv_1", "doubleclick.net", true]]);
    cutState.paused = true; cutState.sites = ["doubleclick.net"];
    render(null, root);
    await show();
    expect(root.querySelector(".xray-threads"), "the choice lasts while the Browser is open").not.toBeNull();
    expect([...root.querySelectorAll(".xray-thread button")]).toHaveLength(0);
    xrayThreadsOn.value = false;
    cutState.page = ""; cutState.sites = []; cutState.paused = false; cutState.calls = [];
  });

  it("widens a thread's cut to every site through the every-site path on a second press, and never offers to lift one cut from a regular tab", async () => {
    cutState.page = "news.test"; cutState.sites = []; cutState.everywhere = []; cutState.everywhereOutside = []; cutState.letThrough = []; cutState.paused = false; cutState.calls = []; cutState.widens = [];
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://stats.g.doubleclick.net", 4), o("https://px.ads.test", 2)] });
    xrayThreadsOn.value = true;
    await show();
    const google = root.querySelector(".xray-thread") as HTMLElement;
    await act(async () => { ([...google.querySelectorAll("button")].find((b) => b.textContent === "Cut") as HTMLButtonElement).click(); });
    expect(cutState.calls).toEqual([["wv_1", "doubleclick.net", true]]);
    expect(cutState.widens, "the first press cuts here only").toEqual([]);
    cutState.sites = ["doubleclick.net"];
    // The panel follows the cut lists' signals; a new list stands in for the cut the press made.
    await act(async () => { mocked.cuts.value = { "news.test": ["doubleclick.net"] }; });
    const widen = [...root.querySelectorAll(".xray-threads-done button")].find((b) => b.textContent === "Cut everywhere") as HTMLButtonElement;
    await act(async () => { widen.click(); });
    expect(cutState.widens).toEqual([["wv_1", ["doubleclick.net"], true]]);
    // Cut on every site from a regular tab while this one is private: this tab can't lift it, so its Undo isn't offered.
    cutState.sites = []; cutState.everywhere = ["doubleclick.net"]; cutState.everywhereOutside = ["doubleclick.net"]; cutState.isPrivate = true;
    await act(async () => { mocked.everywhere.value = ["doubleclick.net"]; });
    expect(root.querySelector(".xray-threads-done")).toBeNull();
    xrayThreadsOn.value = false;
    cutState.page = ""; cutState.everywhere = []; cutState.everywhereOutside = []; cutState.isPrivate = false; cutState.calls = []; cutState.widens = [];
    mocked.cuts.value = {}; mocked.everywhere.value = [];
  });

  it("lists cuts kept for other sites from this page, and lifts one only on the person's press, with Undo", async () => {
    cutState.page = "news.test"; cutState.onOther = [];
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [] });
    await act(async () => { mocked.cuts.value = { "news.test": ["ads.test"], "shop.test": ["px.test", "ads.test"] }; mocked.everywhere.value = ["doubleclick.net"]; });
    await show();
    const open = found([...root.querySelectorAll(".xray-allcuts button")].find((b) => b.textContent === "Cuts on other sites, 2")) as HTMLButtonElement;
    expect(root.querySelector(".xray-allcuts-sites"), "closed until pressed").toBeNull();
    await act(async () => { open.click(); });
    expect([...root.querySelectorAll(".xray-allcuts-sites li")].map((li) => li.textContent)).toEqual(["shop.test · 2 sites cut: px.test and ads.testUncut all"]);
    expect([...root.querySelectorAll(".xray-allcuts-everywhere li")].map((li) => li.textContent)).toEqual(["doubleclick.netUncut"]);
    expect(cutState.onOther, "opening the list changes nothing").toEqual([]);
    await act(async () => { (found([...root.querySelectorAll(".xray-allcuts-sites button")].find((b) => b.textContent === "Uncut all")) as HTMLButtonElement).click(); });
    expect(cutState.onOther).toEqual([["cuts", "shop.test", ["px.test", "ads.test"], false, false]]);
    expect(root.querySelector(".xray-allcuts-done")?.textContent).toContain("Uncut 2 sites on shop.test.");
    await act(async () => { (found(root.querySelector(".xray-allcuts-done button")) as HTMLButtonElement).click(); });
    expect(cutState.onOther[1]).toEqual(["cuts", "shop.test", ["px.test", "ads.test"], true, false]);
    await act(async () => { (found([...root.querySelectorAll(".xray-allcuts-everywhere button")].find((b) => b.textContent === "Uncut")) as HTMLButtonElement).click(); });
    expect(cutState.onOther[2]).toEqual(["lift", "doubleclick.net", [], false, false]);
    cutState.page = ""; cutState.onOther = [];
    mocked.cuts.value = {}; mocked.everywhere.value = [];
  });

  it("copies what the panel shows as a report, on the person's press only, with sites and counts but no address", async () => {
    copied.texts.length = 0; copied.ok = true;
    cutState.page = "news.test"; cutState.sites = ["doubleclick.net"];
    origins.mockResolvedValue({ top: "https://news.test/story?id=7", other: 0, since: 50, complete: true, origins: [o("https://securepubads.g.doubleclick.net", 2, ["script"]), o("https://cdn.other.test", 3, ["image"])] });
    network.mockResolvedValue({ next: 2, complete: true, entries: [{ seq: 1, url: "https://news.test/app.js?u=me", type: "script", ts: 60, bytes: 2048 }] });
    stored.mockResolvedValue({ top: "https://news.test", cookies: { count: 1, session: 0, longestDays: 10, otherDomains: 0, domains: [{ domain: "news.test", count: 1, session: 0, longestDays: 10, own: true }] }, local: null, session: null });
    try {
      await show();
      expect(copied.texts).toEqual([]);
      const btn = found([...root.querySelectorAll("button")].find((b) => b.textContent === "Copy report"));
      await act(async () => { btn.click(); });
      await settle();
      expect(copied.texts).toHaveLength(1);
      const text = copied.texts[0];
      expect(text).toMatch(/^X-ray of news\.test, /);
      expect(text).toContain("- other.test: images, 3 requests");
      expect(text).toContain("- This site: 1 script · 2 kB");
      expect(text).toContain("Cut here: doubleclick.net (Google, ads)");
      expect(text).toContain("- news.test (this site): 1 cookie, the longest lasts 10 days");
      expect(text).not.toContain("id=7");
      expect(text).not.toContain("u=me");
      expect(root.textContent).toContain("Copied. The report has sites, counts and sizes only.");
      copied.ok = false;
      await act(async () => { btn.click(); });
      await settle();
      expect(root.textContent).toContain("Couldn't copy just now.");
    } finally { cutState.page = ""; cutState.sites = []; }
  });

  it("saves the same report as a text file named for the site and time, on the person's press only", async () => {
    copied.texts.length = 0; copied.ok = true; saved.files.length = 0; saved.ok = true;
    cutState.page = "news.test"; cutState.sites = ["doubleclick.net"];
    origins.mockResolvedValue({ top: "https://news.test/story?id=7", other: 0, since: 50, complete: true, origins: [o("https://securepubads.g.doubleclick.net", 2, ["script"]), o("https://cdn.other.test", 3, ["image"])] });
    try {
      await show();
      expect(saved.files, "opening the panel saves nothing").toEqual([]);
      const btn = found([...root.querySelectorAll("button")].find((b) => b.textContent === "Save report"));
      expect(btn.title).toContain("as a text file");
      expect(btn.title).not.toContain("private");
      await act(async () => { btn.click(); });
      expect(saved.files).toHaveLength(1);
      const [name, text] = saved.files[0];
      expect(name).toMatch(/^x-ray-news\.test-\d{4}-\d{2}-\d{2}-\d{4}\.txt$/);
      expect(text).toMatch(/^X-ray of news\.test, /);
      expect(text).toContain("- other.test: images, 3 requests");
      expect(text).toContain("Cut here: doubleclick.net (Google, ads)");
      expect(text).not.toContain("id=7");
      expect(copied.texts, "saving copies nothing").toEqual([]);
      expect(root.textContent).toContain(`Saving as ${name}. It has sites, counts and sizes only.`);
      await act(async () => { found([...root.querySelectorAll("button")].find((b) => b.textContent === "Copy report")).click(); });
      await settle();
      expect(copied.texts[0], "Copy report and Save report give the same text").toBe(text);
      saved.ok = false;
      await act(async () => { btn.click(); });
      expect(root.textContent).toContain("Couldn't save just now.");
    } finally { cutState.page = ""; cutState.sites = []; saved.ok = true; }
  });

  it("says in a private tab that a saved report outlasts the tab", async () => {
    cutState.page = "news.test"; cutState.isPrivate = true;
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://cdn.other.test", 3, ["image"])] });
    try {
      await show();
      const btn = found([...root.querySelectorAll("button")].find((b) => b.textContent === "Save report"));
      expect(btn.title).toContain("The file stays on this computer after private tabs close");
    } finally { cutState.page = ""; cutState.isPrivate = false; }
  });

  it("offers no report before the page's counts are read", async () => {
    origins.mockRejectedValue({ code: "unsupported" });
    await show();
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Copy report")).toBe(false);
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Save report")).toBe(false);
  });
});

describe("X-ray Watch in site information", () => {
  const watchBtn = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Watch");
  const clearBtn = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Clear");
  const tick = async (ms = 2000) => { await act(async () => { vi.advanceTimersByTime(ms); }); await settle(); };
  const read = (since: number, list: ReturnType<typeof o>[]) => ({ top: "https://news.test", other: 0, since, complete: true, origins: list });
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("reads nothing more until pressed, then marks new sites and busier ones, and stops on a second press", async () => {
    origins.mockResolvedValue(read(5, [o("https://ads.test", 3), o("https://cdn.test", 2)]));
    await show();
    await tick(10_000);
    expect(origins).toHaveBeenCalledTimes(1);
    expect(found(watchBtn()).getAttribute("aria-pressed")).toBe("false");
    await act(async () => { found(watchBtn()).click(); });
    expect(found(watchBtn()).getAttribute("aria-pressed")).toBe("true");
    expect(found(root.querySelector(".xray")).getAttribute("aria-live")).toBe("off");
    expect(root.textContent).toContain("Watching: nothing new since you started.");
    origins.mockResolvedValue(read(5, [o("https://ads.test", 9), o("https://chat.test", 2), o("https://cdn.test", 2)]));
    await tick();
    expect(origins).toHaveBeenCalledTimes(2);
    expect(root.textContent).toContain("Watching: 1 new site and 8 more requests since you started.");
    expect(rows()).toEqual(["ads.test · scripts+69", "cdn.test · scripts2", "chat.test · scriptsnew 0:022"]);
    expect(found(root.querySelector("[role=status]")).textContent).toBe("New since you started watching: chat.test.");
    expect(cutState.noted.at(-1)?.[0]).toBe("wv_1");
    await act(async () => { found(watchBtn()).click(); });
    expect(root.textContent).not.toContain("Watching:");
    expect(found(root.querySelector(".xray-watched")).textContent, "what it saw stays once it stops").toBe("Watched for 2 seconds: 1 new site and 8 more requests.");
    expect(rows(), "the marks stay with it").toEqual(["ads.test · scripts+69", "cdn.test · scripts2", "chat.test · scriptsnew 0:022"]);
    expect(found(root.querySelector(".xray")).getAttribute("aria-live")).toBe("polite");
    await tick(10_000);
    expect(origins).toHaveBeenCalledTimes(2);
    await act(async () => { found(clearBtn()).click(); });
    expect(root.querySelector(".xray-watched")).toBeNull();
    expect(root.querySelector(".xray-grew")).toBeNull();
    expect(root.querySelector(".xray-new")).toBeNull();
    expect(watchKept.value).toEqual({});
    expect(origins, "Clear reads nothing").toHaveBeenCalledTimes(2);
  });

  it("keeps what a watch saw when site information closes, shows it again for the same page, and drops it on a new load", async () => {
    origins.mockResolvedValue(read(5, [o("https://ads.test", 3)]));
    await act(async () => { render(h(XraySection, { wvId: "wv_1", tabId: "t1", storageTab: null }), root); });
    await settle();
    await act(async () => { found(watchBtn()).click(); });
    origins.mockResolvedValue(read(5, [o("https://ads.test", 4), o("https://chat.test", 1)]));
    await tick(4000);
    await act(async () => { render(null, root); });
    expect(Object.keys(watchKept.value)).toEqual(["t1"]);
    expect(found(watchKept.value.t1).wvId).toBe("wv_1");
    const calls = origins.mock.calls.length;
    await tick(10_000);
    expect(origins.mock.calls.length, "nothing reads after it closes").toBe(calls);
    await act(async () => { render(h(XraySection, { wvId: "wv_1", tabId: "t1", storageTab: null }), root); });
    await settle();
    expect(found(root.querySelector(".xray-watched")).textContent).toBe("Watched for 4 seconds: 1 new site and 2 more requests.");
    expect(found(watchBtn()).getAttribute("aria-pressed"), "kept, not watching").toBe("false");
    expect([...root.querySelectorAll(".xray-list .xray-new")].map((el) => el.textContent)).toEqual(["new 0:02"]);
    await act(async () => { render(null, root); });
    origins.mockResolvedValue(read(9, [o("https://ads.test", 1)]));
    await act(async () => { render(h(XraySection, { wvId: "wv_1", tabId: "t1", storageTab: null }), root); });
    await settle();
    expect(root.querySelector(".xray-watched"), "a new page load drops it").toBeNull();
    expect(watchKept.value).toEqual({});
  });

  it("keeps what it saw after ten minutes or a failed read, keeps nothing before the first read, and a new watch starts clean", async () => {
    origins.mockResolvedValue(read(5, [o("https://ads.test", 3)]));
    await show();
    await act(async () => { found(watchBtn()).click(); });
    await act(async () => { found(watchBtn()).click(); });
    expect(root.querySelector(".xray-watched"), "stopped before any read").toBeNull();
    expect(watchKept.value).toEqual({});
    await act(async () => { found(watchBtn()).click(); });
    origins.mockResolvedValue(read(5, [o("https://ads.test", 5)]));
    await tick();
    await tick(10 * 60_000);
    expect(root.textContent).toContain("Stopped watching after 10 minutes.");
    expect(found(root.querySelector(".xray-watched")).textContent).toBe("Watched for 10 minutes: 2 more requests.");
    await act(async () => { found(watchBtn()).click(); });
    expect(root.querySelector(".xray-watched"), "Watch again starts clean").toBeNull();
    expect(watchKept.value).toEqual({});
    expect(root.textContent).toContain("Watching: nothing new since you started.");
    origins.mockResolvedValue(read(5, [o("https://ads.test", 5), o("https://chat.test", 1)]));
    await tick();
    origins.mockRejectedValue(new Error("gone"));
    await tick();
    expect(root.textContent).toContain("Couldn't keep counting just now, so watching stopped.");
    expect(found(root.querySelector(".xray-watched")).textContent).toBe("Watched for 4 seconds: 1 new site and 1 more request.");
  });

  it("stops reading when site information closes", async () => {
    origins.mockResolvedValue(read(5, [o("https://ads.test", 3)]));
    await show();
    await act(async () => { found(watchBtn()).click(); });
    await tick();
    expect(origins).toHaveBeenCalledTimes(2);
    await act(async () => { render(null, root); });
    await tick(10_000);
    expect(origins).toHaveBeenCalledTimes(2);
  });

  it("ignores a Watch receipt from before a new load of the same view, then counts the new load", async () => {
    const paint = async (loading = false) => {
      await act(async () => { render(h(XraySection, { wvId: "wv_1", tabId: "t1", address: "https://news.test/a", loading, storageTab: null }), root); });
      await settle();
    };
    origins.mockResolvedValueOnce(read(5, [o("https://ads.test", 3)]));
    await paint();
    await act(async () => { found(watchBtn()).click(); });
    const noted = cutState.noted.length;
    let finish!: (result: ReturnType<typeof read>) => void;
    origins.mockReturnValueOnce(new Promise<ReturnType<typeof read>>(resolve => { finish = resolve; }));
    await tick();
    expect(origins).toHaveBeenCalledTimes(2);
    await paint(true);
    await paint(false);
    await act(() => finish(read(5, [o("https://ads.test", 13)])));
    await settle();
    expect(cutState.noted.slice(noted)).toEqual([]);
    expect(root.textContent).not.toContain("10 more requests");
    expect(found(watchBtn()).getAttribute("aria-pressed")).toBe("true");
    const fresh = read(9, [o("https://other.test", 1)]);
    origins.mockResolvedValueOnce(fresh);
    await tick();
    expect(cutState.noted.slice(noted)).toEqual([["wv_1", fresh]]);
    expect(root.textContent).toContain("This page loaded again, so the counts started over from here.");
    origins.mockResolvedValueOnce(read(9, [o("https://other.test", 4)]));
    await tick();
    expect(root.textContent).toContain("Watching: 3 more requests since you started.");
    expect(origins).toHaveBeenCalledTimes(4);
    expect(overlay).not.toHaveBeenCalled();
  });

  it("starts the comparison over when the page loads again", async () => {
    origins.mockResolvedValue(read(5, [o("https://ads.test", 3)]));
    await show();
    await act(async () => { found(watchBtn()).click(); });
    origins.mockResolvedValue(read(9, [o("https://other.test", 1)]));
    await tick();
    expect(root.textContent).toContain("This page loaded again, so the counts started over from here.");
    expect(root.textContent).toContain("Watching: nothing new since you started.");
    origins.mockResolvedValue(read(9, [o("https://other.test", 4)]));
    await tick();
    expect(root.textContent).toContain("Watching: 3 more requests since you started.");
  });

  it("stops and says so when a read fails or after ten minutes", async () => {
    origins.mockResolvedValue(read(5, [o("https://ads.test", 3)]));
    await show();
    await act(async () => { found(watchBtn()).click(); });
    origins.mockRejectedValue(new Error("gone"));
    await tick();
    expect(root.textContent).toContain("Couldn't keep counting just now, so watching stopped.");
    expect(found(watchBtn()).getAttribute("aria-pressed")).toBe("false");
    origins.mockResolvedValue(read(5, [o("https://ads.test", 3)]));
    await act(async () => { found(watchBtn()).click(); });
    expect(root.textContent).not.toContain("Couldn't keep counting");
    await tick(10 * 60_000);
    expect(root.textContent).toContain("Stopped watching after 10 minutes.");
    const calls = origins.mock.calls.length;
    await tick(10_000);
    expect(origins.mock.calls.length).toBe(calls);
  });

  it("isn't offered when the engine can't count", async () => {
    origins.mockRejectedValue({ code: "unsupported" });
    await show();
    expect(watchBtn()).toBeUndefined();
  });

  it("says when each new site turned up, on its row and its thread, starts over on a new load, and puts it in Copy report", async () => {
    copied.texts = [];
    origins.mockResolvedValue(read(5, [o("https://ads.test", 3)]));
    await show();
    await act(async () => { found(watchBtn()).click(); });
    await tick(4000);
    origins.mockResolvedValue(read(5, [o("https://ads.test", 3), o("https://chat.test", 1)]));
    await tick();
    origins.mockResolvedValue(read(5, [o("https://ads.test", 5), o("https://chat.test", 2), o("https://late.test", 1)]));
    await tick(4000);
    const fresh = [...root.querySelectorAll(".xray-list .xray-new")];
    expect(fresh.map((el) => el.textContent)).toEqual(["new 0:06", "new 0:08"]);
    expect(fresh[0].getAttribute("title")).toBe("First reached about 6 seconds after you started watching");
    await act(async () => { found([...root.querySelectorAll("button")].find((b) => b.textContent === "Copy report")).click(); });
    await settle();
    const text = found(copied.texts.at(-1));
    expect(text).toContain("Watching, for 10 seconds\n2 new sites and 5 more requests while watching.\nNew sites, in the order they turned up:\n- chat.test: about 6 seconds in, 2 requests\n- late.test: about 8 seconds in, 1 request\nMore requests to sites it had already reached:\n- ads.test: 2 more\n");
    xrayThreadsOn.value = true;
    try {
      await tick(0);
      expect([...root.querySelectorAll(".xray-thread .xray-new")].map((el) => el.textContent)).toEqual(["new 0:06", "new 0:08"]);
      expect(root.querySelectorAll('path[data-watch="new"]')).toHaveLength(2);
    } finally { xrayThreadsOn.value = false; }
    origins.mockResolvedValue(read(9, [o("https://ads.test", 1)]));
    await tick();
    origins.mockResolvedValue(read(9, [o("https://ads.test", 1), o("https://chat.test", 1)]));
    await tick();
    expect([...root.querySelectorAll(".xray-list .xray-new")].map((el) => el.textContent), "timed from the new load").toEqual(["new 0:02"]);
    await act(async () => { found(watchBtn()).click(); });
    await act(async () => { found([...root.querySelectorAll("button")].find((b) => b.textContent === "Copy report")).click(); });
    await settle();
    const after = found(copied.texts.at(-1));
    expect(after, "once it stops, the report says what it saw").not.toContain("Watching,");
    expect(after).toContain("Watched, for 2 seconds since the page loaded again, then stopped\n1 new site and 1 more request while watching.\nNew sites, in the order they turned up:\n- chat.test: about 2 seconds in, 1 request\n");
    await act(async () => { found(clearBtn()).click(); });
    await act(async () => { found([...root.querySelectorAll("button")].find((b) => b.textContent === "Copy report")).click(); });
    await settle();
    expect(found(copied.texts.at(-1)), "nothing of it after Clear").not.toContain("Watched");
  });
});

describe("X-ray, what your cut changed", () => {
  const KB = 1024;
  const open = async (props: Record<string, unknown>) => { await act(async () => { render(h(XraySection, { wvId: "wv_1", tabId: "t1", address: "https://news.test/a#top", storageTab: null, ...props }), root); }); await settle(); };
  const reopen = async (props: Record<string, unknown> = {}) => { await act(async () => { render(null, root); }); await open(props); };
  const first = () => {
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 50, complete: true, origins: [o("https://securepubads.g.doubleclick.net", 1)] });
    network.mockResolvedValue({ next: 2, complete: true, entries: [
      { seq: 1, url: "https://news.test/app.js", type: "script", ts: 60, bytes: 60 * KB },
      { seq: 2, url: "https://securepubads.g.doubleclick.net/t.js", type: "script", ts: 70, bytes: 300 * KB },
    ] });
  };
  const second = (since: number) => {
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since, complete: true, origins: [{ origin: "https://securepubads.g.doubleclick.net", count: 1, failed: 1, kinds: ["script"] }] });
    network.mockResolvedValue({ next: 4, complete: true, entries: [
      { seq: 3, url: "https://news.test/app.js", type: "script", ts: since + 10, bytes: 60 * KB },
      { seq: 4, url: "https://securepubads.g.doubleclick.net/t.js", type: "script", ts: since + 20, failed: true },
    ] });
  };
  beforeEach(() => { loadsBefore.value = {}; copied.texts = []; cutState.page = "news.test"; cutState.sites = []; cutState.everywhere = []; cutState.paused = false; });
  afterEach(() => { cutState.page = ""; cutState.sites = []; });

  it("compares the page's next load with the one before the cut, and the report says the same", async () => {
    first();
    await open({});
    expect(root.querySelector(".xray-saved"), "nothing to compare on the first load").toBeNull();
    cutState.sites = ["doubleclick.net"];
    second(200);
    await reopen();
    const box = found(root.querySelector(".xray-saved"));
    expect(box.textContent).toContain("What your cut changed");
    expect(found(box.querySelector(".xray-saved-line")).textContent).toBe("doubleclick.net sent 1 request, 300 kB on the load before your cut. This time it sent nothing. That's 300 kB less from them.");
    expect(found(box.querySelector(".xray-saved-whole")).textContent).toBe("Whole page: 2 requests, 360 kB before; 1 request, 60 kB now.");
    expect(box.textContent).not.toContain("t.js");
    expect(box.textContent).not.toContain("/a");
    await act(async () => { found([...root.querySelectorAll("button")].find((b) => b.textContent === "Copy report")).click(); });
    await settle();
    expect(found(copied.texts.at(-1))).toContain("What your cut changed\ndoubleclick.net sent 1 request, 300 kB on the load before your cut.");
  });

  it("compares nothing for a read taken while the page was loading, another page, or with no new cut", async () => {
    first();
    await open({});
    cutState.sites = ["doubleclick.net"];
    second(200);
    await reopen({ loading: true });
    expect(root.querySelector(".xray-saved"), "still loading").toBeNull();
    await reopen({ address: "https://news.test/b" });
    expect(root.querySelector(".xray-saved"), "another page").toBeNull();
    second(300);
    await reopen({ address: "https://news.test/b" });
    expect(root.querySelector(".xray-saved"), "same cuts as the load before").toBeNull();
  });
});

describe("X-ray, following a reload while site information stays open", () => {
  const KB = 1024;
  const props = (extra: Record<string, unknown> = {}) => ({ wvId: "wv_1", tabId: "t1", address: "https://news.test/a", storageTab: null, ...extra });
  const at = async (extra: Record<string, unknown> = {}) => { await act(async () => { render(h(XraySection, props(extra)), root); }); await settle(); };
  const button = (label: string) => found([...root.querySelectorAll("button")].find((b) => b.textContent === label));
  const refresh = () => root.querySelector(".xray-refresh")?.textContent ?? null;
  const firstLoad = () => {
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since: 50, complete: true, origins: [o("https://securepubads.g.doubleclick.net", 1)] });
    network.mockResolvedValue({ next: 2, complete: true, entries: [
      { seq: 1, url: "https://news.test/app.js", type: "script", ts: 60, bytes: 60 * KB },
      { seq: 2, url: "https://securepubads.g.doubleclick.net/t.js", type: "script", ts: 70, bytes: 300 * KB },
    ] });
  };
  const nextLoad = (since: number) => {
    origins.mockResolvedValue({ top: "https://news.test", other: 0, since, complete: true, origins: [{ origin: "https://securepubads.g.doubleclick.net", count: 1, failed: 1, kinds: ["script"] }] });
    network.mockResolvedValue({ next: 4, complete: true, entries: [
      { seq: 3, url: "https://news.test/app.js", type: "script", ts: since + 10, bytes: 60 * KB },
      { seq: 4, url: "https://securepubads.g.doubleclick.net/t.js", type: "script", ts: since + 20, failed: true },
    ] });
  };
  beforeEach(() => { loadsBefore.value = {}; xrayKept.value = new Set(); cutState.page = "news.test"; cutState.sites = []; cutState.everywhere = []; cutState.paused = false; cutState.reloads = []; });
  afterEach(() => { cutState.page = ""; cutState.sites = []; });

  it("reads the page again once the Reload after a cut finishes, and shows what the cut changed without closing", async () => {
    firstLoad();
    await at();
    expect(origins).toHaveBeenCalledTimes(1);
    expect(refresh()).toBeNull();
    cutState.sites = ["doubleclick.net"];
    nextLoad(200);
    await at({ loading: true });
    expect(refresh(), "says the figures will follow").toBe("The page is loading. These figures will update once it has loaded.");
    expect(origins, "nothing read mid-load").toHaveBeenCalledTimes(1);
    expect(root.querySelector(".xray-saved")).toBeNull();
    await at({ loading: false });
    expect(origins).toHaveBeenCalledTimes(2);
    expect(stored).toHaveBeenCalledTimes(2);
    expect(refresh()).toBe("Updated for the page's latest load.");
    const box = found(root.querySelector(".xray-saved"));
    expect(found(box.querySelector(".xray-saved-line")).textContent).toContain("doubleclick.net sent 1 request, 300 kB on the load before your cut. This time it sent nothing.");
    expect(root.textContent).toContain("1 request to a cut site didn't go through on this page");
    await at({ loading: false });
    expect(origins, "one read per finished load").toHaveBeenCalledTimes(2);
  });

  it("reads once more when it opened while the page was still loading", async () => {
    firstLoad();
    await at({ loading: true });
    expect(refresh()).toBe("The page is loading. These figures will update once it has loaded.");
    await at({ loading: false });
    expect(origins).toHaveBeenCalledTimes(2);
    expect(refresh()).toBe("Updated for the page's latest load.");
  });

  it("retires an in-flight counts receipt when another load begins on the same view", async () => {
    const counts = (since: number, count: number) => ({
      top: "https://news.test", other: 0, since, complete: true,
      origins: [o("https://fixture.invalid", count)],
    });
    const noted = cutState.noted.length;
    let finish!: (result: ReturnType<typeof counts>) => void;
    origins.mockReturnValueOnce(new Promise<ReturnType<typeof counts>>(resolve => { finish = resolve; }));
    await at();
    expect(origins).toHaveBeenCalledTimes(1);
    await at({ loading: true });
    await act(() => finish(counts(10, 9)));
    await settle();
    // The previous document's late counts may not create this load's address mark or panel figures.
    expect(cutState.noted.slice(noted)).toEqual([]);
    expect(root.textContent).not.toContain("1 other site, 9 requests");
    expect(origins).toHaveBeenCalledTimes(1);
    const fresh = counts(20, 3);
    origins.mockResolvedValueOnce(fresh);
    await at({ loading: false });
    expect(cutState.noted.slice(noted)).toEqual([["wv_1", fresh]]);
    expect(root.textContent).toContain("1 other site, 3 requests");
    expect(refresh()).toBe("Updated for the page's latest load.");
    expect(origins).toHaveBeenCalledTimes(2);
  });

  it("does not label earlier X-ray counts as updated during a later refresh", async () => {
    const counts = (since: number, count: number) => ({
      top: "https://reader.invalid", other: 0, since, complete: true,
      origins: [o("https://images.invalid", count, ["image"])],
    });
    const updated = "Updated for the page's latest load.";
    const paint = (loading = false) => at({ loading, address: undefined });
    const actions = () => [cutState.calls.length, cutState.reloads.length, copied.texts.length, saved.files.length];
    const before = actions();
    const askedBefore = agentState.asked.length;
    origins.mockResolvedValueOnce(counts(50, 1)).mockResolvedValueOnce(counts(100, 4));

    await paint();
    expect(root.textContent).toContain("1 other site, 1 request");
    expect(refresh()).toBeNull();
    await paint(true);
    expect(refresh()).toBe("The page is loading. These figures will update once it has loaded.");
    await paint();
    expect(origins).toHaveBeenCalledTimes(2);
    expect(root.textContent).toContain("1 other site, 4 requests");
    expect(refresh()).toBe(updated);

    let finish!: (result: ReturnType<typeof counts>) => void;
    origins.mockReturnValueOnce(new Promise<ReturnType<typeof counts>>(resolve => { finish = resolve; }));
    await paint(true);
    expect(origins, "no fresh read while loading").toHaveBeenCalledTimes(2);
    await paint();
    expect(origins, "the next read is in flight").toHaveBeenCalledTimes(3);
    expect(root.textContent).not.toContain("1 other site, 9 requests");
    const pendingLine = refresh();

    await act(() => finish(counts(150, 9)));
    await settle();
    expect(root.textContent).toContain("1 other site, 9 requests");
    expect(refresh()).toBe(updated);
    expect(origins).toHaveBeenCalledTimes(3);
    expect(overlay).not.toHaveBeenCalled();
    expect(agentState.asked.slice(askedBefore).filter(Boolean)).toEqual([]);
    expect(actions()).toEqual(before);
    expect(pendingLine, "the earlier refresh cannot certify the new load").not.toBe(updated);
  });

  it("asks the new page for the outlines it was showing, and leaves a kept tab's to the keeper", async () => {
    firstLoad();
    await at();
    await act(async () => { button("Show on the page").click(); }); await settle();
    overlay.mockClear();
    await at({ loading: true });
    await at({ loading: false });
    expect(overlay).toHaveBeenCalledWith("wv_1", { xray: true });
    expect(button("Show on the page").getAttribute("aria-pressed")).toBe("true");
    overlay.mockClear();
    xrayKept.value = new Set(["t1"]);
    await at({ loading: true });
    await at({ loading: false });
    expect(overlay, "the keeper asks for a kept tab").not.toHaveBeenCalled();
  });

  it("asks for no outlines when it wasn't showing them, and takes the old figures away if the new read fails", async () => {
    firstLoad();
    await at();
    expect(root.textContent).toContain("1 other site");
    origins.mockRejectedValue({ code: "failed" });
    await at({ loading: true });
    await at({ loading: false });
    expect(overlay).not.toHaveBeenCalled();
    expect(root.textContent).toContain("Couldn't read this page's requests just now.");
    expect(root.textContent).not.toContain("1 other site");
    expect(refresh()).toBeNull();
  });

  it("leaves a running Watch to do its own reads", async () => {
    firstLoad();
    await at();
    await act(async () => { button("Watch").click(); }); await settle();
    const calls = origins.mock.calls.length;
    await at({ loading: true });
    expect(refresh()).toBeNull();
    await at({ loading: false });
    expect(origins).toHaveBeenCalledTimes(calls);
    expect(refresh()).toBeNull();
  });
});

describe("X-ray: agent storage in Kept on this device", () => {
  const saved = { site: { token: { value: "s3cret-value", at: 1 } }, pages: { "/cart": { note: { value: [1, 2, 3], at: 2 } } } };
  const web = { url: "https://shop.example/cart?item=1" };
  const showTab = async (storageTab: { url: string; private?: boolean } | null = null) => {
    await act(async () => { render(h(XraySection, { wvId: "wv_1", storageTab }), root); });
    await settle();
  };
  const line = () => root.querySelector(".xray-agent-storage")?.textContent ?? null;
  const copy = async () => {
    copied.texts.length = 0; copied.ok = true;
    await act(async () => { found([...root.querySelectorAll("button")].find((b) => b.textContent === "Copy report")).click(); });
    await settle();
    return copied.texts[0] ?? "";
  };
  beforeEach(() => {
    agentState.store = saved; agentState.failed = false; agentState.asked.length = 0;
    origins.mockResolvedValue({ top: "https://shop.example", other: 0, since: 1, complete: true, origins: [o("https://ads.test", 2)] });
  });

  it("is its own line under the engine's figures, counts the whole site's entries, and is in the copied report", async () => {
    await showTab(web);
    expect(line()).toMatch(/^Agent storage: [\d.]+ (bytes?|kB) \(2 entries\)$/);
    expect(root.querySelector(".xray-stored")?.textContent).toContain("Kept on this device");
    expect(agentState.asked).toContain("https://shop.example");
    expect(await copy()).toContain(`Kept on this device\n${line()}\n`);
  });

  it("shows only sizes and counts, never a key or a value", async () => {
    await showTab(web);
    for (const secret of ["token", "s3cret-value", "note", "[1,2,3]"]) expect(root.querySelector(".xray-stored")?.textContent).not.toContain(secret);
    const report = await copy();
    for (const secret of ["token", "s3cret-value", "note", "/cart"]) expect(report).not.toContain(secret);
  });

  it("is never read, shown or copied for a private tab", async () => {
    await showTab({ ...web, private: true });
    expect(line()).toBeNull();
    expect(root.textContent).not.toContain("Agent storage");
    expect(agentState.asked.filter((origin) => origin !== undefined)).toEqual([]);
    expect(await copy()).not.toContain("Agent storage");
  });

  it("is never read, shown or copied for a page that is not on the web, or with no tab given", async () => {
    for (const tab of [{ url: "about:blank" }, { url: "mini://home" }, undefined]) {
      agentState.asked.length = 0;
      await showTab(tab);
      expect(line()).toBeNull();
      expect(agentState.asked.filter((origin) => origin !== undefined)).toEqual([]);
      expect(await copy()).not.toContain("Agent storage");
    }
  });

  it("says nothing when nothing is saved, so the empty case still reads 'Nothing Mini can see'", async () => {
    agentState.store = { site: {}, pages: {} };
    await showTab(web);
    expect(line()).toBeNull();
    expect(root.querySelector(".xray-stored")?.textContent).toContain("Nothing Mini can see");
  });

  it("is still said where the engine cannot show its own figures", async () => {
    stored.mockReset().mockRejectedValue({ code: "unsupported", message: "no" });
    await showTab(web);
    expect(root.querySelector(".xray-stored")?.textContent).toContain("This page's engine can't show this.");
    expect(line()).toMatch(/^Agent storage: /);
    expect(root.querySelector(".xray-stored")?.textContent).not.toContain("Nothing Mini can see");
  });

  it("is said while the engine's read is still pending, as the copied report says it", async () => {
    stored.mockReset().mockReturnValue(new Promise(() => {}));
    await showTab(web);
    expect(line()).toMatch(/^Agent storage: /);
    expect(root.querySelector(".xray-stored")?.textContent).not.toContain("Read from this device just now");
    expect(root.querySelector(".xray-stored")?.textContent).not.toContain("Nothing Mini can see");
  });

  it("says plainly when it could not be read", async () => {
    agentState.store = null; agentState.failed = true;
    await showTab(web);
    expect(line()).toBe("Couldn't read what agents saved for this site.");
  });
});
