// "Add from this page…": the one row under More… in the Browser's menu, and the same row in the band's menu, read the tab in front.
// It is there with Schedule or Trips and without the Labs switch; not without either, for a private tab, an agent's or a page of
// Mini's own. The two rows it took in are gone, and what they were called by still does what it did.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const { addFromPage, addPageDates, addPageBooking } = vi.hoisted(() => ({ addFromPage: vi.fn(async (_tab: string) => {}), addPageDates: vi.fn(async (_tab: string) => {}), addPageBooking: vi.fn(async (_tab: string) => {}) }));
vi.mock("../offersOpen", async (orig) => ({ ...(await orig<typeof import("../offersOpen")>()), addFromPage }));
vi.mock("../pageDates", async (orig) => ({ ...(await orig<typeof import("../pageDates")>()), addPageDates }));
vi.mock("../pageBooking", async (orig) => ({ ...(await orig<typeof import("../pageBooking")>()), addPageBooking }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: () => {} }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { lookForSchedule } from "../pageDates";
import { boot, dispatch, uid } from "../state";
import { openMenuGroup } from "../test-support/moreMenu";

// biome-ignore lint/suspicious/noExplicitAny: a band command's input and answer are whatever that command takes
const handlers = new Map<string, (input: unknown) => unknown>();
let root: HTMLElement;
let spies: { mockRestore(): void }[];
const LABEL = "Add from this page…";
const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, extra: { private?: boolean; agent?: boolean } = {}) => {
  const id = uid("tab");
  await act(async () => { await dispatch({ type: "open", id, url, private: !!extra.private, agent: !!extra.agent, activate: true, now: Date.now() }); await settle(); });
  return id;
};
const installed = (...apps: string[]) => act(async () => {
  spies.push(vi.spyOn(mini.actions, "list").mockResolvedValue(apps.map((a) => ({ id: `${a}.list.v1`, appId: `dev.mini.${a}` })) as never));
  await lookForSchedule(-1); await settle();
});
const pressBand = (id = "menu:offers") => act(async () => { await handlers.get("toolbar.item")?.({ id }); await settle(); });
const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === label);
const openMore = async () => {
  await act(async () => { (document.querySelector('.br-bar button[aria-label="More"]') as HTMLElement).click(); await settle(); });
  const atRest = !!row(LABEL);
  await act(async () => { row("More…")?.click(); await settle(); });
  return atRest;
};

beforeEach(async () => {
  handlers.clear(); for (const f of [addFromPage, addPageDates, addPageBooking]) f.mockClear();
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  spies = [vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); })];
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
});
afterEach(() => { render(null, root); root.remove(); for (const s of spies) s.mockRestore(); document.body.innerHTML = ""; });

it.each(["schedule", "trips"])("waits under More… while %s is here, once, and reads the tab in front", async (app) => {
  const id = await open("https://acme.example/launch");
  await installed(app);
  expect(await openMore()).toBe(false);
  await openMenuGroup("Save from this page");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent).filter((x) => /^Add (?:from|dates|a booking)/.test(x ?? ""))).toEqual([LABEL]);
  await act(async () => { row(LABEL)?.click(); await settle(); });
  expect(addFromPage).toHaveBeenCalledExactlyOnceWith(id);
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await pressBand();
  expect(addFromPage).toHaveBeenCalledTimes(2);
});

it("still does what the two rows of before did, for whatever names them", async () => {
  const id = await open("https://acme.example/launch");
  await installed("schedule");
  await pressBand("menu:dates"); await pressBand("menu:booking");
  expect(addPageDates).toHaveBeenCalledExactlyOnceWith(id);
  expect(addPageBooking).not.toHaveBeenCalled();
  await installed("trips");
  await pressBand("menu:dates"); await pressBand("menu:booking");
  expect(addPageBooking).toHaveBeenCalledExactlyOnceWith(id);
  expect(addPageDates).toHaveBeenCalledOnce();
});

it("is not there without Schedule and Trips, nor for a private tab, an agent's or a page of Mini's own", async () => {
  await open("https://acme.example/launch");
  await installed();
  await openMore();
  await openMenuGroup("Save from this page");
  expect(row(LABEL)).toBeUndefined();
  await installed("schedule", "trips");
  for (const [url, extra] of [["https://acme.example/private", { private: true }], ["https://acme.example/agent", { agent: true }], ["mini://newtab", {}]] as const) {
    await open(url, extra);
    for (const id of ["menu:offers", "menu:dates", "menu:booking"]) await pressBand(id);
  }
  for (const f of [addFromPage, addPageDates, addPageBooking]) expect(f).not.toHaveBeenCalled();
});
