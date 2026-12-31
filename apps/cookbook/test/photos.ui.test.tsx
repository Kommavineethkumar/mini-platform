// @vitest-environment happy-dom
// The photo of a dish in the real view, on the real worker and the test host's own storage.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const h = vi.hoisted(() => ({
  host: null as unknown as TestHost, title: "" as string | undefined, params: {} as Record<string, unknown>, listeners: new Map<string, Set<(e: unknown) => void>>(), refuse: null as string | null, copied: "",
  apps: [] as unknown, notes: [] as { text: string }[], timers: [] as { name: string; minutes: number }[], changed: [] as string[], gone: false, opened: [] as unknown[], handoff: undefined as unknown, answer: null as Promise<void> | null, /** A picture that takes its time. */ picture: null as Promise<void> | null,
}));
const JPEG = "data:image/jpeg;base64,/9j/4AAQ", OTHER = "data:image/jpeg;base64,/9j/4BBQ";
// No canvas here: what the window makes of a file is stood in for.
vi.mock("../src/image", async (real) => ({ ...(await real<typeof import("../src/image")>()), readPicture: async (f: File) => { await h.picture; return f.name.startsWith("bad") ? null : { photo: f.name.startsWith("two") ? OTHER : JPEG, thumb: JPEG }; } }));
vi.mock("@mini/sdk", () => {
  const call = async (action: string, input: unknown) => {
    if (h.refuse && action.includes(h.refuse)) throw new Error("Mini is not answering. Try again in a moment.");
    if (action === "notes.create.v1") { await h.answer; h.notes.push(input as { text: string }); return { id: `n_${h.notes.length}` }; }
    if (action === "platform.timer.start.v1") { const t = input as { name: string; minutes: number }; h.timers.push(t); return { id: `t${h.timers.length}`, nextAt: Date.now() + t.minutes * 60_000 }; }
    if (action === "platform.timer.change.v1" || action === "platform.reminder.remove.v1") {
      const i = input as { id: string; do?: string }; h.changed.push(`${i.do ?? "remove"} ${i.id}`);
      if (h.gone) throw Object.assign(new Error("That timer is not there any more."), { code: "not_found" });
      return i.do === "pause" ? { id: i.id, nextAt: null, leftMs: 300_000 } : { id: i.id, nextAt: Date.now() + (i.do === "add" ? 11 : 5) * 60_000 };
    }
    return JSON.parse(JSON.stringify(await h.host.run(worker, action, input)));
  };
  const on = (name: string, fn: (e: unknown) => void) => { const set = h.listeners.get(name) ?? new Set(); h.listeners.set(name, set.add(fn)); return () => set.delete(fn); };
  return { mini: { kv: { get: async (key: string) => h.host.kv.get(key), delete: async (key: string) => { h.host.kv.delete(key); }, set: async (key: string, value: unknown) => { h.host.kv.set(key, JSON.parse(JSON.stringify(value))); } }, cap: (c: string, op: string, args: unknown) => h.host.ctx.cap(c, op, args), call, typed: () => ({ call }), on, onViewParams: (fn: (p: unknown, handoff?: unknown) => void) => { fn(h.params, h.handoff); return on("params", fn); }, context: { workspace: "local:ws_1" }, request: async () => h.apps, ui: { setTitle: (_name: string, state?: string) => { h.title = state; }, openView: (o: unknown) => { h.opened.push(o); } } } };
});
import { App } from "../src/App";

const root = document.createElement("div");
document.body.append(root);
let restore: () => void;
const settle = async (): Promise<void> => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
async function open(params: Record<string, unknown> = {}): Promise<void> { h.params = params; await act(async () => { render(<App />, root); }); await settle(); }
const run = <T = unknown>(action: string, input: unknown): Promise<T> => h.host.run<T>(worker, action, input);
const add = async (name: string, ingredients: string[] = ["2 onions"], over = {}): Promise<string> => (await run<{ dish: { id: string } }>("cookbook.dish.add.v1", { name, ingredients, steps: ["Chop.", "Fry for 10 minutes.", "Eat."], ...over })).dish.id;

beforeEach(() => {
  h.host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = h.host.clock.install();
  Object.assign(h, { title: "", params: {}, refuse: null, copied: "", apps: [], notes: [], opened: [], handoff: undefined, answer: null, picture: null }); h.listeners.clear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { h.copied = t; } } });
});
afterEach(async () => { await act(async () => { render(null, root); }); restore(); });

