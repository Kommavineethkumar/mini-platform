// Ctrl+Tab's recent tabs list in the real Browser view: it opens on Tab, steps on more Tab presses while Control is held, lands when Control
// comes up, and Esc or leaving the window cancels. A quick tap flips between the last two tabs without drawing anything.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../mini", async (orig) => ({ ...(await orig<typeof import("../mini")>()), standalone: false }));

import { Main } from "./Main";
import { ready as init } from "../mini";
import { boot, dispatch, tabs } from "../state";
import type { TabAction } from "../core/tabs";
import { SHOW_AFTER_MS } from "./useRecentTabs";

let root: HTMLElement;
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const key = (type: "keydown" | "keyup", k: string, init: KeyboardEventInit = {}) =>
  act(() => { window.dispatchEvent(new KeyboardEvent(type, { key: k, ctrlKey: k !== "Control" || type === "keydown", cancelable: true, ...init })); });
const tab = (init: KeyboardEventInit = {}) => key("keydown", "Tab", { ctrlKey: true, ...init });
const release = () => key("keyup", "Control", { ctrlKey: false });
const list = () => root.querySelector<HTMLElement>('[role="listbox"]');
const rows = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const selected = () => rows().find(r => r.getAttribute("aria-selected") === "true")?.id.replace("recent-", "");
const shown = (ms = SHOW_AFTER_MS + 40) => settle(ms);
const active = () => tabs.peek().activeId;
const open = (id: string, extra: Record<string, unknown> = {}) =>
  dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: Date.now(), ...extra } as TabAction);
const front = (id: string, now: number) => dispatch({ type: "activate", id, now });

/** Tabs a..f in strip order (more can be opened by a test); `order` is newest first, so order[0] is in front. The view's own blank tab is taken out. */
async function seed(order: string[], all = ["a", "b", "c", "d", "e", "f"]) {
  await dispatch({ type: "replace", state: { tabs: [], groups: [], activeId: null, rev: tabs.peek().rev } });
  for (const id of all) await open(id, { activate: false });
  await settle(20);
  const now = tabs.peek(), base = Date.now();
  const kept = now.tabs.filter(t => !t.id.startsWith("t_")).map(t => ({ ...t, lastActive: base - 60_000 + (order.includes(t.id) ? (order.length - order.indexOf(t.id)) * 1000 : 0) - (order.includes(t.id) ? 0 : 1000) }));
  await dispatch({ type: "replace", state: { ...now, tabs: kept, activeId: order[0] ?? null } });
  await settle(20);
}

beforeEach(async () => {
  await init(); await boot({ wipePrivate: false });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 60)); });
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

