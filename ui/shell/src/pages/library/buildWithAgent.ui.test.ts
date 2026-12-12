// @vitest-environment happy-dom
// Library's "Build with the Agent" button: the Create entry for the mini-app skill. Only when the Agent app is installed and on.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout } from "../../state/store";
import { AGENT_APP, AGENT_BUILD_DRAFT } from "../../state/builderHook";
import { LibraryPage } from "./index";

const agent = (enabled: boolean) => ({ id: AGENT_APP, enabled, scope: { kind: "local" }, manifest: { name: "Agent", category: "developer", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Agent", slots: ["pane"] }] } }) as never;
let root: HTMLElement;
const button = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Build with the Agent");
const mount = async () => { await act(async () => { render(h(LibraryPage, { navigate: vi.fn(), params: {} } as never), root); await new Promise((r) => setTimeout(r, 0)); }); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = []; layout.value = { mode: 1, items: [] };
});
afterEach(() => { render(null, root); root.remove(); apps.value = []; layout.value = { mode: 1, items: [] }; vi.unstubAllGlobals(); });

it("has no Build with the Agent button when the Agent is missing or off", async () => {
  await mount();
  expect(button()).toBeUndefined();
  apps.value = [agent(false)];
  await mount();
  expect(button()).toBeUndefined();
});

it("opens the Agent on the unsent build draft from the button", async () => {
  apps.value = [agent(true)];
  await mount();
  expect(button()).toBeDefined();
  await act(async () => { button()?.click(); });
  const item = layout.value.items.find((i) => i.appId === AGENT_APP);
  expect(item?.params).toMatchObject({ prefill: AGENT_BUILD_DRAFT, source: "builder" });
  expect(item?.params).not.toHaveProperty("send");
});
