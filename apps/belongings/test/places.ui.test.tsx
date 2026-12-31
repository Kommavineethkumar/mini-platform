// @vitest-environment happy-dom
// The things by where they are: the cards of places, one place, and what is done to a whole place. The real view over the real worker.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { faces, noteText, placeProblem, type Place, placesIn, placeText, sameName } from "../src/placeList";
import { placePaper } from "../src/printPlace";
import type { ThingRow } from "../src/rows";
import { fold as foldText } from "../src/thing";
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
const text = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ");
const rows = (heading = "All things") => [...([...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === heading)?.querySelectorAll("li") ?? [])].map((li) => (li.querySelector("button")?.textContent ?? "").replace(/\u00a0/g, " ").replace(" · , ", " · "));
async function mount(params = {}) { shell.view.params = params; await act(async () => { render(<App />, root); }); await settle(); }

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), kv: { money: { v: 1, currency: "EUR" } } });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.cap = (op, args) => host.ctx.cap("storage.kv", op, args);
  shell.listeners.clear(); shell.ticks.length = 0; shell.reads.length = 0; shell.setTitle.mockClear(); Object.assign(shell, { settings: {}, schedule: [], entries: [], refuse: "" });
  wide = false; localStorage.clear();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const row = (id: string, x: Partial<ThingRow> = {}): ThingRow => ({ id, name: id, canReturn: false, underWarranty: false, photos: 0, ...x });
const cards = () => [...root.querySelectorAll<HTMLElement>(".bl-place")].map((c) => [...c.querySelectorAll(":scope > :not(.bl-faces)")].map((e) => e.textContent).join("").replace(/\u00a0/g, " "));
const kept = (id: string) => (host.kv.get(`thing:${id}`) as { place?: string }).place;
async function home(): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const f of [{ name: "Oven", place: "Kitchen", price: 640 }, { name: "Kettle", place: "Kitchen" }, { name: "Drill", place: "Shed 10", price: 80 }, { name: "Rake", place: "Shed 2" }, { name: "Passport" }]) ids[f.name] = (await run("belongings.add.v1", f)).thing.id;
  return ids;
}

describe("the places, worked out", () => {
  it("puts together one place written in two ways, orders numbers as numbers, and has what is nowhere at the end", () => {
    const all = placesIn([row("a", { place: "Küche", price: 1.5 }), row("b", { place: "kuche", lent: { to: "Ana", since: "2026-12-01", back: "2026-12-20" } }), row("c", { place: "Box 10" }), row("d", { place: "Box 2" }), row("e"), row("f", { place: "Attic", gone: "2026-01-01" })], "2026-12-24");
    expect(all.map((p) => [p.name, p.things.length, p.worth, p.unpriced])).toEqual([["Box 2", 1, 0, 1], ["Box 10", 1, 0, 1], ["Küche", 2, 1500, 1], ["", 1, 0, 1]]);
    expect(noteText(all[2] as Place)).toBe("1 coming up, 1 lent out");
  });
  it("shows those with a photo first, and knows a name that is taken", () => {
    const [p] = placesIn([row("a", { place: "Hall" }), row("b", { place: "Hall", photos: 2 })], "2026-12-24");
    expect(faces((p as Place), 1).map((r) => r.id)).toEqual(["b"]);
    expect(sameName([(p as Place)], " hall ", "loft")?.name).toBe("Hall"); expect(sameName([(p as Place)], "HALL", "hall")).toBeUndefined();
    expect(placeProblem("  ")).toContain("Give the place a name"); expect(placeProblem("x".repeat(41))).toContain("40 characters");
  });
  it("writes a place as text and on paper, with nothing in a name read as markup", () => {
    const [p] = placesIn([row("a", { name: "<img src=x>", place: "Box", maker: "A&B", serial: "S-1", price: 12 })], "2026-12-24"), say = (n: number) => `€${n / 1000}`;
    expect(placeText((p as Place), say)).toBe("Box: 1 thing, €12\n- <img src=x>, A&B");
    const paper = placePaper((p as Place), "Box", new Map([["a", 'x" onerror="y']]), "2026-12-24", say);
    expect(paper).toContain("&lt;img src=x&gt;"); expect(paper).toContain("A&amp;B, Serial number S-1"); expect(paper).not.toContain("onerror"); expect(paper).not.toContain("<img");
  });
});

