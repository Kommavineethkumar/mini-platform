// "Open beside" (Option-Enter in the address field): a second Browser beside this one, with its own copy of the page. Asked for by
// address alone, the shell gave it to the Browser that was open, which went there in place.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: () => {} }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { boot, dispatch, tabs, uid } from "../state";

const handlers = new Map<string, (input: unknown) => unknown>();
const openView = vi.fn();
const ui = mini.ui;
let root: HTMLElement, spy: { mockRestore(): void };
const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, isPrivate = false) => { const id = uid("tab"); await act(async () => { await dispatch({ type: "open", id, url, private: isPrivate, activate: true, now: Date.now() }); await settle(); }); return id; };
const optionEnter = (text: string) => act(async () => { await handlers.get("toolbar.commit")?.({ text, alt: true }); await settle(); });

beforeEach(async () => {
  handlers.clear(); openView.mockClear();
  await init(); await boot({ wipePrivate: false });
  const handle = mini.handle.bind(mini);
  spy = vi.spyOn(mini, "handle").mockImplementation((name, fn) => { handlers.set(name, fn as (input: unknown) => unknown); return handle(name, fn); });
  Object.defineProperty(mini, "ui", { configurable: true, value: new Proxy(ui, { get: (target, field) => (field === "openView" ? openView : Reflect.get(target, field)) }) });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); Object.defineProperty(mini, "ui", { configurable: true, value: ui }); document.body.innerHTML = ""; });

it("opens a Browser of its own beside this one", async () => {
  await open("https://a.example/");
  await optionEnter("https://b.example/page");
  expect(openView).toHaveBeenCalledExactlyOnceWith({ view: "main", slot: "pane", newInstance: true, params: { url: "https://b.example/page", fresh: true } });
});

it("keeps a private tab's page private", async () => {
  const from = await open("https://a.example/", true);
  await optionEnter("https://b.example/page");
  expect(openView).not.toHaveBeenCalled();
  expect(tabs.value.tabs.filter((t) => t.url === "https://b.example/page")).toMatchObject([{ private: true }]);
  expect(tabs.value.tabs.some((t) => t.id === from)).toBe(true);
});
