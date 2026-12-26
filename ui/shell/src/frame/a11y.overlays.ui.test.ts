// @vitest-environment happy-dom
// What a screen reader is given in the shell's overlays: the command bar's instructions and count, the inbox and the
// offline panel as dialogs, not menus.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { formatShortcut } from "@mini/kit";
import { api } from "../api/client";
import { SAID_AFTER_MS } from "../pages/common/said";
import { inboxItems, inboxOpen } from "../state/inbox";
import { emptyLayout } from "../state/layout";
import { labPremended, resetLabsForTest } from "../state/labs";
import { resetOffline } from "../state/offline";
import { apps, contexts, layout, paletteOpen } from "../state/store";
import { must } from "../testSupport";
import { FrameInbox } from "./Inbox";
import { OfflineChip } from "./OfflineChip";
import { ShortcutsSheet } from "./Overlays";
import { Palette } from "./Palette";

vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn(async () => ({ status: "ok" })) } };
});

let root: HTMLElement;
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const flush = async () => { for (let i = 0; i < 6; i++) await wait(0); };
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = []; layout.value = emptyLayout(); contexts.value = null; inboxItems.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { paletteOpen.value = false; inboxOpen.value = false; render(null, root); }); root.remove();
  resetOffline(); resetLabsForTest(); Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

it("the command bar explains its keys in words, reads no key signs in a row, and counts once the typing stops", async () => {
  paletteOpen.value = true;
  act(() => render(h(Palette, {}), root));
  await flush();
  const input = must(root.querySelector<HTMLInputElement>(".pal-head input"));
  const hint = (input.getAttribute("aria-describedby") ?? "").split(" ").map((id) => must(document.getElementById(id)).textContent).join(" ");
  expect(hint).toMatch(/^Up and Down move, (Return|Enter) is .+, Escape is close\.$/);
  expect(hint).not.toMatch(/[↑↓↵⇥⌥]/);
  const row = must(root.querySelector<HTMLElement>('[role="option"][aria-selected="true"]'));
  expect([...row.querySelectorAll(".kbd")].filter((k) => k.textContent === formatShortcut("Enter")).map((k) => !!k.closest('[aria-hidden="true"]'))).toEqual([true]);
  const said = () => [...root.querySelectorAll('.sr-only[role="status"]')].map((x) => x.textContent).join("");
  await wait(SAID_AFTER_MS + 60);
  expect(said()).toMatch(/\d+ results?/);
  act(() => { input.value = "set"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await wait(20);
  act(() => { input.value = "sett"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const before = said();
  await wait(SAID_AFTER_MS / 2);
  expect(said()).toBe(before);
  await wait(SAID_AFTER_MS);
  expect(said()).not.toBe(before);
});

it("the inbox is one dialog, not a dialog inside a menu", () => {
  act(() => render(h(FrameInbox, {}), root));
  act(() => { inboxOpen.value = true; });
  const named = [...document.querySelectorAll('[aria-label="Inbox"]')].filter((x) => x.getAttribute("role") !== "tablist");
  expect(named.map((x) => x.getAttribute("role"))).toEqual(["dialog"]);
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("the offline panel is a dialog that takes the focus, so what happened is read when it opens", async () => {
  vi.spyOn(api, "policy").mockResolvedValue({ org: "o1", fetchedAt: null } as never);
  labPremended.value = true;
  act(() => { render(h(OfflineChip, {}), root); });
  await act(async () => { Object.defineProperty(navigator, "onLine", { value: false, configurable: true }); window.dispatchEvent(new Event("offline")); });
  await flush();
  act(() => { must(document.querySelector<HTMLButtonElement>('[data-testid="offline-chip"]')).click(); });
  await wait(60);
  const panel = must(document.querySelector('[data-testid="offline-panel"]'));
  expect(panel.closest('[role="dialog"]')?.getAttribute("aria-label")).toBe("You’re offline");
  expect(document.activeElement).toBe(panel);
});

it("the shortcuts list pairs each action with its keys, says the keys in words and counts what a search leaves", async () => {
  act(() => render(h(ShortcutsSheet, {}), root));
  await flush();
  const pairs = [...document.querySelectorAll(".sc-grid dt")].map((t) => [t.textContent, t.nextElementSibling?.tagName]);
  expect(pairs.length).toBeGreaterThan(5);
  expect(pairs.every(([, d]) => d === "DD")).toBe(true);
  const close = must([...document.querySelectorAll(".sc-grid dt")].find((t) => t.textContent === "Close view"));
  expect(must(close.nextElementSibling?.querySelector('[role="img"]')).getAttribute("aria-label")).toMatch(/^(Control|Command) W$/);
  const find = must(document.querySelector<HTMLInputElement>('input[aria-label="Find a binding"]'));
  act(() => { find.value = "close view"; find.dispatchEvent(new Event("input", { bubbles: true })); });
  await wait(SAID_AFTER_MS + 60);
  expect([...document.querySelectorAll('[role="status"]')].map((x) => x.textContent ?? "").some((t) => /^\d+ actions? match(es)?$/.test(t))).toBe(true);
});
