// X-ray (Labs), threads in site information: a thread from the page to each company or lone site, drawn as a picture and
// listed in words. Without cutting it only shows; with it, a live thread's Cut cuts its sites on the person's press, with
// Reload and Undo for that press.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { XrayThreads, type ThreadCutting } from "./XrayThreads";
import { ownersOf } from "../core/xrayOwners";
import { xrayOf } from "../core/xray";
import { THREAD_ROW, THREADS_FIRST } from "../core/xrayThreads";
import { watchBase, watchDelta } from "../core/xrayWatch";

const o = (origin: string, count: number) => ({ origin, count, failed: 0, kinds: ["script"] });
const rowsFor = (page: string, list: [string, number][]) => ownersOf(xrayOf({ top: `https://${page}`, other: 0, since: 1, complete: true, origins: list.map(([host, n]) => o(`https://${host}`, n)) }), page);

let root: HTMLElement;
let state: { here: string[]; every: string[]; calls: [string[], boolean][]; widens: [string[], boolean][]; reloads: number };
const cutting = (widen = false): ThreadCutting => ({
  here: state.here, letThrough: [],
  ...(widen ? { widen: { everywhere: state.every, isPrivate: false, onEverywhere: (sites: string[], on: boolean) => {
    state.widens.push([[...sites], on]);
    state.every = on ? [...state.every, ...sites] : state.every.filter((s) => !sites.includes(s));
    state.here = on ? state.here.filter((s) => !sites.includes(s)) : [...state.here, ...sites];
  } } } : {}),
  onCut: (sites, on) => { state.calls.push([[...sites], on]); state.here = on ? [...new Set([...state.here, ...sites])] : state.here.filter((s) => !sites.includes(s)); },
  onReload: () => { state.reloads++; },
});
const NEWS: [string, number][] = [["stats.g.doubleclick.net", 8], ["www.google-analytics.com", 2], ["px.unknown.test", 2]];
const show = async (props: Partial<Parameters<typeof XrayThreads>[0]> = {}) => {
  await act(async () => { render(h(XrayThreads, { rows: rowsFor("news.test", NEWS), page: "news.test", cut: state.here, paused: false, ...props }), root); });
};
const ends = () => [...root.querySelectorAll(".xray-thread")] as HTMLElement[];
const btn = (el: Element, text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement | undefined;

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); state = { here: [], every: [], calls: [], widens: [], reloads: 0 }; });
afterEach(() => { render(null, root); root.remove(); });

