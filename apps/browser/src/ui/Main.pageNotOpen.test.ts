// A page that never opened has no connection: the address bar's button and Site information say so instead of "Connection is secure".
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Tab } from "../core/types";

vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), startPageEffects: () => [] }));

import { Main } from "./Main";
import { ready as init } from "../mini";
import { pages } from "../pages";
import { blockedTabs } from "../orgPolicy";
import { tabs } from "../state";

const page = (url: string): Tab => ({ id: "t", url, title: "Fixture", pinned: false, private: false, agent: false, lastActive: 1 });
let root: HTMLDivElement;
const show = async (url: string) => {
  tabs.value = { ...tabs.peek(), tabs: [page(url)], activeId: "t" };
  pages.value = { t: { loading: false } };
  await act(() => { render(h(Main, {}), root); });
};
const lock = () => {
  const el = root.querySelector<HTMLButtonElement>('button[aria-label$="Site information"]');
  if (!el) throw new Error("no Site information button");
  return el;
};
const state = () => document.body.querySelector(".site-state")?.textContent;

beforeEach(async () => { await init(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); pages.value = {}; blockedTabs.value = {}; });

it("says a page that did not open isn't open, and calls it secure again once it is", async () => {
  await show("https://down.fixture.invalid/");
  expect(lock().getAttribute("aria-label")).toBe("Connection is secure. Site information");
  await act(() => { pages.value = { t: { loading: false, failed: "ERR_CONNECTION_REFUSED" } }; });
  expect(lock().getAttribute("aria-label")).toBe("This page isn’t open. Site information");
  await act(() => { lock().click(); });
  expect(state()).toBe("This page isn’t open, so there is no connection to check");
  await act(() => { pages.value = { t: { loading: false } }; });
  expect(state()).toBe("Connection is secure");
  expect(lock().getAttribute("aria-label")).toBe("Connection is secure. Site information");
});

it("does not call an http page that never opened Not secure", async () => {
  await show("http://down.fixture.invalid/");
  expect(root.querySelector(".omni-warn")?.textContent).toBe("Not secure");
  await act(() => { pages.value = { t: { loading: false, failed: "ERR_CONNECTION_REFUSED" } }; });
  expect(root.querySelector(".omni-warn")).toBeNull();
});

it("answers for the tab in front, not the one before it", async () => {
  await show("https://down.fixture.invalid/");
  const other = { ...page("https://up.fixture.invalid/"), id: "u" };
  await act(() => { pages.value = { t: { loading: false, failed: "ERR_CONNECTION_REFUSED" }, u: { loading: false } }; tabs.value = { ...tabs.peek(), tabs: [...tabs.peek().tabs, other] }; });
  await act(() => { tabs.value = { ...tabs.peek(), activeId: "u" }; });
  expect(lock().getAttribute("aria-label")).toBe("Connection is secure. Site information");
  await act(() => { tabs.value = { ...tabs.peek(), activeId: "t" }; });
  expect(lock().getAttribute("aria-label")).toBe("This page isn’t open. Site information");
});

it("says a page is still opening until its site answers, and never calls it secure before that", async () => {
  await show("https://slow.fixture.invalid/");
  await act(() => { pages.value = { t: { loading: true, unanswered: true, loadStart: Date.now() } }; });
  expect(lock().getAttribute("aria-label")).toBe("This page is still opening. Site information");
  await act(() => { lock().click(); });
  expect(state()).toBe("This page is still opening. Its connection can be checked once the site answers");
  // The site answered: what is left to load does not change what the connection is.
  await act(() => { pages.value = { t: { loading: true, loadStart: Date.now() } }; });
  expect(state()).toBe("Connection is secure");
  await act(() => { pages.value = { t: { loading: false, stopped: true } }; });
  expect(lock().getAttribute("aria-label")).toBe("This page isn’t open. Site information");
});
