// @vitest-environment happy-dom
// Quiet indicators in the top bar (declutter WP-5, docs/dev/SIMPLE_FIRST.md): Voice and the Inbox bell rest hidden with
// `data-rest="hover"` but stay in the DOM and in the tab order; they lose the mark once they apply (the mic is live, mail is
// unread). The idle island is a dot whose "Mini" word is only for screen readers, and the Relay chip is absent when idle.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const counts = vi.hoisted(() => ({ unread: null as null | { value: number }, needs: null as null | { value: unknown[] } }));
vi.mock("../state/inbox", async (orig) => {
  const m = await orig<typeof import("../state/inbox")>();
  const { signal: s } = await import("@preact/signals");
  counts.unread = s(0);
  return { ...m, inboxUnread: counts.unread, wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) };
});
vi.mock("../state/agentAttention", async (orig) => {
  const m = await orig<typeof import("../state/agentAttention")>();
  const { signal: s } = await import("@preact/signals");
  counts.needs = s([]);
  return { ...m, agentInbox: counts.needs, wireAgentAttention: vi.fn() };
});
vi.mock("./voice/start", async (orig) => ({ ...(await orig<typeof import("./voice/start")>()), voiceAvailable: () => true, startVoice: vi.fn() }));

import { IslandView } from "./Island";
import { TopbarInbox } from "./Inbox";
import { RelayIndicator } from "./RelayIndicator";
import { micActive } from "./micRuntime";
import { inboxOpen } from "../state/inbox";
import { topbarVoiceButton } from "../state/store";
import type { useRelayStatus } from "../pages/relay/useRelayStatus";
import { must } from "../testSupport";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  topbarVoiceButton.value = true; inboxOpen.value = false; micActive.value = null;
  if (counts.unread) counts.unread.value = 0;
  if (counts.needs) counts.needs.value = [];
});
afterEach(() => { act(() => { inboxOpen.value = false; micActive.value = null; render(null, root); }); root.remove(); });

const focusable = (el: HTMLElement) => {
  expect(el.isConnected).toBe(true);
  expect(el.hasAttribute("disabled")).toBe(false);
  expect(el.tabIndex).toBeGreaterThanOrEqual(0);
  el.focus();
  expect(document.activeElement).toBe(el);
};

it("rests Voice hidden but reachable on an idle island, and shows it while the mic is live", () => {
  act(() => render(h(IslandView, {}), root));
  const wrap = must(root.querySelector<HTMLElement>(".island-wrap"));
  expect(wrap.hasAttribute("data-rest-scope")).toBe(true);
  const island = must(root.querySelector<HTMLElement>("button.island"));
  expect(island.hasAttribute("data-idle")).toBe(true);
  // The word stays for screen readers and tests, hidden from the eye.
  const word = must(island.querySelector<HTMLElement>(".isl-idle-t"));
  expect(word.textContent).toBe("Mini");
  expect(word.classList.contains("sr-only")).toBe(true);
  const voice = must(root.querySelector<HTMLButtonElement>('button.voice[aria-label="Start voice"]'));
  expect(voice.getAttribute("data-rest")).toBe("hover");
  focusable(voice);
  act(() => { micActive.value = { appId: "mini.voice", since: 0 }; });
  expect(must(root.querySelector<HTMLElement>("button.voice")).hasAttribute("data-rest")).toBe(false);
  expect(root.querySelector('[data-testid="mic-live"]')).not.toBeNull();
});

it("rests the bell hidden with nothing unread, and shows a quiet count or a needs dot once something arrives", () => {
  act(() => render(h(TopbarInbox, {}), root));
  const wrap = must(root.querySelector<HTMLElement>(".tb-inbox-wrap"));
  expect(wrap.hasAttribute("data-rest-scope")).toBe(true);
  const bell = () => must(root.querySelector<HTMLButtonElement>("button.tb-inbox"));
  expect(bell().getAttribute("data-rest")).toBe("hover");
  expect(bell().getAttribute("aria-label")).toBe("Inbox");
  focusable(bell());
  expect(root.querySelector(".quiet-n, .quiet-dot, .tb-inbox-badge")).toBeNull();

  act(() => { must(counts.unread).value = 7; });
  expect(bell().hasAttribute("data-rest")).toBe(false);
  expect(bell().getAttribute("aria-label")).toBe("Inbox, 7 unread");
  expect(must(root.querySelector(".quiet-n")).textContent).toBe("7");
  expect(root.querySelector(".tb-inbox-badge")).toBeNull();

  // An agent asking for the person turns the count into the red needs dot.
  act(() => { must(counts.needs).value = [{ id: "needs", label: "Needs you", rows: [{ key: "r1" }] }]; });
  expect(root.querySelector(".quiet-n")).toBeNull();
  expect(must(root.querySelector(".quiet-dot")).getAttribute("data-tone")).toBe("needs");

  // Open with nothing unread, the bell shows (it is what the panel hangs from).
  act(() => { must(counts.unread).value = 0; must(counts.needs).value = []; inboxOpen.value = true; });
  expect(bell().hasAttribute("data-rest")).toBe(false);
});

type RelayLoad = ReturnType<typeof useRelayStatus>;
const relay = (state: "stopped" | "starting" | "running" | "error", sessions = 0) =>
  ({ data: { status: { state, sessions } }, error: null, unavailable: false }) as unknown as RelayLoad;

it("leaves Relay out while it is stopped, and says only what is running while it runs", () => {
  const load = signal(relay("stopped"));
  const Host = () => h(RelayIndicator, { load: load.value });
  act(() => render(h(Host, {}), root));
  expect(root.querySelector('[data-testid="relay-indicator"]')).toBeNull();
  act(() => { load.value = relay("running", 2); });
  const chip = must(root.querySelector<HTMLButtonElement>('[data-testid="relay-indicator"]'));
  expect(chip.textContent).toBe("2 running");
  expect(chip.title).toBe("Remote access: 2 devices connected");
  expect(chip.getAttribute("aria-label")).toContain("Running, 2 devices connected");
});
