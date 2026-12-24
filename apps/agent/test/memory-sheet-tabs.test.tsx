// @vitest-environment happy-dom
// The Memory sheet's tabs and item buttons (flow AGT-26) in a real DOM: the tabs in plain words (Notes, To check,
// Past tasks, Not in use, then Files and History), the notes shown by type, Edit and Forget with their words on the buttons,
// the rest behind each note's More menu, and To check, where the person settles what the agent is not sure of (D162).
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
    acceptMemory: vi.fn(async () => {}), declineMemory: vi.fn(async () => {}), strikeMemory: vi.fn(async () => true), useMemoryAgain: vi.fn(async () => {}), confirmMemory: vi.fn(async () => {}),
    settleMemory: vi.fn(async () => {}), bothRightMemory: vi.fn(async () => {}), openMemoryChat: vi.fn(), tidyMemory: vi.fn(async () => {}), undoTidy: vi.fn(async () => {}),
  };
  const s = { memory: { open: true, loading: false, items, files: [], commits: [], personWide: true, ctx: { chatId: "c1", project: "p1" }, ...memory }, convs: [{ id: "c1", title: "Trip planning" }] };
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
  const kind = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Show notes"] button')].find((b) => b.textContent?.startsWith(name));
  const named = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

  it("orders the tabs and names them plainly, with counts", async () => {
    await show(make().ui);
    expect(tabs()).toEqual(["Notes · 3", "To check · 1", "Past tasks · 1", "Not in use · 1"]);
    expect(tab("Notes · 3")?.getAttribute("aria-selected")).toBe("true");
    // Files and History are rows of "More memory views"; the one picked is a tab while it is open.
    await click(named("More memory views"));
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More memory views"] [role="menuitem"]')];
    expect(rows().map((r) => r.textContent?.trim())).toEqual(["Files", "History"]);
    await click(rows().find((r) => r.textContent?.trim() === "Files"));
    expect(rows()).toEqual([]);
    expect(tabs()).toEqual(["Notes · 3", "To check · 1", "Past tasks · 1", "Not in use · 1", "Files"]);
    expect(tab("Files")?.getAttribute("aria-selected")).toBe("true");
    expect(root.textContent).toContain("No files yet");
    await click(tab("Notes · 3"));
    expect(tabs()).toEqual(["Notes · 3", "To check · 1", "Past tasks · 1", "Not in use · 1"]);
    await click(tab("Past tasks · 1"));
    expect(texts()).toEqual(["Drafted the release notes"]);
  });

  it("shows the items by type", async () => {
    await show(make().ui);
    expect([...root.querySelectorAll('[aria-label="Show notes"] button')].map((b) => b.textContent)).toEqual(["All · 3", "Facts · 1", "Preferences · 1", "How-tos · 1"]);
    expect(texts()).toEqual(["Northwind Print is billed monthly", "I prefer short answers", "Month-end: export the CSV first"]);
    await click(kind("Preferences"));
    expect(kind("Preferences")?.getAttribute("aria-pressed")).toBe("true");
    expect(texts()).toEqual(["I prefer short answers"]);
    await click(kind("How-tos"));
    expect(texts()).toEqual(["Month-end: export the CSV first"]);
    await click(kind("All"));
    expect(texts()).toHaveLength(3);
  });

  it("offers only the types there are, and says so when the last note of one goes", async () => {
    await show(make({ items: [need(items[0])] }).ui);
    expect(root.querySelector('[aria-label="Show notes"]')).toBeNull();
    await show(make().ui);
    await click(kind("How-tos"));
    await show(make({ items: [need(items[0])] }).ui);
    expect(root.textContent).toContain("No how-tos yet");
    await click(kind("All"));
    await show(make({ items: [] }).ui);
    expect(root.querySelector('[aria-label="Show notes"]')).toBeNull();
    expect(root.textContent).toContain("Nothing remembered yet");
  });

  /** Opens a note's More menu and gives its rows. */
  const more = async (text: string) => {
    await click(named(`More for: ${text}`));
    return [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More for this note"] [role="menuitem"]')];
  };
  const rowOf = (rows: HTMLButtonElement[], name: string) => need(rows.find((r) => r.textContent?.trim() === name));

  it("puts words on Edit and Forget, each naming its note, and the rest behind More", async () => {
    const { c, ui } = make();
    await show(ui);
    expect(named("Edit: Northwind Print is billed monthly")?.textContent).toBe("Edit");
    expect(named("Forget: Northwind Print is billed monthly")?.textContent).toBe("Forget");
    const rows = await more("Northwind Print is billed monthly");
    expect(rows.map((r) => r.textContent?.trim())).toEqual(["Pin", "Stop using", "Use only in this chat", "Use in this project", "Use everywhere", "Show details"]);
    await click(rowOf(rows, "Pin"));
    expect(c.pinMemory).toHaveBeenCalledWith("m_fact", true);
    expect(rowOf(await more("I prefer short answers"), "Unpin")).toBeTruthy();
    await click(rowOf(await more("Northwind Print is billed monthly"), "Stop using"));
    expect(c.strikeMemory).toHaveBeenCalledWith("m_fact", true);
    await click(named("Forget: Northwind Print is billed monthly"));
    expect(c.forgetMemory).toHaveBeenCalledWith("m_fact");
  });

  it("moves a note, and offers no Everywhere in an organisation's workspace", async () => {
    const { c, ui } = make();
    await show(ui);
    await click(rowOf(await more("Northwind Print is billed monthly"), "Use everywhere"));
    expect(c.moveMemory).toHaveBeenCalledWith("m_fact", "person");
    await show(make({ personWide: false, ctx: { chatId: "c1" } }).ui);
    expect((await more("Northwind Print is billed monthly")).map((r) => r.textContent?.trim())).toEqual(["Pin", "Stop using", "Use only in this chat", "Show details"]);
  });

  it("says where a note came from in plain words, and opens the chat it names", async () => {
    const run = (o: object) => ({ kind: "run" as const, at: T0, chatId: "c1", ...o });
    const { c, ui } = make({ items: [
      item({ id: "a", text: "Prefers trains", author: "agent", source: run({ said: true }) }),
      item({ id: "b", text: "Hotels close at ten", author: "agent", cleared: T0, source: run({ web: ["hotel.example"] }) }),
      item({ id: "d", text: "The visa takes a week", author: "agent", source: run({ chatId: "gone" }) }),
      item({ id: "e", text: "Typed here" }),
    ] });
    await show(ui);
    const from = [...root.querySelectorAll(".mem-from")].map((e) => e.textContent?.split(" · ")[0]);
    expect(from).toEqual(["You said this in Trip planning", "The agent saved this after reading hotel.example in Trip planning", "The agent picked this up in a chat that is gone", "You added this"]);
    await click(root.querySelector("button.mem-chat"));
    expect(c.openMemoryChat).toHaveBeenCalledWith("c1");
  });

  it("brings back a note that was replaced or faded", async () => {
    const { c, ui } = make();
    await show(ui);
    await click(tab("Not in use · 1"));
    await click(named("Use again: The old office was on Pine Street"));
    expect(c.useMemoryAgain).toHaveBeenCalledWith("m_gone");
  });

  describe("To check", () => {
    const old = Date.now() - 300 * 86_400_000;
    const learned = (o: Partial<MemoryItem>) => item({ author: "agent", source: { kind: "run", at: T0 }, ...o });
    const unsure = [
      learned({ id: "s", text: "Invoices go out on Mondays", status: "proposed", why: "Suggested by another tool through the CLI or MCP." }),
      learned({ id: "x", text: "The deploy window is Friday", conflictWith: ["y"], updatedAt: T0 + 1 }),
      learned({ id: "y", text: "The deploy window is Thursday", conflictWith: ["x"], updatedAt: T0 + 2 }),
      learned({ id: "f1", text: "Releases are cut from stable", source: { kind: "run", at: T0, tools: ["files.read.v1"] } }),
      learned({ id: "f2", text: "Tests run on Linux", source: { kind: "run", at: T0, web: ["ci.example"] } }),
      learned({ id: "o", text: "Priya leads billing", createdAt: old, updatedAt: old }),
    ];
    const part = (name: string) => need(root.querySelector<HTMLElement>(`section[aria-label="${name}"]`));

    it("gathers each kind once, with one press that settles it", async () => {
      const { c, ui } = make({ items: unsure });
      await show(ui);
      await click(tab("To check · 5"));
      expect([...root.querySelectorAll("section.mem-check")].map((x) => x.getAttribute("aria-label"))).toEqual(["Suggested", "These disagree", "Not your words", "May be out of date"]);
      expect([...part("These disagree").querySelectorAll(".mem-text")].map((e) => e.textContent)).toEqual(["The deploy window is Thursday", "The deploy window is Friday"]);
      await click(named("Keep this one: The deploy window is Friday"));
      expect(c.settleMemory).toHaveBeenCalledWith("x");
      await click([...part("These disagree").querySelectorAll("button")].find((b) => b.textContent === "Both are right"));
      expect(c.bothRightMemory).toHaveBeenCalledWith("y");
      expect(part("Not your words").textContent).toContain("The agent saved this after looking at your files");
      await click(named("Keep: Releases are cut from stable"));
      expect(c.confirmMemory).toHaveBeenLastCalledWith(["f1"]);
      await click([...part("Not your words").querySelectorAll("button")].find((b) => b.textContent === "Keep all"));
      expect(c.confirmMemory).toHaveBeenLastCalledWith(["f1", "f2"]);
      expect(part("May be out of date").textContent).toContain("Nobody has confirmed this since");
      await click(named("Still true: Priya leads billing"));
      expect(c.confirmMemory).toHaveBeenLastCalledWith(["o"]);
    });

    it("says which note a suggestion would replace", async () => {
      await show(make({ items: [need(items[0]), learned({ id: "s", text: "Northwind Print is billed weekly", status: "proposed", conflictWith: ["m_fact"], why: "This disagrees with a note you wrote or confirmed, so it was not applied." })] }).ui);
      await click(tab("To check · 1"));
      expect(part("Suggested").textContent).toContain("Saving it replaces “Northwind Print is billed monthly”.");
    });

    it("shows five of a long part and the rest on request, and no tab when there is nothing", async () => {
      await show(make({ items: Array.from({ length: 8 }, (_, n) => learned({ id: `p${n}`, text: `Suggestion ${n}`, status: "proposed" })) }).ui);
      await click(tab("To check · 8"));
      expect(texts()).toHaveLength(5);
      await click([...root.querySelectorAll("button")].find((b) => b.textContent === "Show 3 more"));
      expect(texts()).toHaveLength(8);
      await show(make({ items: [need(items[0])] }).ui);
      expect(root.textContent).toContain("Nothing to check");
      await click(tab("Notes · 1"));
      expect(tabs()).toEqual(["Notes · 1", "Past tasks"]);
    });
  });
});
