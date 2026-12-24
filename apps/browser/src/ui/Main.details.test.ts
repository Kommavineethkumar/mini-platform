// Fill in your details (Labs) in the Browser's own bar and menu: nothing with the switch off; on, a chip while a field asks for one,
// one row under More…, and never for an agent's tab.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { openMenuGroup } from "../test-support/moreMenu";

const openList = vi.fn(async (_at: { tabId: string }) => {});
vi.mock("../details", () => ({ startDetails: vi.fn(), stopDetails: vi.fn(async () => {}), openList }));
vi.mock("./DetailsPanel", () => ({ DetailsPanel: () => null, DetailsChip: () => h("button", { type: "button", class: "details-chip" }, "Fill in your details") }));
vi.mock("./DetailsDialog", () => ({ DetailsDialog: () => null }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: () => {} }));

import { Main } from "./Main";
import { detailsDialog, detailsOffer } from "../detailsGate";
import { ready as init, mini } from "../mini";
import { boot, dispatch, settings, uid } from "../state";

// biome-ignore lint/suspicious/noExplicitAny: a band command's input and answer are whatever that command takes
const handlers = new Map<string, (input: unknown) => unknown>();
let root: HTMLElement;
let spy: { mockRestore(): void };
const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, extra: { private?: boolean; agent?: boolean } = {}) => {
  const id = uid("tab");
  await act(async () => { await dispatch({ type: "open", id, url, private: !!extra.private, agent: !!extra.agent, activate: true, now: Date.now() }); await settle(); });
  return id;
};
const turn = (on: boolean) => act(async () => { settings.value = { ...settings.value, labsDetails: on }; await settle(); });
const pressBand = (id: string) => act(async () => { await handlers.get("toolbar.item")?.({ id }); await settle(); });
const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === label);
const more = async (group = true) => {
  await act(async () => { (document.querySelector('.br-bar button[aria-label="More"]') as HTMLElement).click(); await settle(); });
  await act(async () => { row("More…")?.click(); await settle(); });
  if (group) await openMenuGroup("More for this page");
};

beforeEach(async () => {
  handlers.clear(); openList.mockClear();
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
});
afterEach(async () => { await turn(false); render(null, root); root.remove(); spy.mockRestore(); document.body.innerHTML = ""; });

it("with the switch off has no row, no chip, and no press that does anything", async () => {
  await open("https://shop.example/checkout");
  await more();
  expect(row("Fill in your details…")).toBeUndefined();
  await pressBand("menu:details"); await pressBand("details");
  expect(openList).not.toHaveBeenCalled(); expect(document.querySelector(".details-chip")).toBeNull();
});

it("shows the chip for the tab that asked, and the row opens the list, a private tab too", async () => {
  await turn(true);
  const id = await open("https://shop.example/checkout");
  await act(async () => { detailsOffer.value = { tabId: "another", url: "", host: "x" }; await settle(); });
  expect(document.querySelector(".details-chip")).toBeNull();
  await act(async () => { detailsOffer.value = { tabId: id, url: "", host: "shop.example" }; await settle(); });
  expect(document.querySelector(".details-chip")).not.toBeNull();
  await more();
  await act(async () => { row("Fill in your details…")?.click(); await settle(); });
  expect(openList).toHaveBeenLastCalledWith(expect.objectContaining({ tabId: id }));
  const hidden = await open("https://shop.example/private", { private: true });
  await pressBand("menu:details");
  expect(openList).toHaveBeenLastCalledWith(expect.objectContaining({ tabId: hidden }));
});

it("where there is no page to fill the row opens the details themselves, and an agent's tab is never filled", async () => {
  await turn(true);
  await open("mini://newtab"); await more(false);
  await act(async () => { row("Your details…")?.click(); await settle(); });
  expect(detailsDialog.value).toEqual({});
  await open("https://shop.example/agent", { agent: true });
  await pressBand("menu:details");
  expect(openList).not.toHaveBeenCalled();
});
