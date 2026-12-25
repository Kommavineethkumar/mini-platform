// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { NetworkCanvas, NetworkToolbar } from "./sections/Network";
import type { NetPerson, NetworkData } from "./network";

it("preserves the search when Escape belongs to the input method, but ordinary Escape clears it", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onQuery = vi.fn();
  try {
    await act(() => render(h(NetworkToolbar, { data: { generatedAt: 1, canManage: false, viewerUserId: null, people: [], bots: [], links: [] }, filter: "all",
      query: "チーム", onFilter: vi.fn(), onQuery }), root));
    const field = root.querySelector("input");
    if (!field) throw new Error("Missing network search input");
    const composing = new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true });
    await act(() => { field.dispatchEvent(composing); });
    expect(composing.defaultPrevented).toBe(false);
    expect(onQuery).not.toHaveBeenCalled();
    const ordinary = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => { field.dispatchEvent(ordinary); });
    expect(ordinary.defaultPrevented).toBe(true);
    expect(onQuery).toHaveBeenCalledExactlyOnceWith("");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

const person = (userId: string, managerUserId: string | null = null): NetPerson =>
  ({ userId, name: userId, email: `${userId}@acme.test`, title: null, role: "member", managerUserId, teams: [], joinedAt: null }) as NetPerson;
const twoPeople: NetworkData = { generatedAt: 1, canManage: false, viewerUserId: null, people: [person("ada"), person("bo", "ada")], bots: [], links: [] };

it("offers a tab only when somebody is in it or it is the one picked, and nothing about bots or teams without any", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(h(NetworkToolbar, { data: twoPeople, filter: "all", query: "", onFilter: vi.fn(), onQuery: vi.fn() }), root));
    const tab = (label: string) => [...root.querySelectorAll<HTMLButtonElement>(".net-tab")].find((b) => b.textContent?.trim().startsWith(label));
    expect(tab("People")?.querySelector(".net-tab-n")?.textContent).toBe("2");
    expect(tab("Bots")).toBeUndefined();
    expect(root.textContent).not.toContain("bots working");
    expect(root.querySelector(".net-tbtn")).toBeNull();
    await act(() => render(h(NetworkToolbar, { data: twoPeople, filter: "bots", query: "", onFilter: vi.fn(), onQuery: vi.fn() }), root));
    expect(tab("Bots")?.textContent?.trim()).toBe("Bots");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps the key behind the zoom menu's Show key, with Fit as its own button", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(h(NetworkCanvas, { data: twoPeople, selected: null, onSelect: vi.fn(), onReassign: vi.fn(async () => {}), onOpenTask: vi.fn(), filter: "all", query: "" }), root));
    expect(root.querySelector('[aria-label="Fit to screen"]')).toBeTruthy();
    expect(root.querySelector('[aria-label="Legend"]')).toBeNull();
    const openMenu = () => act(() => { root.querySelector<HTMLButtonElement>('.net-zpct')?.click(); });
    const item = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], .mini-menu-item')].find((el) => el.textContent?.trim() === text);
    await openMenu();
    expect(item("Fit")).toBeUndefined();
    await act(() => { item("Show key")?.click(); });
    expect(root.querySelector('[aria-label="Legend"]')).toBeTruthy();
    await openMenu();
    await act(() => { item("Show key")?.click(); });
    expect(root.querySelector('[aria-label="Legend"]')).toBeNull();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