describe("the list", () => {
  it("draws nothing for a quick tap, and the tap lands on the previous tab", async () => {
    await seed(["a", "b", "c"]);
    await tab(); expect(list()).toBeNull();
    await release(); await settle();
    expect(active()).toBe("b"); expect(list()).toBeNull();
  });

  it("flips back and forth between the last two tabs on repeated taps", async () => {
    await seed(["a", "b", "c"]);
    await tab(); await release(); await settle(40);
    expect(active()).toBe("b");
    await tab(); await release(); await settle(40);
    expect(active()).toBe("a");
  });

  it("shows the last five tabs, newest first, after the delay, with the previous tab highlighted", async () => {
    await seed(["a", "b", "c", "d", "e", "f"]);
    await tab(); await shown();
    expect(list()).not.toBeNull();
    expect(rows().map(r => r.id.replace("recent-", ""))).toEqual(["a", "b", "c", "d", "e"]);
    expect(selected()).toBe("b");
    await release();
  });

  it("names the list and its rows for a screen reader", async () => {
    await seed(["a", "b"]);
    await tab(); await shown();
    expect(list()?.getAttribute("aria-label")).toBe("Recent tabs");
    expect(list()?.getAttribute("aria-activedescendant")).toBe("recent-b");
    expect(rows()[0]?.textContent).toContain("Title a");
    await release();
  });

  it("steps with each further Tab press, wrapping at the end, and lands where it stopped", async () => {
    await seed(["a", "b", "c"], ["a", "b", "c"]);
    await tab(); await shown();
    await tab(); expect(selected()).toBe("c");
    await tab(); expect(selected()).toBe("a");
    await tab(); expect(selected()).toBe("b");
    await tab(); await release(); await settle();
    expect(active()).toBe("c");
  });

  it("goes back one row with Shift+Tab and opens on the oldest row going back", async () => {
    await seed(["a", "b", "c", "d"], ["a", "b", "c", "d"]);
    await tab({ shiftKey: true }); await shown();
    expect(selected()).toBe("d");
    await tab({ shiftKey: true }); expect(selected()).toBe("c");
    await release(); await settle();
    expect(active()).toBe("c");
  });

  it("ignores a held key repeating", async () => {
    await seed(["a", "b", "c"]);
    await tab(); await shown();
    await tab({ repeat: true }); await tab({ repeat: true });
    expect(selected()).toBe("b");
    await release();
  });

  it("steps with the arrow keys while it is open", async () => {
    await seed(["a", "b", "c"]);
    await tab(); await shown();
    await key("keydown", "ArrowDown", { ctrlKey: true }); expect(selected()).toBe("c");
    await key("keydown", "ArrowUp", { ctrlKey: true }); expect(selected()).toBe("b");
    await release();
  });

  it("lands on Enter and closes", async () => {
    await seed(["a", "b", "c"]);
    await tab(); await shown(); await tab();
    await key("keydown", "Enter", { ctrlKey: true }); await settle();
    expect(active()).toBe("c"); expect(list()).toBeNull();
  });

  it("lands on the row that is clicked", async () => {
    await seed(["a", "b", "c"]);
    await tab(); await shown();
    await act(async () => { rows()[2]?.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(active()).toBe("c"); expect(list()).toBeNull();
  });
});

describe("cancelling", () => {
  it("closes on Escape and leaves you where you were", async () => {
    await seed(["a", "b", "c"]);
    await tab(); await shown(); await tab();
    await key("keydown", "Escape", { ctrlKey: true });
    expect(list()).toBeNull();
    await release(); await settle();
    expect(active()).toBe("a");
  });

  it("closes without switching when the window loses focus", async () => {
    await seed(["a", "b", "c"]);
    await tab(); await shown();
    await act(async () => { window.dispatchEvent(new Event("blur")); });
    expect(list()).toBeNull();
    await release(); await settle();
    expect(active()).toBe("a");
  });

  it("closes without switching on a click outside the list", async () => {
    await seed(["a", "b", "c"]);
    await tab(); await shown();
    await act(async () => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(list()).toBeNull();
    expect(active()).toBe("a");
  });

  it("lands when a key arrives with Control already up (a missed key release)", async () => {
    await seed(["a", "b", "c"]);
    await tab(); await shown();
    await key("keydown", "x", { ctrlKey: false }); await settle();
    expect(list()).toBeNull();
    expect(active()).toBe("b");
  });
});

describe("which tabs are listed", () => {
  it("does nothing with one tab", async () => {
    await seed(["a"], ["a"]);
    await tab(); await shown();
    expect(list()).toBeNull();
    await release();
    expect(active()).toBe("a");
  });

  it("skips agent, snoozed and private tabs from an ordinary tab", async () => {
    await seed(["a", "b", "c", "d"]);
    await open("hush", { private: true, activate: false });
    await open("bot", { agent: true, activate: false });
    await front("a", 2_000_000);
    await settle(20);
    await tab(); await shown();
    expect(rows().map(r => r.id.replace("recent-", ""))).toEqual(["a", "b", "c", "d", "e"]);
    await release();
  });

  it("closes without switching when the highlighted tab is closed meanwhile", async () => {
    await seed(["a", "b", "c"]);
    await tab(); await shown();
    await dispatch({ type: "close", id: "b" } as TabAction);
    await tab();
    await settle(20);
    await release(); await settle();
    expect(list()).toBeNull();
    expect(active()).not.toBe("b");
  });
});

describe("other chords", () => {
  it("leaves a chord already claimed by someone else alone", async () => {
    await seed(["a", "b"]);
    const claimed = new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, cancelable: true });
    claimed.preventDefault();
    await act(async () => { window.dispatchEvent(claimed); });
    await shown();
    expect(list()).toBeNull();
    expect(active()).toBe("a");
  });

  it("keeps Ctrl+PageDown and Ctrl+PageUp stepping in strip order", async () => {
    await seed(["c", "a", "b"], ["a", "b", "c"]);
    await key("keydown", "PageDown", { ctrlKey: true }); await settle();
    expect(active()).toBe("a");
    await key("keydown", "PageUp", { ctrlKey: true }); await settle();
    expect(active()).toBe("c");
  });

  it("does not take Cmd+Tab or Ctrl+Alt+Tab", async () => {
    await seed(["a", "b"]);
    await key("keydown", "Tab", { ctrlKey: false, metaKey: true });
    await key("keydown", "Tab", { ctrlKey: true, altKey: true });
    await shown();
    expect(list()).toBeNull();
    expect(active()).toBe("a");
  });
});
