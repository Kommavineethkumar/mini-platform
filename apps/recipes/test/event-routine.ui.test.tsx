// @vitest-environment happy-dom
// "When something happens" in the routine sheet.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe, Routine } from "../src/core";
import { type RoutineRow, api } from "../src/ui/api";
import { HeartbeatSheet } from "../src/ui/Heartbeat";
import { RoutineSheet } from "../src/ui/RoutineSheet";

const recipe = {
  id: "keep", title: "Keep for reading", description: "", icon: "note", category: "notes", mode: "ask", apps: ["dev.mini.notes"], prompt: "", actions: ["notes.append.v1"], steps: [],
  inputs: [{ name: "page", label: "Page address", type: "url", required: true }, { name: "tag", label: "Tag", type: "text" }],
} as unknown as Recipe;
let root: HTMLElement;
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

async function sheet(routine?: Partial<RoutineRow>, r: Recipe = recipe, installed = new Set(["dev.mini.browser", "dev.mini.focus", "dev.mini.notes"])) {
  vi.spyOn(mini, "call").mockResolvedValue({ bots: [], conversations: [] } as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
  const toast = vi.fn();
  Object.defineProperty(mini, "ui", { configurable: true, value: { toast, setTitle() {} } });
  const save = vi.spyOn(api, "saveRoutine").mockResolvedValue({ id: "rt" } as never);
  root = document.createElement("div"); document.body.append(root);
  const row = routine && { id: "rt_a", recipeId: r.id, label: "Mine", inputs: {}, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...routine } as RoutineRow;
  await act(() => render(<RoutineSheet recipe={r} routine={row} actions={[]} installed={installed} onSaved={vi.fn()} onClose={vi.fn()} />, root));
  return { save, toast, saved: () => save.mock.calls.at(-1)?.[0] as Routine };
}
const buttons = () => [...root.querySelectorAll<HTMLElement>("button")];
const press = async (name: string) => { const b = buttons().find((x) => x.textContent?.trim() === name); if (!b) throw new Error(`No “${name}”`); await act(async () => { b.click(); await new Promise((r) => setTimeout(r, 0)); }); };
const has = (name: string) => buttons().some((b) => b.textContent?.trim() === name);
const field = (label: string) => [...root.querySelectorAll("label")].find((l) => l.textContent === label);
const box = (label: string) => [...root.querySelectorAll("label")].find((l) => l.textContent?.includes(label))?.querySelector<HTMLInputElement>("input[type=checkbox]");

it("waits for something that happens: picked in words, by app, with its page as the answer", async () => {
  const t = await sheet();
  expect(field("At")).toBeDefined();
  await press("When something happens");
  expect(field("At")).toBeUndefined();
  expect([...root.querySelectorAll(".rc-evt-cap")].map((l) => l.textContent)).toEqual(["Browser", "Focus"]); // the apps that are here
  expect(root.textContent).not.toContain("browser.bookmarked");
  await press("Save");
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Pick what the routine waits for.");
  await press("A page is bookmarked");
  expect(root.textContent).toContain("Runs at most once every minute.");
  expect(box("Use the page that was bookmarked")?.checked).toBe(true);
  expect(field("Page address")).toBeUndefined(); // nothing to write
  expect(field("Tag (optional)")).toBeDefined(); // its own words stay the person's
  expect(has("Run now")).toBe(false); // there is no page yet
  await press("Save");
  expect(t.saved()).toMatchObject({ schedule: { kind: "event" }, triggerOnEvent: "browser.bookmarked", eventInputs: { page: "url" }, cooldownSec: 60, inputs: { page: "", tag: "" } });
  expect(t.toast).toHaveBeenLastCalledWith("Routine saved. It runs when a page is bookmarked");
});

it("starts with a message only when it needs the person, says so, and keeps a saved routine as it is", async () => {
  const t = await sheet();
  expect(root.textContent).not.toContain("You hear from it only when it needs you.");
  await press("When something happens");
  await press("A page is bookmarked");
  expect(root.textContent).toContain("You hear from it only when it needs you.");
  await press("Save");
  expect(t.saved()).toMatchObject({ notify: "when-needed" });
});

it("leaves the “When done” of a saved event routine alone", async () => {
  const t = await sheet({ schedule: { kind: "event" }, triggerOnEvent: "browser.bookmarked", eventInputs: { page: "url" } });
  expect(root.textContent).not.toContain("You hear from it only when it needs you.");
  await press("Save");
  expect(t.saved()).toMatchObject({ notify: "toast" });
});

it("can use the same address every time instead", async () => {
  const t = await sheet({ schedule: { kind: "event" }, triggerOnEvent: "browser.bookmarked", eventInputs: { page: "url" } });
  expect(root.querySelector("details.rc-more")?.hasAttribute("open")).toBe(false);
  await act(async () => { box("Use the page that was bookmarked")?.click(); });
  expect(field("Page address")).toBeDefined();
  await press("Save");
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Page address is required.");
  expect(t.save).not.toHaveBeenCalled();
});

it("goes back to a schedule without keeping the event on unseen", async () => {
  const t = await sheet(undefined, { ...recipe, inputs: [] });
  await press("When something happens");
  await press("A focus block ends");
  await press("On a schedule");
  await press("Save");
  expect(t.saved().schedule.kind).toBe("weekdays");
  expect(t.saved().triggerOnEvent).toBeUndefined();
  expect(t.saved().eventInputs).toBeUndefined();
});

it("keeps a routine saved with both, and one that waits for an event no app sends", async () => {
  const both = await sheet({ schedule: { kind: "daily", at: "07:15" }, triggerOnEvent: "notes.updated", cooldownSec: 30 }, { ...recipe, inputs: [] });
  expect(root.textContent).toContain("Notes · A note changes");
  expect(root.textContent).toContain("No app tells Mini about this now");
  await press("Save");
  expect(both.saved()).toMatchObject({ schedule: { kind: "daily", at: "07:15" }, triggerOnEvent: "notes.updated", cooldownSec: 30 });
});

it("refuses a recipe that would keep starting itself", async () => {
  const t = await sheet(undefined, { ...recipe, inputs: [], actions: ["schedule.event.create.v1"] }, new Set(["dev.mini.schedule"]));
  await press("When something happens");
  await press("An event is about to start");
  expect(root.textContent).toContain("Runs 5 minutes before, while “Remind me before my events” is on");
  await press("Save");
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("keep starting itself again");
  expect(t.save).not.toHaveBeenCalled();
});

it("continues a chat when something happens", async () => {
  await sheet();
  await act(() => render(<HeartbeatSheet presetChat="conv_1" initialPrompt="Look at it." onSaved={vi.fn()} onClose={vi.fn()} />, root));
  await press("When something happens");
  await press("A task is done");
  await press("Save");
  expect(vi.mocked(api.saveRoutine).mock.calls.at(-1)?.[0]).toMatchObject({ kind: "heartbeat", schedule: { kind: "event" }, triggerOnEvent: "teamboard.task.done" });
});

it("asks about events only the person can see where the routine is set up, and opens the setting without pressing it", async () => {
  const plan = { ...recipe, id: "day", inputs: [], actions: ["schedule.events.list.v1"], steps: [{ action: "schedule.events.list.v1", input: {} }] } as unknown as Recipe;
  const says = async (r: Recipe, onlyMe: string, routine?: Partial<RoutineRow>) => {
    if (root?.isConnected) { await act(() => render(null, root)); root.remove(); }
    await sheet(routine, r);
    await act(() => render(null, root));
    vi.spyOn(mini, "call").mockImplementation((async (a: string) => (a === "schedule.events.list.v1" ? { events: [], onlyMe } : { bots: [], conversations: [] })) as never);
    const row = routine && { id: "rt_a", recipeId: r.id, label: "Mine", inputs: {}, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...routine } as unknown as RoutineRow;
    await act(async () => { render(<RoutineSheet recipe={r} routine={row} actions={[]} installed={new Set(["dev.mini.schedule"])} onSaved={vi.fn()} onClose={vi.fn()} />, root); await new Promise((d) => setTimeout(d, 0)); });
    await act(async () => { await new Promise((d) => setTimeout(d, 20)); });
    return root.textContent?.includes("Events only you can see") ?? false;
  };
  expect(await says(plan, "shown")).toBe(false);
  expect(await says(recipe, "hidden")).toBe(false); // it reads no schedule
  expect(await says(recipe, "hidden", { schedule: { kind: "event" } as never, triggerOnEvent: "schedule.event.starting" })).toBe(true);
  expect(await says(plan, "hidden")).toBe(true);
  expect(root.textContent).toContain("turn on “Let recipes and routines read my Only me events”");
  const openView = vi.fn();
  Object.defineProperty(mini, "ui", { configurable: true, value: { toast: vi.fn(), setTitle() {}, openView } });
  await press("Open Schedule’s settings");
  expect(openView).toHaveBeenCalledWith({ app: "core", view: "library", params: { appId: "dev.mini.schedule", section: "settings", row: "recipesReadPrivate" } });
});

const pick = async (label: string, option: string) => {
  const select = root.querySelector<HTMLSelectElement>(`select[id="${field(label)?.getAttribute("for")}"]`);
  const row = [...select?.options ?? []].find((o) => o.textContent === option);
  if (!select || !row) throw new Error(`No “${label}: ${option}”`);
  await act(async () => { select.value = row.value; select.dispatchEvent(new Event("change", { bubbles: true })); });
};
const type = async (label: string, value: string) => {
  const box = [...root.querySelectorAll("input")].find((i) => i.id === field(label)?.getAttribute("for") || field(label)?.contains(i));
  if (!box) throw new Error(`No “${label}”`);
  await act(async () => { box.value = value; box.dispatchEvent(new Event("input", { bubbles: true })); });
};

it("can wait for one site only, and says it in words", async () => {
  const t = await sheet();
  await press("When something happens");
  await press("A page is bookmarked");
  await pick("Only when", "The site is…");
  expect(document.activeElement?.id).toBe(field("Site")?.getAttribute("for")); // straight on to its word
  await press("Save");
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Type the site, like example.com.");
  await type("Site", "https://www.Example.com/news");
  expect(root.querySelector('.rc-ev-only [role="status"]')?.textContent).toBe("Runs when a page is bookmarked on example.com, while Mini is open.");
  await press("Save");
  expect(t.saved()).toMatchObject({ eventOnly: { field: "url:site", value: "example.com" } });
  expect(t.toast).toHaveBeenLastCalledWith("Routine saved. It runs when a page is bookmarked on example.com");
});

it("lets go of the condition when another thing is picked, and keeps the one that was saved", async () => {
  const site = { schedule: { kind: "event" }, triggerOnEvent: "browser.bookmarked", eventOnly: { field: "url:site", value: "example.com" }, cooldownSec: 0 } as const;
  const kept = await sheet(site, { ...recipe, inputs: [] });
  await press("On a schedule");
  await press("When something happens"); // to and fro loses nothing
  await press("Save");
  expect(kept.saved()).toMatchObject({ triggerOnEvent: "browser.bookmarked", eventOnly: site.eventOnly });
  await act(() => render(null, root)); root.remove();
  const t = await sheet(site, { ...recipe, inputs: [] });
  await press("Change");
  await press("A focus block ends");
  await press("Save");
  expect(t.saved()).toMatchObject({ triggerOnEvent: "focus.session.ended", cooldownSec: 60 });
  expect(t.saved().eventOnly).toBeUndefined();
});
