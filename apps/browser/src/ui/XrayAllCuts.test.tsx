// X-ray (Labs), cuts on other sites in site information: closed until pressed, each change only on the person's press,
// a line with Undo for that press, and nothing offered for what a private tab can't change.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { XrayAllCuts, type AllCutsActions } from "./XrayAllCuts";
import { ALL_CUTS_FIRST, FROM_REGULAR, type AllCuts } from "../core/xrayAllCuts";

let root: HTMLElement;
let calls: unknown[][];
const actions: AllCutsActions = {
  onCuts: (page, sites, cut) => { calls.push(["cuts", page, [...sites], cut]); },
  onLetThrough: (page, sites, on) => { calls.push(["let", page, [...sites], on]); },
  onLift: (site) => { calls.push(["lift", site]); return () => { calls.push(["unlift", site]); }; },
};
const row = (page: string, over: Partial<AllCuts["sites"][number]> = {}) => ({ page, cut: [], cutOutside: [], letThrough: [], letThroughOutside: [], paused: false, ...over });
const show = async (data: AllCuts, isPrivate = false) => { await act(async () => { render(h(XrayAllCuts, { data, isPrivate, actions }), root); }); };
const btn = (text: string, scope: ParentNode = root) => [...scope.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement | undefined;
const press = async (b: HTMLButtonElement | undefined) => { if (!b) throw new Error("button not found"); await act(async () => { b.click(); }); };

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); calls = []; });
afterEach(() => { render(null, root); root.remove(); });

describe("X-ray, cuts on other sites", () => {
  it("shows nothing when no other site has cuts", async () => {
    await show({ sites: [], everywhere: [] });
    expect(root.textContent).toBe("");
  });

  it("opens on a press, then uncuts one site's cuts and lets through cut again, each with Undo", async () => {
    await show({ sites: [row("shop.test", { cut: ["ads.test", "px.test"], paused: true }), row("maps.test", { letThrough: ["doubleclick.net"] })], everywhere: [] });
    const open = btn("Cuts on other sites, 2");
    expect(open?.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector("ul")).toBeNull();
    await press(open);
    expect([...root.querySelectorAll(".xray-allcuts-sites li")].map((li) => li.textContent)).toEqual([
      "shop.test · 2 sites cut: ads.test and px.test, pausedUncut all",
      "maps.test · let through: doubleclick.netCut again",
    ]);
    expect(btn("Uncut all")?.getAttribute("title")).toBe("Let pages of shop.test load from ads.test and px.test again");
    expect(calls).toEqual([]);
    await press(btn("Uncut all"));
    expect(calls).toEqual([["cuts", "shop.test", ["ads.test", "px.test"], false]]);
    expect(root.querySelector(".xray-allcuts-done")?.textContent).toBe("Uncut 2 sites on shop.test. Open pages of shop.test show it when they reload.Undo");
    await press(btn("Undo", root.querySelector(".xray-allcuts-done") as HTMLElement));
    expect(calls[1]).toEqual(["cuts", "shop.test", ["ads.test", "px.test"], true]);
    expect(root.querySelector(".xray-allcuts-done")).toBeNull();
    await press(btn("Cut again"));
    expect(calls[2]).toEqual(["let", "maps.test", ["doubleclick.net"], false]);
    await press(btn("Undo"));
    expect(calls[3]).toEqual(["let", "maps.test", ["doubleclick.net"], true]);
  });

  it("lifts an every-site cut this page doesn't list, and its Undo is the one the lift returned", async () => {
    await show({ sites: [], everywhere: [{ site: "doubleclick.net", outside: false }] });
    await press(btn("Cuts on other sites, 1"));
    expect(root.textContent).toContain("1 site cut on every site isn't listed above.");
    await press(btn("Uncut", root.querySelector(".xray-allcuts-everywhere") as HTMLElement));
    expect(calls).toEqual([["lift", "doubleclick.net"]]);
    expect(root.textContent).toContain("Every site can load from doubleclick.net again.");
    await press(btn("Undo"));
    expect(calls[1]).toEqual(["unlift", "doubleclick.net"]);
  });

  it("in a private tab offers no button for what a regular tab saved", async () => {
    await show({ sites: [row("shop.test", { cutOutside: ["ads.test"] })], everywhere: [{ site: "doubleclick.net", outside: true }] }, true);
    await press(btn("Cuts on other sites, 2"));
    expect(btn("Uncut all")).toBeUndefined();
    expect(btn("Uncut")).toBeUndefined();
    expect(root.textContent?.split(FROM_REGULAR).length).toBe(3);
    expect(root.textContent).toContain("Cuts made in private tabs last until the Browser closes.");
  });

  it("shows the first few sites, then Show all", async () => {
    const sites = Array.from({ length: ALL_CUTS_FIRST + 2 }, (_, i) => row(`s${i}.test`, { cut: ["ads.test"] }));
    await show({ sites, everywhere: [] });
    await press(btn(`Cuts on other sites, ${sites.length}`));
    expect(root.querySelectorAll(".xray-allcuts-sites li")).toHaveLength(ALL_CUTS_FIRST);
    await press(btn(`Show all ${sites.length}`));
    expect(root.querySelectorAll(".xray-allcuts-sites li")).toHaveLength(sites.length);
  });
});