describe("X-ray threads in site information", () => {
  it("draws a thread to each company or site and lists the ends in words, with no button that cuts when it can't cut", async () => {
    await show();
    expect(root.textContent).toContain("Threads to 1 company and 1 other site.");
    expect(root.querySelector(".xray-threads-page")?.textContent).toBe("news.test");
    const svg = root.querySelector("svg.xray-threads-lines") as SVGElement;
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("height")).toBe(String(2 * THREAD_ROW));
    expect([...svg.querySelectorAll("path")].map((p) => [p.getAttribute("data-tone"), p.getAttribute("stroke-width")])).toEqual([["tracker", "4"], ["other", "2.5"]]);
    expect(root.querySelector('ul[aria-label="Threads to other sites"]')).not.toBeNull();
    expect(ends().map((li) => li.querySelector(".sr-only")?.textContent)).toEqual(["Google, ads and more, 2 sites, 10 requests", "unknown.test, 2 requests"]);
    expect(root.querySelectorAll("button")).toHaveLength(0);
  });

  it("cuts a thread's sites on its Cut, says so with Reload and Undo, and Undo lifts only what that press cut", async () => {
    await show({ cutting: cutting() });
    const cut = btn(ends()[0], "Cut") as HTMLButtonElement;
    expect(cut.getAttribute("aria-label")).toBe("Cut the thread to Google");
    expect(cut.getAttribute("title")).toBe("Pages of news.test load nothing more from doubleclick.net and google-analytics.com.");
    expect(state.calls).toEqual([]);
    await act(async () => { cut.click(); });
    expect(state.calls).toEqual([[["doubleclick.net", "google-analytics.com"], true]]);
    await show({ cutting: cutting(), cut: state.here });
    expect(ends()[0].classList.contains("cut")).toBe(true);
    expect(btn(ends()[0], "Cut"), "a cut thread has no Cut").toBeUndefined();
    expect(root.querySelector('path[data-state="cut"]')?.getAttribute("stroke-dasharray")).toBe("2 5");
    expect(root.textContent).toContain("1 is cut here.");
    const done = root.querySelector(".xray-threads-done") as HTMLElement;
    expect(done.textContent).toContain("news.test");
    await act(async () => { (btn(done, "Reload") as HTMLButtonElement).click(); });
    expect(state.reloads).toBe(1);
    state.here = ["doubleclick.net"];
    await show({ cutting: cutting(), cut: state.here });
    await act(async () => { (btn(root.querySelector(".xray-threads-done") as HTMLElement, "Undo") as HTMLButtonElement).click(); });
    expect(state.calls.at(-1), "only what is still cut here").toEqual([["doubleclick.net"], false]);
  });

  it("offers no Cut everywhere unless site information can cut on every site from this tab", async () => {
    await show({ cutting: cutting() });
    await act(async () => { (btn(ends()[0], "Cut") as HTMLButtonElement).click(); });
    await show({ cutting: cutting(), cut: state.here });
    expect(btn(root.querySelector(".xray-threads-done") as HTMLElement, "Cut everywhere")).toBeUndefined();
  });

  it("widens a thread's cut to every site on a second press, and Undo steps back one press at a time", async () => {
    await show({ cutting: cutting(true) });
    await act(async () => { (btn(ends()[0], "Cut") as HTMLButtonElement).click(); });
    expect(state.widens, "the first press cuts here only").toEqual([]);
    await show({ cutting: cutting(true), cut: [...state.here, ...state.every] });
    let done = root.querySelector(".xray-threads-done") as HTMLElement;
    const widen = btn(done, "Cut everywhere") as HTMLButtonElement;
    expect(widen.getAttribute("title")).toBe("Cut doubleclick.net and google-analytics.com on every site, not just news.test. Pages the same company runs still load them.");
    await act(async () => { widen.click(); });
    expect(state.widens).toEqual([[["doubleclick.net", "google-analytics.com"], true]]);
    await show({ cutting: cutting(true), cut: [...state.here, ...state.every] });
    done = root.querySelector(".xray-threads-done") as HTMLElement;
    expect(done.textContent).toContain("Cut 2 sites on every site. Reload to see this page without them.");
    expect(btn(done, "Cut everywhere"), "once on every site, no second widen").toBeUndefined();
    expect(btn(done, "Undo")?.getAttribute("title")).toBe("Let every other site load from them again, and keep them cut on news.test");
    await act(async () => { (btn(done, "Undo") as HTMLButtonElement).click(); });
    expect(state.widens.at(-1), "Undo narrows back to this site").toEqual([["doubleclick.net", "google-analytics.com"], false]);
    expect(state.calls, "and lifts nothing here").toEqual([[["doubleclick.net", "google-analytics.com"], true]]);
    await show({ cutting: cutting(true), cut: [...state.here, ...state.every] });
    done = root.querySelector(".xray-threads-done") as HTMLElement;
    expect(done.textContent).toContain("Cut 2 sites on news.test.");
    expect(btn(done, "Cut everywhere")).toBeDefined();
    await act(async () => { (btn(done, "Undo") as HTMLButtonElement).click(); });
    expect(state.calls.at(-1)).toEqual([["doubleclick.net", "google-analytics.com"], false]);
    await show({ cutting: cutting(true), cut: [...state.here, ...state.every] });
    expect(root.querySelector(".xray-threads-done")).toBeNull();
    expect(btn(ends()[0], "Cut")).toBeDefined();
  });

  it("never offers Cut on the page's own company", async () => {
    await show({ rows: rowsFor("youtube.com", [["i.ytimg.com", 9], ["px.unknown.test", 1]]), page: "youtube.com", cutting: cutting() });
    const own = ends().find((li) => li.classList.contains("xray-thread-own")) as HTMLElement;
    expect(own.querySelector(".sr-only")?.textContent).toContain("same owner as this site");
    expect(btn(own, "Cut")).toBeUndefined();
    expect(btn(ends()[0], "Cut")).toBeDefined();
  });

  it("folds threads past the first few into one row and draws them all on Show all", async () => {
    const many = Array.from({ length: THREADS_FIRST + 2 }, (_, i) => [`s${i}.test`, 20 - i] as [string, number]);
    await show({ rows: rowsFor("a.test", many), page: "a.test" });
    expect(ends()).toHaveLength(THREADS_FIRST);
    expect(root.querySelector(".xray-thread-more")?.textContent).toContain("and 2 more");
    await act(async () => { (btn(root, "Show all") as HTMLButtonElement).click(); });
    expect(ends()).toHaveLength(THREADS_FIRST + 2);
    expect(root.querySelectorAll("svg path")).toHaveLength(THREADS_FIRST + 2);
    await act(async () => { (btn(root, "Show fewer") as HTMLButtonElement).click(); });
    expect(ends()).toHaveLength(THREADS_FIRST);
  });

  it("keeps focus with the owning X-ray Threads display toggle in either direction", async () => {
    const many = Array.from({ length: THREADS_FIRST + 2 }, (_, i) => [`s${i}.test`, 20 - i] as [string, number]);
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw new Error("Unexpected fetch from local thread display"); });
    const outside = document.body.appendChild(document.createElement("button"));
    const toggle = (label: "Show all" | "Show fewer") => {
      const button = btn(root, label);
      if (!button) throw new Error(`Missing ${label} display button`);
      expect([...root.querySelectorAll("button")]).toEqual([button]);
      return button;
    };
    const pressed = async (button: HTMLButtonElement, focus: HTMLElement) => {
      focus.focus();
      expect(document.activeElement).toBe(focus);
      await act(() => { button.click(); });
    };

    try {
      await show({ rows: rowsFor("thread-display.test", many), page: "thread-display.test" });
      expect(ends()).toHaveLength(THREADS_FIRST);

      const showAll = toggle("Show all");
      await pressed(showAll, showAll);
      const showFewer = toggle("Show fewer");
      expect(ends()).toHaveLength(THREADS_FIRST + 2);
      expect(root.querySelectorAll("svg path")).toHaveLength(THREADS_FIRST + 2);
      const expandedFocus = document.activeElement === showFewer;

      await pressed(showFewer, showFewer);
      const collapsed = toggle("Show all");
      expect(ends()).toHaveLength(THREADS_FIRST);
      expect(root.querySelector(".xray-thread-more")?.textContent).toContain("and 2 more");
      const collapsedFocus = document.activeElement === collapsed;

      // A non-owning local display press must not steal deliberate outside focus.
      await pressed(collapsed, outside);
      expect(ends()).toHaveLength(THREADS_FIRST + 2);
      expect(document.activeElement).toBe(outside);
      await pressed(toggle("Show fewer"), outside);
      expect(ends()).toHaveLength(THREADS_FIRST);
      expect(document.activeElement).toBe(outside);
      expect(fetch).not.toHaveBeenCalled();
      expect([state.calls.length, state.widens.length, state.reloads]).toEqual([0, 0, 0]);
      expect([expandedFocus, collapsedFocus], "the replacement display control owns keyboard focus").toEqual([true, true]);
    } finally {
      outside.remove();
      fetch.mockRestore();
    }
  });

  it("says when cuts are paused and draws nothing with no other sites", async () => {
    await show({ cut: ["unknown.test"], paused: true });
    expect(root.textContent).toContain("1 is cut here. Cuts are paused.");
    await show({ rows: [] });
    expect(root.textContent).toBe("");
  });

  it("while watching, draws a new thread in the accent colour, says when it turned up, and marks a busier one +N", async () => {
    const before = xrayOf({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://stats.g.doubleclick.net", 5), o("https://www.google-analytics.com", 2)] });
    const now = xrayOf({ top: "https://news.test", other: 0, since: 1, complete: true, origins: NEWS.map(([host, n]) => o(`https://${host}`, n)) });
    const watch = { delta: watchDelta(watchBase(before, 1), now), seen: { "unknown.test": 6000 } };
    await show({ watch });
    const paths = [...root.querySelectorAll("svg.xray-threads-lines path")];
    expect(paths.map((p) => p.getAttribute("data-watch"))).toEqual([null, "new"]);
    expect((paths[1] as SVGPathElement).style.stroke).toBe("var(--accent)");
    expect(ends()[0].querySelector(".xray-grew")?.textContent).toBe("+3");
    expect(ends()[1].querySelector(".xray-new")?.textContent).toBe("new 0:06");
    expect(ends().map((li) => li.querySelector(".sr-only")?.textContent)).toEqual([
      "Google, ads and more, 2 sites, 10 requests, 3 more requests since you started watching",
      "unknown.test, 2 requests, new, first reached about 6 seconds after you started watching",
    ]);
    await show({ watch, cut: ["unknown.test"] });
    expect(root.querySelector('path[data-watch="new"]'), "a cut thread is drawn as cut").toBeNull();
    await show();
    expect(root.querySelector(".xray-new, .xray-grew, path[data-watch]")).toBeNull();
  });
});
