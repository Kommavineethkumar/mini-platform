// @vitest-environment happy-dom
// What it can touch, round one hundred and forty-five: Open in Library on a widget that stopped lands on the areas it stopped for.
// Round one hundred and nine's Open in Library opened the app's own page at Granted, and the person had to find the area there.
// Now the open names the areas (ids, never shown), and the page brings the first of them into view on its map, lights each one,
// and puts the keyboard on the first one's put-back when its tile is one. Areas the page does not show are passed by; with none
// shown the page opens as before, at Granted. Nothing is changed by opening the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppSettings, focusAreas, lightAppAreas } from "./AppSettings";
import { api } from "../../api/client";
import { layout } from "../../state/store";
import { emptyLayout } from "../../state/layout";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { keepPutBack, resetPutBacksForTest } from "../common/touchPutBack";

const SYS = "dev.mini.sysmon";
const fixture = (grants: unknown[] = []) => ({
  id: SYS, version: "1.0.0", scope: { kind: "user" }, source: "local", sha256: "1", installedAt: 1, enabled: true, required: false,
  settings: {}, grants, uninstallReview: { keep: "k", purge: "p" },
  manifest: {
    id: SYS, name: "System Monitor", version: "1.0.0", publisher: { name: "Mini" }, actions: [], views: [], settings: [],
    capabilities: [{ id: "host.metrics", reason: "Shows how busy Mini is" }, { id: "net.fetch", reason: "Checks for news" }],
  },
}) as unknown as Awaited<ReturnType<typeof api.app>>;

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  resetLabsForTest();
  resetPutBacksForTest();
  layout.value = emptyLayout();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  document.body.innerHTML = "";
  resetPutBacksForTest();
  resetLabsForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const mount = (focus: { section: string; at?: unknown; areas?: readonly string[] }) => act(async () => {
  render(h(AppSettings, { appId: SYS, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {}, focus }), root);
});
const lit = () => [...root.querySelectorAll<HTMLElement>(".app-set-flash")].map((e) => e.getAttribute("data-cap") ?? e.getAttribute("data-app-section"));
const tile = (cap: string) => root.querySelector<HTMLElement>(`[data-app-section="granted"] [data-cap="${cap}"]`);

describe("focusAreas", () => {
  it("reads only a list of ids from an open's params, each once", () => {
    expect(focusAreas(["host.metrics", "net.fetch", "host.metrics"])).toEqual(["host.metrics", "net.fetch"]);
    expect(focusAreas(["host.metrics", 7, "", null])).toEqual(["host.metrics"]);
    expect(focusAreas("host.metrics")).toBeUndefined();
    expect(focusAreas([])).toBeUndefined();
    expect(focusAreas(undefined)).toBeUndefined();
    expect(focusAreas(Array.from({ length: 30 }, (_, i) => `a.${i}`))?.length).toBe(16);
  });
});

describe("lightAppAreas", () => {
  const page = () => {
    document.body.innerHTML = '<div data-app-section="updates"></div><div data-app-section="granted"><ul>'
      + '<li><div data-cap="files.read" tabindex="-1">Files</div></li>'
      + '<li><button type="button" data-cap="host.metrics" data-revoked="">Mini\'s resource use</button></li>'
      + '<li><button type="button" data-cap="net.fetch">Network</button></li></ul></div>';
  };

  it("lights each area the page shows, and puts the keyboard on the first one's put-back", () => {
    vi.useFakeTimers();
    page();
    const els = lightAppAreas(document, ["gone.area", "host.metrics", "files.read"]);
    expect(els.map((e) => e.getAttribute("data-cap"))).toEqual(["host.metrics", "files.read"]);
    expect(els.every((e) => e.classList.contains("app-set-flash"))).toBe(true);
    expect(document.activeElement?.getAttribute("data-cap")).toBe("host.metrics");
    vi.advanceTimersByTime(2000);
    expect(els.some((e) => e.classList.contains("app-set-flash"))).toBe(false);
  });

  it("never puts the keyboard on a tile whose press would revoke, nor on a plain tile", () => {
    page();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(lightAppAreas(document, ["net.fetch", "host.metrics"]).map((e) => e.getAttribute("data-cap"))).toEqual(["net.fetch", "host.metrics"]);
    expect(document.activeElement?.getAttribute("data-cap") ?? null).toBeNull();
    expect(lightAppAreas(document, ["files.read"]).length).toBe(1);
    expect(document.activeElement?.getAttribute("data-cap") ?? null).toBeNull();
  });

  it("lights nothing when the page shows none of them, or has no Granted section", () => {
    page();
    expect(lightAppAreas(document, ["gone.area"])).toEqual([]);
    expect(lightAppAreas(document, [])).toEqual([]);
    expect(document.querySelector(".app-set-flash")).toBeNull();
    document.body.innerHTML = '<div data-cap="host.metrics"></div>';
    expect(lightAppAreas(document, ["host.metrics"])).toEqual([]);
  });
});

