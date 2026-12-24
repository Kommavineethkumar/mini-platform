// @vitest-environment happy-dom
// The keyboard alone: one Tab stop for each list, Enter saves from every box, and focus goes somewhere sensible when its control goes.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(), cap: (_op: string, _args: { keys: string[] }): Promise<unknown> => Promise.resolve(), reads: [] as string[],
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), view: { params: {} as Record<string, unknown> },
  settings: {} as Record<string, unknown>, schedule: [] as { op: string; args: Record<string, unknown> }[], entries: [] as Record<string, unknown>[], refuse: "",
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.belongings" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle }, onActive: () => () => {},
    typed: () => ({ call }), call, cap: async (capability: string, op: string, args: { keys: string[] }) => {
      if (capability !== "schedule") { shell.reads.push(...args.keys); return shell.cap(op, args); }
      if (shell.refuse) throw new Error(shell.refuse);
      const entry = args as unknown as Record<string, unknown>;
      if (op === "list") return { schedules: shell.entries };
      shell.schedule.push({ op, args: entry });
      shell.entries = op === "set" ? [{ id: entry.id, enabled: true, tzOffsetMinutes: entry.tzOffsetMinutes, spec: { kind: "daily", at: entry.daily } }] : [];
      return {};
    },
    get settings() { return shell.settings; }, updateSettings: async (patch: object) => { shell.settings = { ...shell.settings, ...patch }; return shell.settings; },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement, wide = false;
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const run = <T = { thing: { id: string } }>(action: string, input: unknown) => host.run<T>(worker, action, input);
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? (e as HTMLElement).textContent?.replace(/\u00a0/g, " ").trim() ?? "";
const top = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop() ?? null;
const buttons = (at: ParentNode = document) => [...at.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
function button(name: string, at: ParentNode = document): HTMLElement {
  const all = buttons(at), hit = all.find((b) => nameOf(b) === name) ?? all.find((b) => nameOf(b).includes(name));
  if (!hit) throw new Error(`No “${name}” among ${all.map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string, at?: ParentNode) => { const b = button(name, at); await act(async () => { b.focus(); b.click(); }); await settle(); };
function field(label: string): HTMLInputElement {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea,select")].filter((i) => [...(i.labels ?? [])].some((l) => l.textContent === label) || i.getAttribute("aria-label") === label).pop();
  if (!el) throw new Error(`No field “${label}”`);
  return el;
}
async function type(label: string, value: string) {
  const el = field(label);
  await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); });
  return el;
}
const key = async (el: Element | null, k: string) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const text = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ");
async function mount(params = {}) { shell.view.params = params; await act(async () => { render(<App />, root); }); await settle(); }

/** The browser parts happy-dom has not: a picture is "read" when its file says it is one, and drawn as a JPEG of a set size. */
function drawing() {
  vi.stubGlobal("createImageBitmap", async (f: File) => { if (!f.name.startsWith("good")) throw new Error("no"); return { width: 3000, height: 2000, close() {} }; });
  const drawn: [number, number, number][] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect() {}, drawImage() {} } as unknown as null);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement, _type?: string, q?: number) {
    drawn.push([this.width, this.height, q ?? 1]);
    // Heavy until it is made lighter once.
    return `data:image/jpeg;base64,/9j/${"A".repeat(this.width > 200 ? (q ?? 1) * 640_000 : 4000)}`;
  });
  vi.stubGlobal("Image", class { naturalWidth = 0; naturalHeight = 0; onload = () => {}; onerror = () => {}; set src(_v: string) { setTimeout(() => this.onerror(), 0); } });
  return drawn;
}
const paste = async (...files: File[]) => { const e = new Event("paste", { bubbles: true, cancelable: true }); Object.defineProperty(e, "clipboardData", { value: { files } }); await act(async () => { document.body.dispatchEvent(e); }); await settle(5); return e; };
const png = (name: string, type = "image/png") => new File(["x"], name, { type });

const boxes = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), kv: { money: { v: 1, currency: "EUR" } } });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.cap = (op, args) => host.ctx.cap("storage.kv", op, args);
  shell.listeners.clear(); shell.ticks.length = 0; shell.reads.length = 0; shell.setTitle.mockClear(); Object.assign(shell, { settings: {}, schedule: [], entries: [], refuse: "" });
  wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  boxes();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const add = async (name: string, x: Record<string, unknown> = {}) => (await run("belongings.add.v1", { name, ...x })).thing.id;

describe("the list of things", () => {
  it("is one stop for Tab, and the stop follows the arrow keys", async () => {
    for (const name of ["Bike", "Drill", "Kettle"]) await add(name);
    await mount();
    const all = [...root.querySelectorAll<HTMLElement>(".bl-card button")];
    expect(all.map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    all[0]?.focus();
    await key(document.activeElement, "ArrowDown");
    expect(all.map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
    expect(document.activeElement).toBe(all[1]);
  });
  it("keeps the keyboard on the page when Show all things goes", async () => {
    for (let i = 0; i < 9; i++) await add(`Thing ${i}`);
    await mount();
    await type("Search your things", "zzz");
    await press("Show all things");
    expect(document.activeElement?.closest(".bl-main")).not.toBeNull();
  });
});

describe("Enter in the forms", () => {
  it("adds a thing from the box for the day it was bought", async () => {
    await mount();
    await press("More details");
    await type("What is it", "Kettle");
    await key(field("Bought on"), "Enter");
    expect(top()).toBeNull();
    expect(text()).toContain("Kettle");
  });
  it("lends a thing from the box for the day it is due back", async () => {
    await add("Drill");
    await mount();
    await press("Drill"); await press("Lend it");
    await type("Who has it", "Ana");
    await key(field("Back by (optional)"), "Enter");
    expect(text()).toContain("Lent to Ana");
  });
});

describe("a button that takes itself away", () => {
  it("hands the keyboard to the next photo left out, not to nothing", async () => {
    drawing();
    await mount();
    await press("More details");
    await paste(png("good1.png"), png("good2.png"));
    await settle(20);
    await press("Leave out photo 2");
    expect(nameOf(document.activeElement ?? root)).toBe("Leave out photo 1");
  });
});