const nameOf = (e: Element): string => (e.getAttribute("aria-label") ?? (e as HTMLInputElement).labels?.[0]?.textContent ?? e.textContent ?? "").replace(/\s+/g, " ").trim();
const controls = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("button, input, textarea, select, [role=option]")];
const fits = (e: Element, name: string | RegExp): boolean => (typeof name === "string" ? nameOf(e) === name : name.test(nameOf(e)));
function find(name: string | RegExp): HTMLElement {
  const hit = controls().find((e) => fits(e, name));
  if (!hit) throw new Error(`No control named ${name}. There are: ${controls().map(nameOf).join(" | ")}`);
  return hit;
}
const has = (name: string | RegExp): boolean => controls().some((e) => fits(e, name));
const press = async (name: string | RegExp): Promise<void> => { const e = find(name); await act(async () => { e.focus(); e.click(); }); await settle(); };
const write = async (name: string, value: string): Promise<void> => { const e = find(name) as HTMLInputElement; await act(async () => { e.focus(); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
/** A key as the browser gives it: Enter presses the button that has the focus, and sends the form of a field. */
const text = (): string => document.body.textContent ?? "";


const pick = async (name: string, at = "input[type=file]"): Promise<void> => {
  const input = document.querySelector<HTMLInputElement>(at);
  if (!input) throw new Error("no file input");
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], name, { type: "image/png" })] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
};
const paste = async (on: Element, name: string, words = ""): Promise<Event> => {
  const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { files: [new File(["x"], name, { type: "image/png" })], getData: () => words } });
  await act(async () => { on.dispatchEvent(e); }); await settle();
  return e;
};
const dish = async (id: string) => (await run<{ dish: { photo?: string; notes: string | null } }>("cookbook.dish.get.v1", { id })).dish;
const images = (): string[] => [...document.querySelectorAll("img")].map((i) => `${i.className} ${i.getAttribute("src")}`);

describe("the photo of a dish", () => {
  it("is chosen or pasted while the dish is written, and saved with it", async () => {
    await add("Rice"); await open(); await press("Add dish");
    await write("Name", "Dal"); await press(/^More details/);
    expect(has("Choose a photo, Photo")).toBe(true);
    await pick("bad.heic", "[data-field=photo] input");
    expect(text()).toContain("This picture cannot be opened here.");
    await pick("one.png", "[data-field=photo] input");
    expect(images()).toEqual([`photo-small ${JPEG}`]); expect(text()).not.toContain("cannot be opened");
    // A copied table brings a picture of itself: in a field its words are meant.
    expect((await paste(find("Notes"), "two.png", "a table")).defaultPrevented).toBe(false);
    await paste(find("Name"), "two.png");
    expect(images()).toEqual([`photo-small ${OTHER}`]);
    await press("Add dish");
    expect(images()).toContain(`dish-photo ${OTHER}`);
    await press("All dishes"); expect(images()).toEqual([`dish-thumb ${JPEG}`]);
  });
  it("is added on the dish's own page and taken off in its form, and Undo brings it back", async () => {
    const id = await add("Dal"); await open({ dish: id });
    expect(images()).toEqual([]);
    await pick("one.png", "input[hidden]");
    expect(text()).toContain("Added a photo of Dal."); expect(images()).toEqual([`dish-photo ${JPEG}`]);
    await press("Undo"); expect((await dish(id)).photo).toBeUndefined(); expect(images()).toEqual([]);
    await paste(document.body, "two.png"); expect(images()).toEqual([`dish-photo ${OTHER}`]);
    await open({ dish: id }); await press("More"); await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.includes("Edit dish"))?.click(); }); await settle();
    await press("Remove the photo"); await press("Save dish");
    expect((await dish(id)).photo).toBeUndefined();
    await press("Undo"); expect((await dish(id)).photo).toBeDefined();
  });
  it("goes with a dish that is saved while the picture is still being made small", async () => {
    await add("Rice"); await open(); await press("Add dish"); await write("Name", "Dal"); await press(/^More details/);
    let made = (): void => {};
    h.picture = new Promise((ok) => { made = ok; });
    await pick("one.png", "[data-field=photo] input"); await press("Add dish");
    made(); await settle(); await settle();
    expect(images()).toEqual([`dish-photo ${JPEG}`]);
    // One that cannot be opened is said, and nothing is saved without it.
    await press("All dishes"); await press("Add dish"); await write("Name", "Pulao"); await press(/^More details/);
    h.picture = new Promise((ok) => { made = ok; });
    await pick("bad.heic", "[data-field=photo] input"); await press("Add dish");
    made(); await settle();
    expect(text()).toContain("This picture cannot be opened here."); expect((find("Name") as HTMLInputElement).value).toBe("Pulao");
    await press("Add dish"); expect(text()).toContain("Pulao"); expect(has("Name")).toBe(false);
  });
  it("is still in the form when Mini closed while the dish was being written", async () => {
    await add("Rice"); await open(); await press("Add dish"); await write("Name", "Dal"); await press(/^More details/); await pick("one.png", "[data-field=photo] input");
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    await act(async () => { render(null, root); }); await open(); await press("Add dish"); await settle();
    expect(text()).toContain("This is the dish you had begun."); expect(images()).toEqual([`photo-small ${JPEG}`]);
  });
});
