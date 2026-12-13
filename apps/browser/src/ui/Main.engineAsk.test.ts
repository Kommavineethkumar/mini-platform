import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Tab } from "../core/types";

const acceptEngine = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>(async () => {}));
const alwaysEngine = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>(async () => {}));
const declineEngine = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>(async () => {}));
vi.mock("../pages", async (orig) => ({
  ...(await orig<typeof import("../pages")>()),
  startPageEffects: () => [], acceptEngine, alwaysEngine, declineEngine,
}));

import { Main } from "./Main";
import { ready as init } from "../mini";
import { pages } from "../pages";
import { tabs } from "../state";

const fixtureTab = (id: string, host: string): Tab => ({
  id, url: `https://${host}/article`, title: host, pinned: false, private: false, agent: false, lastActive: 1,
});
let root: HTMLDivElement;
const oldHost = "original-engine.fixture.invalid";
const newHost = "replacement-engine.fixture.invalid";
const question = { host: oldHost, engine: "chromium" };

beforeEach(async () => {
  await init();
  root = document.createElement("div");
  document.body.append(root);
  acceptEngine.mockClear();
  alwaysEngine.mockClear();
  declineEngine.mockClear();
  tabs.value = { ...tabs.peek(), tabs: [fixtureTab("source", oldHost), fixtureTab("other", newHost)], activeId: "source" };
  pages.value = { source: { loading: false, askEngine: question } };
  await act(() => { render(h(Main, {}), root); });
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  pages.value = {};
});

it.each([
  ["Always", "another site"],
  ["Once", "different engine question"],
  ["Stay", "another tab"],
] as const)("keeps the Browser engine question's %s action on the reviewed site and engine (%s)", async (label, change) => {
  const action = () => {
    const button = [...root.querySelectorAll("button")].find(button => {
      const text = button.textContent?.trim() ?? "";
      return label === "Always" ? text.startsWith("Always open this site") : label === "Once" ? text.endsWith(" once") : text === "Stay here";
    });
    if (!button) throw new Error(`No ${label} control in engine question`);
    return button;
  };
  const stale = action();
  const selected = change === "another tab" ? "other" : "source";
  await act(() => {
    if (change === "another tab") tabs.value = { ...tabs.peek(), activeId: selected };
    else if (change === "another site") tabs.value = { ...tabs.peek(), tabs: tabs.peek().tabs.map(tab => tab.id === selected ? fixtureTab(selected, newHost) : tab) };
    const next = change === "different engine question" ? { ...question, engine: "firefox" } : { host: newHost, engine: "chromium" };
    pages.value = { ...pages.peek(), [selected]: { loading: false, askEngine: next } };
    stale.click();
  });
  expect(acceptEngine).not.toHaveBeenCalled();
  expect(alwaysEngine).not.toHaveBeenCalled();
  expect(declineEngine).not.toHaveBeenCalled();
  await act(() => { action().click(); });
  const receipt = label === "Always" ? alwaysEngine : label === "Once" ? acceptEngine : declineEngine;
  expect(receipt).toHaveBeenCalledExactlyOnceWith(selected);
});