describe("the app's Library page opened at the areas a widget stopped for", () => {
  it("brings the area into view on the map and lights it, in place of the whole section", async () => {
    labTouch.value = true;
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    const seen: string[] = [];
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { seen.push(this.getAttribute("data-cap") ?? "section"); });
    await mount({ section: "granted", at: 1, areas: ["host.metrics"] });
    await vi.waitFor(() => expect(tile("host.metrics")).not.toBeNull());
    await settle();
    expect(lit()).toEqual(["host.metrics"]);
    expect(seen).toEqual(["host.metrics"]);
    expect(tile("host.metrics")?.getAttribute("data-state")).toBe("off");
    // It asks for it and may not use it, so a press would open Allow: the keyboard stays where it was, and nothing changed.
    expect(document.activeElement?.closest("[data-cap]")).toBeNull();
    // No id is shown as a label on the page.
    expect(tile("host.metrics")?.textContent).not.toContain("host.metrics");
    scroll.mockRestore();
  });

  it("lights every area named, scrolls to the first, and puts the keyboard on its put-back", async () => {
    labTouch.value = true;
    // The person took Mini's resource use back from this map a moment ago: its tile is its own put-back ("tick it again").
    keepPutBack({ appId: SYS, appName: "System Monitor", r: { capability: "host.metrics", struck: ["grant:g1"], deleted: [], undoable: true } });
    vi.spyOn(api, "app").mockResolvedValue(fixture([{ id: "g2", capability: "net.fetch", decision: "allow", grantedBy: "user" }]));
    const revoke = vi.spyOn(api, "revokeGrant");
    await mount({ section: "granted", at: 2, areas: ["host.metrics", "net.fetch"] });
    await vi.waitFor(() => expect(tile("host.metrics")?.hasAttribute("data-revoked")).toBe(true));
    await settle();
    expect(lit()).toEqual(["host.metrics", "net.fetch"]);
    expect(document.activeElement?.getAttribute("data-cap")).toBe("host.metrics");
    expect(document.activeElement?.tagName).toBe("BUTTON");
    expect(revoke).not.toHaveBeenCalled();
  });

  it("opens as before, at Granted, when the page shows none of the areas or the map is off", async () => {
    labTouch.value = true;
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    await mount({ section: "granted", at: 3, areas: ["not.an.area"] });
    await vi.waitFor(() => expect(tile("host.metrics")).not.toBeNull());
    await settle();
    expect(lit()).toEqual(["granted"]);
    act(() => { render(null, root); });
    labTouch.value = false;
    await mount({ section: "granted", at: 4, areas: ["host.metrics"] });
    await vi.waitFor(() => expect(root.querySelector('[data-app-section="granted"]')).not.toBeNull());
    await settle();
    expect(lit()).toEqual(["granted"]);
  });

  it("with no areas named opens at Granted, as before", async () => {
    labTouch.value = true;
    vi.spyOn(api, "app").mockResolvedValue(fixture());
    await mount({ section: "granted", at: 5 });
    await vi.waitFor(() => expect(tile("host.metrics")).not.toBeNull());
    await settle();
    expect(lit()).toEqual(["granted"]);
  });
});
