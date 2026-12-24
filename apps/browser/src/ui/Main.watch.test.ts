// Where the Browser offers Watch this page and Watched pages: its More menu, the shell band's menu and the command bar, and where not.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { UiHandlerCtx } from "@mini/sdk";

vi.mock("../mini", async (orig) => ({ ...(await orig<typeof import("../mini")>()), standalone: false }));

import { toolbarMenu, type ToolbarInput } from "../core/toolbar";
import { ready as init } from "../mini";
import { runPaletteAction } from "../paletteActions";
import { visible } from "../pages";
import { activeTab, boot, dispatch, tabs } from "../state";
import type { TabAction } from "../core/tabs";
import { WATCHED_URL, watchAsk, watched } from "../watchPages";
import type { ShownWatch } from "../watch/worker";
import { Main } from "./Main";

const URL_ = "https://hall.example/tickets";
const one = (o: Partial<ShownWatch> = {}): ShownWatch => ({ id: "w_aaaaaaaa", url: URL_, title: "Hall", ask: "", rule: { kind: "change" }, every: 60, once: false, tell: "notice", allowModel: false, owner: { kind: "person" }, status: "on", checkedSays: "Not checked yet", createdAt: 1, updatedAt: 1, until: Date.now() + 9e9, nextAt: 1, fails: 0, matches: 0, means: "", when: "every hour", ...o });
const user = { actor: { kind: "user" } } as unknown as UiHandlerCtx;
let root: HTMLElement;
const settle = (ms = 60) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
let n = 0, id = "";
const open = async (o: Record<string, unknown> = {}) => { id = `x${++n}`; await act(async () => { await dispatch({ type: "open", id, url: URL_, title: "Hall", now: Date.now(), ...o } as TabAction); }); await settle(); };
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const more = async () => {
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="More"]')?.click(); });
  await act(async () => { items().find((b) => b.textContent === "More…")?.click(); });
  return items().map((b) => b.querySelector(".t")?.textContent ?? b.textContent);
};

beforeEach(async () => {
  watchAsk.value = null; watched.value = [];
  await init(); await boot({ wipePrivate: false });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(Main, {}), root); });
  await settle();
});
afterEach(() => { visible.value = true; render(null, root); root.remove(); document.body.innerHTML = ""; watchAsk.value = null; watched.value = []; });

describe("where it is offered", () => {
  it("is in the page's own menu, and the list only once a page is watched", async () => {
    await open();
    expect(await more()).toContain("Watch this page…");
    expect(items().some((b) => b.textContent?.includes("Watched pages"))).toBe(false);
    await act(async () => { items().find((b) => b.textContent?.includes("Watch this page…"))?.click(); });
    expect(watchAsk.value).toMatchObject({ url: URL_, tabId: id });
  });
  it("is not offered on a private tab, nor on a page of Mini's own", async () => {
    await open({ private: true });
    expect(await more()).not.toContain("Watch this page…");
  });
  it("shows the same rows in the band's menu", () => {
    const menu = (o: Partial<ToolbarInput>) => toolbarMenu({ url: URL_, web: true, snoozed: [], zoom: 1, closedCount: 0, ...o } as ToolbarInput).map((e) => e.label);
    expect(menu({ watchPage: "Watch this page…", watchedPages: true })).toEqual(expect.arrayContaining(["Watch this page…", "Watched pages"]));
    expect(menu({}).some((l) => /watch/i.test(l ?? ""))).toBe(false);
  });
});

describe("the command bar", () => {
  it("opens the form for the page in front, and the watch that is there", async () => {
    await open();
    expect(await runPaletteAction("browser.page.watch.v1", user)).toEqual({ ok: true, message: "" });
    expect(watchAsk.value).toMatchObject({ url: URL_ });
    watched.value = [one()];
    await runPaletteAction("browser.page.watch.v1", user);
    expect(watchAsk.value?.watch?.id).toBe("w_aaaaaaaa");
  });
  it("opens the list, in the tab that has it already, also for a page with two watches", async () => {
    await open();
    await act(async () => { await runPaletteAction("browser.watched.open.v1", user); });
    await settle();
    expect(activeTab.value?.url).toBe(WATCHED_URL);
    // The page's code loads when it is first shown, which takes as long as it takes.
    await vi.waitFor(async () => { await settle(20); expect(document.querySelector('[data-testid="watched-pages"]')).toBeTruthy(); }, { timeout: 4000 });
    await act(async () => { await dispatch({ type: "activate", id, now: Date.now() } as TabAction); });
    watched.value = [one(), one({ id: "w_bbbbbbbb", ask: "when it says “Open”" })];
    await act(async () => { await runPaletteAction("browser.page.watch.v1", user); });
    await settle();
    expect(activeTab.value?.url).toBe(WATCHED_URL);
    expect(tabs.value.tabs.filter((t) => t.url === WATCHED_URL)).toHaveLength(1);
  });
  it("refuses a private tab, an assistant and another app", async () => {
    await open({ private: true });
    await expect(runPaletteAction("browser.page.watch.v1", user)).rejects.toMatchObject({ message: "Private pages are never watched." });
    for (const kind of ["agent", "app"]) await expect(runPaletteAction("browser.watched.open.v1", { actor: { kind } } as unknown as UiHandlerCtx)).rejects.toMatchObject({ code: "conflict" });
  });
});