describe("by place", () => {
  it("is offered once there are two places, and is how the app opens the next time", async () => {
    await run("belongings.add.v1", { name: "Oven", place: "Kitchen" }); await mount();
    expect(text()).not.toContain("By place");
    await run("belongings.add.v1", { name: "Drill", place: "Shed" }); await act(async () => { render(null, root); }); await mount();
    await press("By place");
    expect(cards()).toHaveLength(2);
    await act(async () => { render(null, root); }); await mount();
    expect(cards()).toHaveLength(2);
    await press("All things"); expect(rows()).toHaveLength(2);
  });
  it("shows what is in each place and what it cost, opens one, and goes back to its card", async () => {
    await home(); await mount(); await press("By place");
    expect(cards()).toEqual(["Kitchen, 2 things, €640", "Shed 2, 1 thing", "Shed 10, 1 thing, €80", "No place yet, 1 thing"]);
    expect(text()).toContain("3 places, €720 in all, 3 have no price");
    await press("Kitchen");
    expect(document.activeElement?.textContent).toBe("Kitchen"); expect(rows()).toHaveLength(2); expect(text()).toContain("2 things, €640, 1 has no price");
    await press("All places"); await settle(30);
    expect((document.activeElement as HTMLElement).dataset.place).toBe("kitchen");
  });
  it("adds a thing to the place that is open", async () => {
    await home(); await mount(); await press("By place"); await press("Shed 2"); await press("Add thing");
    expect(field("Where it is kept").value).toBe("Shed 2");
  });
  it("renames a place with everything in it, stays there, and takes it back in one press", async () => {
    const ids = await home(); await mount(); await press("By place"); await press("Kitchen");
    await press("More for Kitchen"); await press("Rename…"); await type("Name", "Cooking"); await press("Rename", top() ?? document);
    expect(root.querySelector(".bl-room h2")?.textContent).toBe("Cooking"); expect([kept(ids.Oven ?? ""), kept(ids.Kettle ?? "")]).toEqual(["Cooking", "Cooking"]);
    await press("Undo"); await settle(80);
    expect([kept(ids.Oven ?? ""), kept(ids.Kettle ?? "")]).toEqual(["Kitchen", "Kitchen"]); expect(root.querySelector(".bl-room h2")?.textContent).toBe("Kitchen");
  });
  it("takes back what it can when one of the things was changed since", async () => {
    const ids = await home(); await mount(); await press("By place"); await press("Kitchen");
    await press("More for Kitchen"); await press("Rename…"); await type("Name", "Cooking"); await press("Rename", top() ?? document);
    const [first = "", second = ""] = [ids.Kettle, ids.Oven];
    await run("belongings.update.v1", { id: first, place: "Van" });
    await press("Undo"); await settle(80);
    expect([kept(first), kept(second)]).toEqual(["Van", "Kitchen"]); expect(text()).toContain("“Kettle” was changed again since");
  });
  it("says when a new name puts two places together", async () => {
    const ids = await home(); await mount(); await press("By place"); await press("Shed 2");
    await press("More for Shed 2"); await press("Rename…"); await type("Name", "shed 10");
    expect(top()?.textContent).toContain("There is a place called Shed 10 already. Its 1 thing and these become one place.");
    await press("Put them together"); expect(foldText(kept(ids.Rake ?? "") ?? "")).toBe("shed 10"); expect(rows()).toHaveLength(2);
  });
  it("moves the chosen things to a place written as it is there, and asks for what is missing", async () => {
    const ids = await home(); await mount(); await press("By place"); await press("Kitchen"); await press("Move things");
    await press("Move", top() ?? document); expect(top()?.textContent).toContain("Choose at least one thing.");
    const box = [...(top()?.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ?? [])].find((i) => i.closest("label")?.textContent?.includes("Kettle"));
    await act(async () => { box?.click(); });
    await type("Where to", "KITCHEN"); await press("Move", top() ?? document); expect(top()?.textContent).toContain("They are in Kitchen already.");
    await type("Where to", "shed 2"); await press("Move", top() ?? document);
    expect(kept(ids.Kettle ?? "")).toBe("Shed 2"); expect(kept(ids.Oven ?? "")).toBe("Kitchen"); expect(text()).toContain("Moved to Shed 2: Kettle");
  });
  it("tells what a search among many things to move finds", async () => {
    await home(); for (let i = 0; i < 10; i++) await run("belongings.add.v1", { name: `Cup ${i}`, place: "Kitchen" });
    await mount(); await press("By place"); await press("Kitchen"); await press("Move things");
    const told = () => [...(top()?.querySelectorAll('.bl-field .sr-only[role="status"]') ?? [])].map((e) => e.textContent).filter(Boolean);
    expect(told()).toEqual([]);
    await type("Search in Kitchen", "cup 7"); expect(told()).toEqual(["1 thing found"]);
    await type("Search in Kitchen", "boat"); expect(told()).toEqual(["Nothing fits."]);
  });
  it("says where the last thing without a place is, and shows the places again when that one is empty", async () => {
    const ids = await home(); await mount(); await press("By place"); await press("No place yet"); await press("Say where they are");
    await press("Kitchen", top() ?? document); await press("Move", top() ?? document);
    expect(kept(ids.Passport ?? "")).toBe("Kitchen"); expect(cards()[0]).toBe("Kitchen, 3 things, €640"); expect(text()).not.toContain("No place yet");
  });
  it("prints the place alone, and says so where a window cannot print", async () => {
    await home(); await mount(); await press("By place"); await press("Kitchen");
    let seen = "";
    vi.stubGlobal("print", () => { window.dispatchEvent(new Event("beforeprint")); seen = document.querySelector(".bl-print")?.shadowRoot?.textContent ?? ""; window.dispatchEvent(new Event("afterprint")); });
    await press("More for Kitchen"); await press("Print"); await settle(20);
    expect(seen).toContain("Kettle"); expect(seen).not.toContain("Drill"); expect(document.querySelector(".bl-print")).toBeNull();
    vi.stubGlobal("print", () => {});
    await press("More for Kitchen"); await press("Print"); await settle(1600);
    expect(text()).toContain("This window cannot print. Copy the list instead."); expect(document.querySelector(".bl-print")).toBeNull();
  });
});
