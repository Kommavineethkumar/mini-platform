// @vitest-environment happy-dom
// The Memory sheet's tabs and item buttons (flow AGT-26) in a real DOM: the tabs in the vision's order and words (Items,
// Episodes, Suggested, then Faded, Files and History), the Items tab shown by type, Pin / Edit / Forget with their words
// on the buttons, and Move scope offering this chat, this project, this workspace or everywhere.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryItem } from "../src/core/memory";
import type { Controller, UiState } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";

const need = <T,>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error("missing");
  return v;
};

const T0 = Date.now() - 2 * 86_400_000;
const item = (o: Partial<MemoryItem>): MemoryItem => ({
  id: "m", type: "fact", text: "", scope: "workspace", author: "person", source: { kind: "sheet", at: T0 },
  chats: [], origin: {}, createdAt: T0, updatedAt: T0, validFrom: T0, uses: 0, importance: 3, status: "active", pinned: false, ...o,
});
const items: MemoryItem[] = [
  item({ id: "m_fact", text: "Northwind Print is billed monthly", updatedAt: T0 + 4 }),
  item({ id: "m_pref", type: "preference", text: "I prefer short answers", updatedAt: T0 + 3, pinned: true }),
  item({ id: "m_how", type: "procedure", text: "Month-end: export the CSV first", updatedAt: T0 + 2 }),
  item({ id: "m_task", type: "episode", text: "Drafted the release notes", updatedAt: T0 + 1, expiresAt: Date.now() + 10 * 86_400_000 }),
  item({ id: "m_sugg", text: "The office closes at six", status: "proposed" }),
  item({ id: "m_gone", text: "The old office was on Pine Street", status: "dormant" }),
];

function make(memory: Partial<UiState["memory"]> = {}) {
  const c = {
    mini: { settings: {}, updateSettings: vi.fn(async () => {}) },
    editMemory: vi.fn(async () => true), addMemory: vi.fn(async () => true), exportMemory: vi.fn(async () => ""), closeMemory: vi.fn(),
    pinMemory: vi.fn(async () => {}), moveMemory: vi.fn(async () => {}), forgetMemory: vi.fn(async () => {}), keepTask: vi.fn(async () => {}),
    acceptMemory: vi.fn(async () => {}), declineMemory: vi.fn(async () => {}), tidyMemory: vi.fn(async () => {}), undoTidy: vi.fn(async () => {}),
  };
  const s = { memory: { open: true, loading: false, items, files: [], commits: [], personWide: true, ctx: { chatId: "c1", project: "p1" }, ...memory }, convs: [] };
  return { c, ui: <MemorySheet c={c as unknown as Controller} s={s as unknown as UiState} /> };
}

describe("the Memory sheet's tabs and item buttons", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const show = (ui: preact.ComponentChild) => act(() => render(ui, root));
  const click = (el: Element | null | undefined) => act(() => (el as HTMLElement).click());
  const tabs = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].map((t) => t.textContent?.trim());
  const tab = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.trim() === name);
  const texts = () => [...root.querySelectorAll(".mem-text")].map((e) => e.textContent);
  const kind = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Show items"] button')].find((b) => b.textContent?.startsWith(name));
  const named = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

  it("orders and names the tabs as the vision does, with counts", async () => {
    await show(make().ui);
    expect(tabs()).toEqual(["Items · 3", "Episodes · 1", "Suggested · 1", "Faded · 1"]);
    expect(tab("Items · 3")?.getAttribute("aria-selected")).toBe("true");
    // Files and History are rows of "More memory views"; the one picked is a tab while it is open.
    await click(named("More memory views"));
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More memory views"] [role="menuitem"]')];
    expect(rows().map((r) => r.textContent?.trim())).toEqual(["Files", "History"]);
    await click(rows().find((r) => r.textContent?.trim() === "Files"));
    expect(rows()).toEqual([]);
    expect(tabs()).toEqual(["Items · 3", "Episodes · 1", "Suggested · 1", "Faded · 1", "Files"]);
    expect(tab("Files")?.getAttribute("aria-selected")).toBe("true");
    expect(root.textContent).toContain("No files yet");
    await click(tab("Items · 3"));
    expect(tabs()).toEqual(["Items · 3", "Episodes · 1", "Suggested · 1", "Faded · 1"]);
    await click(tab("Episodes · 1"));
    expect(texts()).toEqual(["Drafted the release notes"]);
  });

  it("shows the items by type", async () => {
    await show(make().ui);
    expect([...root.querySelectorAll('[aria-label="Show items"] button')].map((b) => b.textContent)).toEqual(["All · 3", "Facts · 1", "Preferences · 1", "Procedures · 1"]);
    expect(texts()).toEqual(["Northwind Print is billed monthly", "I prefer short answers", "Month-end: export the CSV first"]);
    await click(kind("Preferences"));
    expect(kind("Preferences")?.getAttribute("aria-pressed")).toBe("true");
    expect(texts()).toEqual(["I prefer short answers"]);
    await click(kind("Procedures"));
    expect(texts()).toEqual(["Month-end: export the CSV first"]);
    await click(kind("All"));
    expect(texts()).toHaveLength(3);
  });

  it("says so when a type has nothing, and hides the filter with nothing kept", async () => {
    await show(make({ items: [need(items[0])] }).ui);
    await click(kind("Procedures"));
    expect(root.textContent).toContain("No procedures yet");
    await show(make({ items: [] }).ui);
    expect(root.querySelector('[aria-label="Show items"]')).toBeNull();
    expect(root.textContent).toContain("Nothing remembered yet");
  });

  it("puts words on Pin, Edit and Forget, and each still names its item", async () => {
    const { c, ui } = make();
    await show(ui);
    expect(named("Pin: Northwind Print is billed monthly")?.textContent).toBe("Pin");
    expect(named("Unpin: I prefer short answers")?.textContent).toBe("Unpin");
    expect(named("Edit: Northwind Print is billed monthly")?.textContent).toBe("Edit");
    expect(named("Forget: Northwind Print is billed monthly")?.textContent).toBe("Forget");
    await click(named("Pin: Northwind Print is billed monthly"));
    expect(c.pinMemory).toHaveBeenCalledWith("m_fact", true);
    await click(named("Forget: Northwind Print is billed monthly"));
    expect(c.forgetMemory).toHaveBeenCalledWith("m_fact");
  });

  it("moves an item to this chat, this project or everywhere", async () => {
    const { c, ui } = make();
    await show(ui);
    const move = need(root.querySelector<HTMLSelectElement>('select[aria-label="Move scope: Northwind Print is billed monthly"]'));
    expect([...move.options].map((o) => o.textContent)).toEqual(["Move scope…", "This chat", "This project", "Everywhere"]);
    await act(() => { move.value = "person"; move.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(c.moveMemory).toHaveBeenCalledWith("m_fact", "person");
  });

  it("offers no Everywhere in an organisation's workspace", async () => {
    await show(make({ personWide: false, ctx: { chatId: "c1" } }).ui);
    const move = need(root.querySelector<HTMLSelectElement>('select[aria-label="Move scope: Northwind Print is billed monthly"]'));
    expect([...move.options].map((o) => o.textContent)).toEqual(["Move scope…", "This chat"]);
  });
});
