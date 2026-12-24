// @vitest-environment happy-dom
// A memory row on Notes' shelf opens the Agent's Memory sheet at that note (`kept.items`, view param `memory`): the sheet
// shows the tab that lists it and marks the row.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryItem } from "../src/core/memory";
import type { Controller, UiState } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";

function must<T>(value: T | null | undefined, what = "value"): T {
  if (value == null) throw new Error(`expected ${what}`);
  return value;
}

const T0 = Date.now() - 86_400_000;
const item = (o: Partial<MemoryItem>): MemoryItem => ({
  id: "m", type: "fact", text: "", scope: "workspace", author: "person", source: { kind: "sheet", at: T0 },
  chats: [], origin: {}, createdAt: T0, updatedAt: T0, validFrom: T0, uses: 0, importance: 3, status: "active", pinned: false, ...o,
});
const items = [
  item({ id: "m_fact", text: "Northwind Print is billed monthly" }),
  item({ id: "m_how", type: "procedure", text: "Month-end: export the CSV first" }),
  item({ id: "m_task", type: "episode", text: "Drafted the release notes", expiresAt: Date.now() + 86_400_000 }),
];

let openInNotes = vi.fn();
function ui(focus?: string) {
  const c = { mini: { settings: {}, updateSettings: vi.fn(async () => {}) }, closeMemory: vi.fn(), exportMemory: vi.fn(async () => ""), openMemoryInNotes: openInNotes };
  const s = { memory: { open: true, loading: false, items, files: [], commits: [], personWide: true, ctx: {}, ...(focus ? { focus } : {}) }, convs: [] };
  return <MemorySheet c={c as unknown as Controller} s={s as unknown as UiState} />;
}

describe("the Memory sheet opened at a note", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const selected = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.getAttribute("aria-selected") === "true")?.textContent?.trim();
  const marked = () => [...root.querySelectorAll(".mem-item.focus .mem-text")].map((e) => e.textContent);

  it("shows the tab that lists the note and marks its row", async () => {
    await act(() => render(ui("m_task"), root));
    expect(selected()).toBe("Past tasks · 1");
    expect(marked()).toEqual(["Drafted the release notes"]);
    expect(root.querySelector(".mem-item.focus")?.getAttribute("aria-current")).toBe("true");
  });

  it("a kept note opens on Notes; no focus, or an id it does not have, marks nothing", async () => {
    await act(() => render(ui("m_how"), root));
    expect(selected()).toBe("Notes · 2");
    expect(marked()).toEqual(["Month-end: export the CSV first"]);
    render(null, root);
    await act(() => render(ui("m_nope"), root));
    expect(selected()).toBe("Notes · 2");
    expect(marked()).toEqual([]);
  });
});

describe("the way from the Memory sheet into Notes", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); openInNotes = vi.fn(); });
  afterEach(() => { render(null, root); root.remove(); });

  it("Open in Notes hands over the note in focus, and the sheet stays the editor", async () => {
    await act(() => render(ui("m_how"), root));
    const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === "Open in Notes");
    expect(b).toBeTruthy();
    await act(() => { must(b, "Open in Notes").click(); });
    expect(openInNotes).toHaveBeenCalledWith("m_how");
    // nothing about the sheet changed: its own buttons are all still here
    expect([...root.querySelectorAll("button")].some((x) => x.textContent?.trim() === "Export")).toBe(true);
  });
});
