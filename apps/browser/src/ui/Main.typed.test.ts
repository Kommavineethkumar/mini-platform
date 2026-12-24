// Keep what you type (Labs) in the Browser's own bar and menu: nothing with the switch off; on, a chip on the tab whose page lost words,
// one row under More…, and the switch in Site information, never for a private or an agent's tab.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const start = vi.fn(), stop = vi.fn(async () => {});
vi.mock("../typed", () => ({ startTyped: start, stopTyped: stop }));
vi.mock("./TypedPanel", () => ({ TypedPanel: () => null, TypedChip: ({ onOpen }: { onOpen(e: Element): void }) => h("button", { type: "button", class: "typed-chip", onClick: (e: Event) => onOpen(e.currentTarget as Element) }, "Bring back what you typed") }));
vi.mock("./TypedDialog", () => ({ TypedDialog: () => null }));
vi.mock("./TypedSection", () => ({ TypedSection: () => h("div", { class: "ty-sec" }) }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: () => {} }));

import { Main } from "./Main";
import { openMenuGroup } from "../test-support/moreMenu";
import { ready as init, mini } from "../mini";
import { boot, dispatch, settings, uid } from "../state";
import { typedList, typedOffer, typedPanel } from "../typedGate";

// biome-ignore lint/suspicious/noExplicitAny: a band command's input and answer are whatever that command takes
const handlers = new Map<string, (input: unknown) => unknown>();
let root: HTMLElement, spy: { mockRestore(): void };
const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, extra: { private?: boolean; agent?: boolean } = {}) => { const id = uid("tab"); await act(async () => { await dispatch({ type: "open", id, url, private: !!extra.private, agent: !!extra.agent, activate: true, now: Date.now() }); await settle(); }); return id; };
const turn = (on: boolean) => act(async () => { settings.value = { ...settings.value, labsTyped: on }; await settle(); });
const press = (id: string) => act(async () => { await handlers.get("toolbar.item")?.({ id }); await settle(); });
const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === label);
const more = async () => { await act(async () => { (document.querySelector('.br-bar button[aria-label="More"]') as HTMLElement).click(); await settle(); }); await act(async () => { row("More…")?.click(); await settle(); }); };
const offer = (tabId: string) => act(async () => { typedOffer.value = { tabId, url: "", host: "a.example", offers: [] }; await settle(); });

beforeEach(async () => {
  handlers.clear(); start.mockClear(); stop.mockClear();
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
});
afterEach(async () => { await turn(false); typedList.value = false; render(null, root); root.remove(); spy.mockRestore(); document.body.innerHTML = ""; });

it("with the switch off runs nothing, has no row, and no press does anything", async () => {
  await open("https://a.example/post"); await more(); expect(row("Things you typed…")).toBeUndefined();
  await press("menu:typed"); await press("typed"); expect(typedList.value).toBe(false); expect(typedPanel.value).toBeNull(); expect(start).not.toHaveBeenCalled();
});
it("on, shows the chip on the tab that lost words, and the row opens the list", async () => {
  await turn(true); expect(start).toHaveBeenCalledOnce();
  const id = await open("https://a.example/post"); await offer("another"); expect(document.querySelector(".typed-chip")).toBeNull();
  await offer(id); await act(async () => { document.querySelector<HTMLElement>(".typed-chip")?.click(); }); expect(typedPanel.value?.tabId).toBe(id);
  await act(async () => { typedPanel.value = null; }); await press("typed"); expect(typedPanel.value).toMatchObject({ tabId: id });
  await more(); await openMenuGroup("More for this page"); await act(async () => { row("Things you typed…")?.click(); await settle(); }); expect(typedList.value).toBe(true);
  await turn(false); expect(stop).toHaveBeenCalled(); expect([typedList.value, typedPanel.value, typedOffer.value]).toEqual([false, null, null]);
});
