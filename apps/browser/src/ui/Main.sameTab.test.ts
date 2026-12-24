// A link goes to the page you already have open (Labs) in the running Browser: an `open.url` intent, with the switch on and off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../mini", async (orig) => ({ ...(await orig<typeof import("../mini")>()), standalone: false }));

import { Main } from "./Main";
import { mini, ready as init } from "../mini";
import { boot, dispatch, settings, tabs } from "../state";

const URL_A = "https://same-tab.invalid/a";
let root: HTMLElement;
let send: (i: unknown) => void = () => {};
const say = vi.fn();
const wait = () => new Promise((r) => setTimeout(r, 30));
const link = (url: string) => act(async () => { send({ intent: "open.url", data: { url }, from: "dev.mini.notes" }); await wait(); });
const showing = () => tabs.value.tabs.filter((t) => t.url.startsWith("https://"));

beforeEach(async () => {
  await init(); await boot({ wipePrivate: false });
  const on = mini.on.bind(mini);
  vi.spyOn(mini, "on").mockImplementation(((event: string, fn: (i: unknown) => void) => {
    if (event !== "intent") return on(event as "command", fn as never);
    send = fn; return () => {};
  }) as typeof mini.on);
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Main, { say }), root); await wait(); });
  await act(async () => {
    await dispatch({ type: "open", id: "a", url: `${URL_A}?utm_source=x`, now: 1, activate: true });
    await dispatch({ type: "open", id: "b", url: "https://same-tab.invalid/b", now: 2, activate: true });
  });
});
afterEach(async () => {
  render(null, root); vi.restoreAllMocks(); say.mockClear(); document.body.innerHTML = "";
  settings.value = { ...settings.value, labsSameTab: false };
  for (const t of tabs.value.tabs) await dispatch({ type: "close", id: t.id });
});

it("goes to the open tab with the switch on, and says so", async () => {
  settings.value = { ...settings.value, labsSameTab: true };
  await link(URL_A);
  expect(tabs.value.activeId).toBe("a");
  expect(showing()).toHaveLength(2);
  expect(say).toHaveBeenCalledExactlyOnceWith("This page was already open", expect.objectContaining({ label: "Open another copy" }));
});

it("opens one more tab with the switch off", async () => {
  await link(URL_A);
  expect(showing()).toHaveLength(3);
  expect(say).not.toHaveBeenCalled();
});
