// "Fill in with my details": the row waits under More… only on a page with a form, found by one look as the menu opens, here and in the
// band's menu; and never in a tab an agent opened.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const { answer, asked } = vi.hoisted(() => ({ answer: { fields: [] as unknown[] }, asked: vi.fn() }));
vi.mock("./MyDetailsDialog", () => ({ MyDetailsDialog: () => null }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: () => {} }));
vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), evalIn: async (id: string) => { asked(id); return { url: "x", lang: "en", at: -1, fields: answer.fields }; } }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { detailsDialog } from "../detailsDialog";
import { formFound } from "../myDetailsOffer";
import { onFrameLoad, pages } from "../pages";
import { boot, dispatch, uid } from "../state";

const ROW = "Fill in with my details…";
const field = (name: string) => ({ key: name, tag: "input", type: "text", name, filled: false, seen: true });
// biome-ignore lint/suspicious/noExplicitAny: a band command's input and answer are whatever that command takes
const handlers = new Map<string, (input: any) => any>();
let root: HTMLElement;
let spy: { mockRestore(): void };
const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, extra: { agent?: boolean } = {}) => {
  const id = uid("tab");
  await act(async () => { await dispatch({ type: "open", id, url, private: false, agent: !!extra.agent, activate: true, now: Date.now() }); await settle(); });
  // happy-dom loads no frame, so the page is said to have finished.
  for (let i = 0; i < 10 && (!i || pages.value[id]?.loading); i++) await act(async () => { onFrameLoad(id); await settle(); });
  asked.mockClear();
  return id;
};
const band = (id: string) => act(async () => { await handlers.get("toolbar.item")?.({ id }); await settle(); });
const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === label);
const more = async () => {
  await act(async () => { (document.querySelector('.br-bar button[aria-label="More"]') as HTMLElement).click(); await settle(); });
  expect(row(ROW)).toBeUndefined();
  await act(async () => { row("More…")?.click(); await settle(); });
};

// What reads a form loads on the first look; here it is loaded before, so that a short wait is enough.
beforeAll(async () => { await import("../core/formFields"); await import("../core/formFillScript"); });
beforeEach(async () => {
  handlers.clear(); detailsDialog.value = null; formFound.value = null; answer.fields = [field("email"), field("city")];
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); detailsDialog.value = null; document.body.innerHTML = ""; });

it("waits under More… on a page with a form, and opens for the tab in front", async () => {
  const id = await open("https://shop.example/pay");
  expect(asked).not.toHaveBeenCalledWith(id);
  await more();
  await act(async () => { row(ROW)?.click(); await settle(); });
  expect(detailsDialog.value).toEqual({ tabId: id });
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("is not there on a page without one", async () => {
  answer.fields = [field("q"), field("email")];
  await open("https://news.example/");
  await more();
  expect(row(ROW)).toBeUndefined();
});

it("opens from the band's menu once that menu has looked, and never for an agent's tab", async () => {
  const id = await open("https://shop.example/pay");
  await band("menu:fillDetails");
  expect(detailsDialog.value).toBeNull();
  await band("menuOpened");
  await band("menu:fillDetails");
  expect(detailsDialog.value).toEqual({ tabId: id });
  detailsDialog.value = null;
  const agent = await open("https://shop.example/agent", { agent: true });
  await band("menuOpened");
  await band("menu:fillDetails");
  expect(asked).not.toHaveBeenCalledWith(agent);
  expect(detailsDialog.value).toBeNull();
});
