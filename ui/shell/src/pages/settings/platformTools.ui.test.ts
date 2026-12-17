// @vitest-environment happy-dom
// Settings › Connected agents › What agents can do with Mini: installed, switched off and not installed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CAPABILITY_GUIDE, PLATFORM_APP_ID } from "@mini/types";
import { api } from "../../api/client";
import { apps } from "../../state";
import { appInventoryRefresh, contexts } from "../../state/store";
import type { PageProps } from "../common/shell";
import { Agents } from "./Agents";
import { platformAbilities } from "./platformToolsModel";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; apps.value = []; vi.restoreAllMocks(); });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
const app = (id: string, enabled = true) => ({ id, enabled, manifest: { id, name: id, version: "1.0.0" } }) as unknown as (typeof apps.value)[number];

const mount = async (installed: (typeof apps.value), params: Record<string, unknown> = {}) => {
  apps.value = installed;
  vi.spyOn(api, "agents").mockResolvedValue([]);
  vi.spyOn(api, "actions").mockResolvedValue([]);
  const navigate = vi.fn();
  act(() => { render(h(Agents, { navigate, openApp: () => {}, toast: vi.fn(), params } as unknown as PageProps), root); });
  await settle();
  return { navigate };
};
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing element"); return v; };
const card = () => must(root.querySelector<HTMLElement>('[data-setting="agent-abilities"]'));
const button = (label: string) => [...card().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const click = async (el: HTMLElement | null | undefined) => { act(() => { el?.click(); }); await settle(); };
// An action id, a tool name or a capability id never reaches the screen.
const expectNoIds = (text: string) => {
  expect(text).not.toMatch(/platform\.|platform__|\bv1\b|dev\.mini/);
  for (const g of Object.values(CAPABILITY_GUIDE)) if (g.id.includes(".")) expect(text, g.id).not.toContain(g.id);
};

describe("Platform tools installed", () => {
  it("says it is on, with the list behind one disclosure and no primary button", async () => {
    await mount([app("dev.mini.notes"), app(PLATFORM_APP_ID)]);
    expect(card().querySelector("h3")?.textContent).toBe("What agents can do with Mini");
    expect(card().textContent).toContain("Platform tools is on");
    expect(card().textContent).toContain("Your agent, and any outside agent you connect, can use what Mini itself can do.");
    const disc = must(card().querySelector<HTMLDetailsElement>('details[data-more="agent-abilities"]'));
    expect(disc.open).toBe(false);
    expect(disc.querySelector("summary")?.textContent).toBe("Show what agents can do");
    const items = [...disc.querySelectorAll("li")];
    expect(items.map((li) => li.querySelector("b")?.textContent)).toEqual(platformAbilities().map((a) => a.title));
    expect(items.map((li) => li.querySelector("b")?.textContent)).toContain("Run a program");
    expect(card().querySelector(".btn.primary")).toBeNull();
    expect(button("Add Platform tools")).toBeUndefined();
    expectNoIds(card().textContent ?? "");
    // Few enough rows for a settings card: the list is one disclosure.
    expect(card().querySelectorAll(":scope > .set-row").length).toBeLessThanOrEqual(6);
  });

  it("says Mini asks first, with a way to the rules", async () => {
    const { navigate } = await mount([app(PLATFORM_APP_ID)]);
    expect(card().textContent).toContain("Mini still asks you first before an agent reaches outside Mini or runs a program.");
    await click(button("Open rules"));
    expect(navigate).toHaveBeenCalledWith("settings", { section: "agent", row: "rules" });
  });

  it("opens the list when a search or a link lands on it", async () => {
    await mount([app(PLATFORM_APP_ID)], { row: "agent-abilities-list" });
    expect(must(card().querySelector<HTMLDetailsElement>('details[data-more="agent-abilities"]')).open).toBe(true);
    expect(card().querySelector('[data-setting="agent-abilities-list"]')).not.toBeNull();
  });
});

describe("Platform tools not installed", () => {
  it("says so in one sentence and offers one button that opens the app in the Library", async () => {
    const { navigate } = await mount([app("dev.mini.notes")]);
    expect(card().textContent).toContain("Platform tools is not added");
    expect(card().textContent).toContain("Agents cannot use Mini's own abilities yet.");
    expect(card().textContent).toContain("Mini still asks you first");
    expect(card().querySelector("details")).toBeNull();
    expect(card().querySelectorAll("button").length).toBe(1);
    expect(card().querySelectorAll(".btn.primary").length).toBe(1);
    expectNoIds(card().textContent ?? "");
    await click(button("Add Platform tools"));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith("library", { tab: "apps", show: PLATFORM_APP_ID });
  });

  it("switched off: the button opens the app's own page, where it is turned on", async () => {
    const { navigate } = await mount([app(PLATFORM_APP_ID, false)]);
    expect(card().textContent).toContain("Platform tools is switched off");
    expect(card().querySelector("details")).toBeNull();
    await click(button("Turn on Platform tools"));
    expect(navigate).toHaveBeenCalledWith("library", { appId: PLATFORM_APP_ID });
  });
});

it("labels only the current unconfirmed Platform tools inventory as checking or unavailable", async () => {
  const priorContexts = contexts.peek(), priorInventory = appInventoryRefresh.peek();
  const here = { workspace: "local:platform-test" };
  const away = { workspace: "local:other-test" };
  const status = () => card().querySelector('[data-setting="platform-tools"] [role="status"]')?.textContent;
  try {
    contexts.value = { active: here, accounts: [], local: [{ id: here.workspace, name: "Current" }, { id: away.workspace, name: "Other" }] };
    appInventoryRefresh.value = { context: { ...here }, kind: "checking" };
    const { navigate } = await mount([]);
    expect(status()).toContain("Checking whether Platform tools is installed");
    expect(button("Add Platform tools")).toBeUndefined();
    expect(card().textContent).not.toContain("not added");
    await act(() => { appInventoryRefresh.value = { context: { ...here }, kind: "unavailable" }; });
    expect(status()).toContain("could not confirm whether Platform tools is installed");
    expect(button("Add Platform tools")).toBeUndefined();

    // A failed read is also not confirmation that a cached enabled entry is still installed.
    await act(() => { apps.value = [app(PLATFORM_APP_ID)]; });
    expect(card().textContent).not.toContain("Platform tools is on");
    expect(status()).toContain("could not confirm");
    expect(button("Open rules")).toBeUndefined();

    await act(() => { appInventoryRefresh.value = { context: away, kind: "checking" }; });
    expect(status()).toBeUndefined();
    expect(card().textContent).toContain("Platform tools is on");
    expect(button("Open rules")).toBeDefined();
    expect(navigate).not.toHaveBeenCalled();
  } finally {
    contexts.value = priorContexts;
    appInventoryRefresh.value = priorInventory;
  }
});
