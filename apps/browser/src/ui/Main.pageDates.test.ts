// "Add dates from this page": the row under More… in the Browser's menu, and the same row in the band's menu, read the tab in front.
// Neither is there without Schedule, for a private tab, an agent's tab or a page of Mini's own.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const addPageDates = vi.hoisted(() => vi.fn(async (_tab: string) => {}));
vi.mock("../pageDates", async (orig) => ({ ...(await orig<typeof import("../pageDates")>()), addPageDates }));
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
const LABEL = "Add dates from this page…";
const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, extra: { private?: boolean; agent?: boolean } = {}) => {
  const id = uid("tab");
  await act(async () => { await dispatch({ type: "open", id, url, private: !!extra.private, agent: !!extra.agent, activate: true, now: Date.now() }); await settle(); });
  return id;
};
const schedule = (here: boolean) => act(async () => {
  spies.push(vi.spyOn(mini.actions, "list").mockResolvedValue((here ? [{ id: "schedule.events.list.v1", appId: "dev.mini.schedule" }] : []) as never));
  await lookForSchedule(-1); await settle();
});
const pressBand = () => act(async () => { await handlers.get("toolbar.item")?.({ id: "menu:dates" }); await settle(); });
const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === label);
const openMore = async () => {
  await act(async () => { (document.querySelector('.br-bar button[aria-label="More"]') as HTMLElement).click(); await settle(); });
  const atRest = !!row(LABEL);
  await act(async () => { row("More…")?.click(); await settle(); });
  return atRest;
};

beforeEach(async () => {
  handlers.clear(); addPageDates.mockClear();
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  spies = [vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); })];
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
});
afterEach(() => { render(null, root); root.remove(); for (const s of spies) s.mockRestore(); document.body.innerHTML = ""; });

it("waits under More… while Schedule is here, and reads the tab in front", async () => {
  const id = await open("https://acme.example/launch");
  await schedule(true);
  expect(await openMore()).toBe(false);
  await openMenuGroup("Save from this page");
  await act(async () => { row(LABEL)?.click(); await settle(); });
  expect(addPageDates).toHaveBeenCalledExactlyOnceWith(id);
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await pressBand();
  expect(addPageDates).toHaveBeenCalledTimes(2);
});

it("is not there without Schedule, nor for a private tab, an agent's or a page of Mini's own", async () => {
  await open("https://acme.example/launch");
  await schedule(false);
  await openMore();
  await openMenuGroup("Save from this page");
  expect(row(LABEL)).toBeUndefined();
  await schedule(true);
  await open("https://acme.example/private", { private: true });
  await pressBand();
  await open("https://acme.example/agent", { agent: true });
  await pressBand();
  await open("mini://newtab");
  await pressBand();
  expect(addPageDates).not.toHaveBeenCalled();
});
