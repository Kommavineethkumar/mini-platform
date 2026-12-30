// Point it out to the Agent (Labs): a press of the band's menu entry reaches the flow, with the tab that was showing, only with the
// switch on and for a tab that may be read. (Which menus list the entry is covered by core/toolbar.test.ts.)
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const pointOutElement = vi.hoisted(() => vi.fn(async (_tabId: string): Promise<string> => "cancelled"));
const tellPointOutcome = vi.hoisted(() => vi.fn());
vi.mock("./DesignPickDialog", async (orig) => ({ ...(await orig<typeof import("./DesignPickDialog")>()), tellPointOutcome }));
vi.mock("../designPick", async (orig) => ({ ...(await orig<typeof import("../designPick")>()), pointOutElement }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: () => {} }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { activeTab, boot, dispatch, settings, uid } from "../state";

// Resolve the mocked lazy modules before the toolbar handler runs, so its default assertion wait does not include module startup.
const dialogModule = await import("./DesignPickDialog");
const flowModule = await import("../designPick");

const handlers = new Map<string, (input: unknown) => unknown>();
let root: HTMLElement;
let spy: { mockRestore(): void };

const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, extra: { private?: boolean; agent?: boolean } = {}) => {
  const id = uid("tab");
  await act(async () => { await dispatch({ type: "open", id, url, private: !!extra.private, agent: !!extra.agent, activate: true, now: Date.now() }); await settle(); });
  return id;
};
const press = async (id: string) => { await act(async () => { await handlers.get("toolbar.item")?.({ id }); await settle(); }); };
const turn = async (on: boolean) => { await act(async () => { settings.value = { ...settings.peek(), labsDesignPick: on }; await settle(); }); };
beforeEach(async () => {
  handlers.clear(); pointOutElement.mockReset().mockResolvedValue("cancelled");
  expect(dialogModule.tellPointOutcome).toBe(tellPointOutcome);
  expect(flowModule.pointOutElement).toBe(pointOutElement);
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  tellPointOutcome.mockReset();
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
  await act(async () => { await handlers.get("toolbar.hosted")?.({ on: true, tabs: false }); await settle(); });
});
afterEach(() => {
  render(null, root); root.remove(); spy.mockRestore();
  settings.value = { ...settings.peek(), labsDesignPick: false };
  document.body.innerHTML = "";
});

it("does nothing on a stray press while the switch is off", async () => {
  await open("https://example.com/pricing");
  await press("menu:designPick");
  expect(pointOutElement).not.toHaveBeenCalled();
});

it("picks on the tab that is showing once the switch is on", async () => {
  const id = await open("https://example.com/pricing");
  await turn(true);
  await press("menu:designPick");
  await vi.waitFor(() => expect(pointOutElement).toHaveBeenCalledTimes(1));
  expect(pointOutElement).toHaveBeenCalledWith(id);
  expect(activeTab.value?.id).toBe(id);
  await vi.waitFor(() => expect(tellPointOutcome).toHaveBeenLastCalledWith("cancelled"));
});

it("never picks on a private tab, one an agent holds, or a page that is not a website", async () => {
  await turn(true);
  await open("https://example.com/private", { private: true });
  await press("menu:designPick");
  await open("https://example.com/agent", { agent: true });
  await press("menu:designPick");
  await open("mini://newtab");
  await press("menu:designPick");
  await settle();
  expect(pointOutElement).not.toHaveBeenCalled();
});

it("hands each outcome to the dialog, which says what happened", async () => {
  await open("https://example.com/pricing");
  await turn(true);
  pointOutElement.mockResolvedValueOnce("unavailable");
  await press("menu:designPick");
  await vi.waitFor(() => expect(tellPointOutcome).toHaveBeenLastCalledWith("unavailable"));
  pointOutElement.mockResolvedValueOnce("unreadable");
  await press("menu:designPick");
  await vi.waitFor(() => expect(tellPointOutcome).toHaveBeenLastCalledWith("unreadable"));
});
