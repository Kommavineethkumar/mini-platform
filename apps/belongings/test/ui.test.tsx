// @vitest-environment happy-dom
// The real view over the real worker, on the test host: what a person sees and presses.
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
const send = (name: string, v: unknown) => { for (const fn of shell.listeners.get(name) ?? []) fn(v); };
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
const rows = (heading = "All things") => [...([...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === heading)?.querySelectorAll("li") ?? [])].map((li) => (li.querySelector("button")?.textContent ?? "").replace(/\u00a0/g, " ").replace(" · , ", " · "));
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

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), kv: { money: { v: 1, currency: "EUR" } } });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.cap = (op, args) => host.ctx.cap("storage.kv", op, args);
  shell.listeners.clear(); shell.ticks.length = 0; shell.reads.length = 0; shell.setTitle.mockClear(); Object.assign(shell, { settings: {}, schedule: [], entries: [], refuse: "" });
  wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("first run", () => {
  it("has the form open, a name and Enter are enough, and the thing's page opens", async () => {
    await mount(); await settle(20);
    expect(root.querySelectorAll(".btn.primary")).toHaveLength(1);
    expect(document.activeElement).toBe(field("What is it"));
    await press("Add thing");
    expect(root.querySelector(".bl-new")?.textContent).toContain("Give it a name.");
    await key(await type("What is it", "Kettle"), "Enter");
    expect(top()?.textContent).toContain("Kettle"); await press("Close");
    expect(rows()).toEqual(["Kettle"]);
    expect(text()).toContain("Added: Kettle");
    expect(shell.setTitle).toHaveBeenLastCalledWith("Belongings", "1 thing");
    await press("Undo");
    expect(text()).toContain("What do you own, and where is it?");
  });
  it("shows the day a warranty ends, from a common name and how long it is", async () => {
    await mount();
    await press("Bicycle");
    expect(field("What is it").value).toBe("Bicycle"); expect(document.activeElement).toBe(field("Where it is kept"));
    await type("Where it is kept", "Shed");
    await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "2 years")?.click(); });
    expect(text()).toContain("Until 24 December 2028");
    await press("Add thing");
    expect(top()?.textContent).toContain("Until 24 December 2028");
  });
  it("carries what is filled in over to the whole form", async () => {
    await mount();
    await type("What is it", "Lamp"); await type("Where it is kept", "Hall"); await press("More details");
    expect(field("What is it").value).toBe("Lamp");
    await type("Serial number", "L-1"); await press("Add thing", top() ?? document);
    expect(rows()[0]).toContain("Hall");
  });
  it("shows an example with one press and removes it with another", async () => {
    await mount();
    await press("See an example");
    expect(top()?.textContent).toContain("Washing machine (example)"); expect(top()?.textContent).toContain("Until 24 October 2028");
    await press("Close");
    expect(text()).toContain("The washing machine is an example.");
    await press("Remove the example");
    expect(text()).toContain("What do you own, and where is it?");
  });
  it("is ready to type in when it is asked to start, and leaves a list with things as it is", async () => {
    await mount({ startWith: "first" }); await settle(20);
    expect(document.activeElement).toBe(field("What is it"));
    await run("belongings.add.v1", { name: "Sofa" }); await act(async () => { render(null, root); }); await mount({ startWith: "first" }); await act(async () => { send("params", { startWith: "first" }); }); await settle(20);
    expect(root.querySelector(".bl-new")).toBeNull(); expect(document.activeElement).toBe(document.body);
  });
  it("keeps the currency of the person's country once, before any price is written", async () => {
    host.kv.delete("money");
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["pl-PL"]);
    await mount();
    expect(host.kv.get("money")).toEqual({ v: 1, currency: "PLN" });
  });
});

describe("writing a thing down", () => {
  it("says at once when a return and a warranty end, and keeps all of it", async () => {
    await mount();
    await press("Laptop"); await press("More details");
    expect(field("What is it").value).toBe("Laptop");
    await type("Bought on", "2026-12-20");
    await type("Can be returned", "days");
    await type("Warranty", "years");
    expect(top()?.textContent).toContain("Until 19 January 2027");
    expect(top()?.textContent).toContain("Until 20 December 2028");
    await type("Price (€)", "1.349,00"); await type("Serial number", "PF-4K");
    await press("Add thing", top() ?? document);
    expect(rows()[0]).toBe("LaptopReturn by 19 Jan");
    await press("Laptop");
    for (const words of ["Until 20 December 2028", "PF-4K", "€1,349", "20 December 2026"]) expect(top()?.textContent).toContain(words);
  });
  it("says what is wrong beside what was typed, and loses none of it", async () => {
    await mount();
    await press("More details");
    await press("Add thing", top() ?? document);
    expect(top()?.textContent).toContain("Give it a name");
    await type("What is it", "Sofa"); await type("Price (€)", "a lot");
    await press("Add thing", top() ?? document);
    expect(top()?.textContent).toContain("Type the price as a number, like 249.50.");
    await type("Price (€)", ""); await type("Warranty", "months");
    expect(top()?.textContent).toContain("Counted from the day it was bought. Fill that in too.");
    await press("Add thing", top() ?? document);
    expect(top()?.textContent).toContain("Say when it was bought");
    expect(field("What is it").value).toBe("Sofa");
  });
  it("asks before Escape or a press outside throws away what was typed", async () => {
    await mount();
    await press("Laptop"); await press("More details");
    await key(field("What is it"), "Escape");
    expect(top()).toBeNull();
    await press("More details"); await type("Serial number", "PF-4K");
    await key(field("What is it"), "Escape");
    expect(top()?.textContent).toContain("What you typed here will be lost.");
    await press("Keep editing");
    expect(field("Serial number").value).toBe("PF-4K");
    await key(field("What is it"), "Escape"); await press("Discard"); await settle(40);
    expect(top()).toBeNull();
    expect(nameOf(document.activeElement ?? root)).toBe("More details");
  });
  it("takes the keyboard to the field that is wrong", async () => {
    await mount();
    await press("More details"); await press("Add thing", top() ?? document);
    expect(document.activeElement).toBe(field("What is it"));
    await type("What is it", "Sofa"); await type("Price (€)", "a lot"); await press("Add thing", top() ?? document);
    expect(document.activeElement).toBe(field("Price (€)"));
  });
  it("edits, and the undo puts everything back", async () => {
    const { thing } = await run("belongings.add.v1", { name: "Sofa", place: "Hall", bought: "2026-01-10", warrantyMonths: 24 });
    const before = host.kv.get(`thing:${thing.id}`);
    await mount({ thing: thing.id });
    await press("Edit");
    expect(field("Warranty").value).toBe("years");
    await type("Where it is kept", "Loft"); await type("Warranty", "none");
    await press("Save changes");
    expect(host.kv.get(`thing:${thing.id}`)).toMatchObject({ place: "Loft" });
    expect(host.kv.get(`thing:${thing.id}`)).not.toHaveProperty("warranty");
    await press("Undo");
    expect(host.kv.get(`thing:${thing.id}`)).toEqual(before);
  });
});

describe("the list", () => {
  beforeEach(async () => {
    for (const f of [{ name: "Washing machine", place: "Kitchen", serial: "FD 9907", bought: "2026-03-10", warrantyMonths: 24 }, { name: "Boots", place: "Hall", returnUntil: "2026-12-30" }, { name: "Drill", place: "Garage" }, { name: "Kettle", place: "Kitchen" }, { name: "TV" }, { name: "A" }, { name: "B" }, { name: "C" }]) await run("belongings.add.v1", f);
    await run("belongings.lend.v1", { name: "Drill", to: "Ana", since: "2026-11-03" });
    await run("belongings.gone.v1", { name: "TV" });
  });
  it("shows what is coming up, all things, and folds away what is gone", async () => {
    await mount();
    expect(rows("Coming up")).toEqual(["BBootsReturn by 30 Dec · Hall"]);
    expect(rows()).toEqual(["AA", "BB", "BBootsReturn by 30 Dec · Hall", "CC", "DrillLent to Ana since 3 Nov · Garage", "KettleKitchen", "Washing machineWarranty until Mar 2028 · Kitchen"]);
    expect(button("Sold or gone (1)").getAttribute("aria-expanded")).toBe("false");
    expect(shell.setTitle).toHaveBeenLastCalledWith("Belongings", "1 coming up");
  });
  it("searches every field, filters, and offers the way back when nothing fits", async () => {
    await mount();
    await type("Search your things", "9907");
    expect(rows()).toEqual(["Washing machineWarranty until Mar 2028 · Kitchen"]);
    expect(rows("Coming up")).toEqual([]);
    await type("Search your things", "tv");
    expect(rows("Sold or gone")).toHaveLength(1);
    await type("Search your things", "piano");
    await press("Add “piano”");
    expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("piano");
    await press("Cancel");
    await press("Show all things");
    expect(rows()).toHaveLength(7);
    await press("Lent out");
    expect(rows()).toEqual(["DrillLent to Ana since 3 Nov · Garage"]);
    await press("Drill is back");
    // The filter that is on stays, though nothing is left under it.
    expect(text()).toContain("Nothing fits");
    expect(button("Lent out").getAttribute("aria-pressed")).toBe("true");
    await press("Undo");
    expect(rows()).toHaveLength(1);
    await press("Lent out");
    expect(rows()).toHaveLength(7);
  });
  it("moves through the rows with the arrow keys", async () => {
    await mount();
    const first = root.querySelector<HTMLElement>(".bl-card button");
    first?.focus();
    await key(first, "ArrowDown");
    expect(nameOf(document.activeElement ?? root)).toBe("AA");
    await key(document.activeElement, "ArrowUp");
    expect(document.activeElement).toBe(first);
  });
  it("takes the keyboard to a thing opened with it in a wide pane, and Escape brings it back", async () => {
    wide = true;
    await mount();
    await press("Kettle");
    expect(document.activeElement?.tagName).toBe("ASIDE");
    await key(document.activeElement, "Escape");
    await settle(30);
    expect(document.activeElement?.closest("li")?.textContent).toContain("Kettle");
  });
  it("keeps the focus in the list after a delete, and brings the thing back", async () => {
    await mount();
    await press("Kettle");
    await press("More for Kettle"); await press("Delete");
    await settle(30);
    expect(rows()).toHaveLength(6);
    expect(document.activeElement?.closest("li")?.textContent).toContain("Washing machine");
    await press("More"); await press("Deleted things");
    await press("Bring back Kettle");
    await settle(30);
    expect(nameOf(document.activeElement ?? root)).toBe("Close");
    expect(rows()).toHaveLength(7);
  });
  it("reads again when something else changed it, and when the day turns", async () => {
    await mount();
    await run("belongings.add.v1", { name: "Added by the Agent" });
    send("storage.changed", { appId: "dev.mini.other", workspace: "local:ws_1", key: "thing:1" });
    await settle(90);
    expect(text()).not.toContain("Added by the Agent");
    send("storage.changed", { appId: "dev.mini.belongings", workspace: "local:ws_1", key: "thing:1" });
    await settle(90);
    expect(text()).toContain("Added by the Agent");
    host.clock.set(new Date(2026, 11, 31, 0, 1));
    await act(async () => { for (const t of shell.ticks) t(); }); await settle();
    expect(rows("Coming up")).toEqual([]);
  });
});

describe("one thing", () => {
  it("is lent and comes back, and its past loans stay on its page", async () => {
    const { thing } = await run("belongings.add.v1", { name: "Drill" });
    await mount({ thing: thing.id });
    await press("Lend it");
    await press("Lend it", top() ?? document);
    expect(top()?.textContent).toContain("Say who has it");
    await type("Who has it", "Ana"); await type("Since", "2026-12-01");
    await press("Lend it", top() ?? document);
    expect(top()?.textContent).toContain("Lent to Ana since 1 Dec");
    await press("It's back", top() ?? document);
    expect(top()?.textContent).toContain("Lent before");
    expect(top()?.textContent).toContain("1 Dec to 24 December 2026");
  });
  it("says on its page that a loan was due back, once that day is over", async () => {
    const { thing } = await run("belongings.add.v1", { name: "Tent" });
    await run("belongings.lend.v1", { id: thing.id, to: "Ana", since: "2026-12-05", back: "2026-12-19" });
    await mount({ thing: thing.id });
    expect(top()?.textContent).toContain("Lent to Ana since 5 Dec, was due back 19 Dec");
    await run("belongings.lend.v1", { id: thing.id, to: "Ana", back: "2026-12-24", change: true });
    await act(async () => render(null, root)); await mount({ thing: thing.id });
    expect(top()?.textContent).toContain("since 5 Dec, due back today");
  });
  it("copies the serial number with one press", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, languages: ["en"], language: "en", clipboard: { writeText } });
    const { thing } = await run("belongings.add.v1", { name: "Drill", serial: "0482213" });
    await mount({ thing: thing.id });
    await press("Copy serial number");
    expect(writeText).toHaveBeenCalledWith("0482213");
    expect(text()).toContain("Serial number copied");
  });
  it("is marked sold or gone, and taken back", async () => {
    const { thing } = await run("belongings.add.v1", { name: "Drill" });
    await mount({ thing: thing.id });
    await press("More for Drill"); await press("Sold or gone");
    expect(top()?.textContent).toContain("Sold or gone since 24 December 2026");
    await press("I still have it");
    expect(rows()).toEqual(["Drill"]);
  });
});

describe("photos", () => {
  it("are made small, kept, shown large, and removed with a way back", async () => {
    const drawn = drawing();
    const { thing } = await run("belongings.add.v1", { name: "Fridge" });
    await mount({ thing: thing.id });
    expect((await paste(png("good.png"))).defaultPrevented).toBe(true);
    expect(drawn).toEqual([[1400, 933, 0.82], [1400, 933, 0.68], [112, 112, 0.72]]);
    expect(text()).toContain("Photo added: Fridge");
    expect(root.querySelector(".bl-thumb img")).not.toBeNull();
    await press("Open photo 1 of Fridge");
    expect(top()?.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/jpeg/);
    await press("Remove photo");
    expect(document.querySelector(".bl-photo")).toBeNull();
    await press("Undo");
    expect(document.querySelectorAll(".bl-photo")).toHaveLength(1);
  });
  it("explains a file that cannot be read, and keeps the ones that can", async () => {
    drawing();
    const { thing } = await run("belongings.add.v1", { name: "Fridge" });
    await mount({ thing: thing.id });
    await paste(png("bad.tiff", "image/tiff"), png("good.png"));
    await settle(20);
    expect(text()).toContain("“bad.tiff” cannot be opened here. Try a JPEG or PNG, or paste a screenshot.");
    expect(document.querySelectorAll(".bl-photo")).toHaveLength(1);
  });
  it("names several unreadable files in one message, and does not count them as photos", async () => {
    drawing();
    const { thing } = await run("belongings.add.v1", { name: "Fridge" });
    await mount({ thing: thing.id });
    await paste(png("IMG_1.HEIC", ""), png("good1.png"), png("a very long name from a camera or a chat 0042.HEIC", ""), png("good2.png"), png("good3.png"));
    await settle(30);
    expect(text()).toContain("“IMG_1.HEIC” and 1 more cannot be opened here.");
    expect(text()).not.toContain("left out");
    expect(text()).toContain("3 photos added: Fridge");
    expect(document.querySelectorAll(".bl-photo")).toHaveLength(3);
    await paste(png("good4.png"), png("good5.png"));
    await settle(30);
    expect(text()).toContain("A thing can have 4 photos, so 1 was left out.");
    await press("Undo");
    expect(document.querySelectorAll(".bl-photo")).toHaveLength(3);
    await press("Undo"); // of the three together
    expect(document.querySelectorAll(".bl-photo")).toHaveLength(0);
  });
  it("says so in the form of a new thing, and what was typed stays", async () => {
    drawing();
    await mount();
    await press("More details"); await type("What is it", "Fridge");
    await paste(png("a very long name from a camera or a chat 0042.HEIC", ""), png("good.png"));
    await settle(20);
    expect(top()?.querySelector('[role="alert"]')?.textContent).toBe("“a very long name fr…at 0042.HEIC” cannot be opened here. Try a JPEG or PNG, or paste a screenshot.");
    expect(field("What is it").value).toBe("Fridge");
    expect(top()?.querySelectorAll(".bl-picked")).toHaveLength(1);
  });
  it("are saved to a file, and Mini says where it went", async () => {
    drawing();
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    await mount({ thing: (await run("belongings.add.v1", { name: "TV / radio" })).thing.id });
    await paste(png("good.png")); await settle(20);
    await press("Open photo 1 of TV / radio"); await press("Save to a file");
    expect(saved).toEqual(["TV - radio.jpg"]);
    expect(text()).toContain("Saving “TV - radio.jpg” to your downloads.");
  });
  it("can come with a new thing, and are not read again to show the list", async () => {
    drawing();
    await mount();
    await press("More details"); await type("What is it", "Fridge");
    await paste(png("good.png"), png("good2.png"));
    await settle(20);
    await press("Leave out photo 2");
    await press("Add thing", top() ?? document);
    expect(rows()).toEqual(["Fridge"]); // its photo stands where the letter was
    expect(shell.reads.filter((k) => k.startsWith("photo:"))).toEqual([]);
    expect([...host.kv.keys()].filter((k) => k.startsWith("photo:"))).toHaveLength(1);
  });
  it("leaves a pasted text to the field", async () => {
    await mount({ thing: (await run("belongings.add.v1", { name: "Fridge" })).thing.id });
    expect((await paste()).defaultPrevented).toBe(false);
  });
});

describe("a whole room, and the prices that are missing", () => {
  it("adds one after another in the same place, with Added said in the form", async () => {
    await run("belongings.add.v1", { name: "Sofa", place: "Hall" });
    await mount();
    await press("Add thing");
    await type("What is it", "Oven"); await type("Where it is kept", "Kitchen"); await type("Serial number", "OV-1");
    await press("Add and start another");
    expect(top()?.textContent).toContain("Added: Oven");
    expect([field("What is it").value, field("Where it is kept").value, field("Serial number").value]).toEqual(["", "Kitchen", ""]);
    expect(document.activeElement).toBe(field("What is it"));
    await key(field("What is it"), "Escape");
    expect(top()).toBeNull();
    await press("Add thing");
    await type("What is it", "Kettle"); await type("Where it is kept", "Kitchen");
    await press("Add and start another");
    await key(await type("What is it", "Toaster"), "Enter");
    expect(top()).toBeNull();
    const { things } = await run<{ things: { name: string; place: string; serial?: string }[] }>("belongings.list.v1", {});
    expect(things.map((t) => `${t.name}, ${t.place}, ${t.serial ?? ""}`)).toEqual(["Kettle, Kitchen, ", "Oven, Kitchen, OV-1", "Sofa, Hall, ", "Toaster, Kitchen, "]);
  });
  it("begins in the place that is on show", async () => {
    await run("belongings.add.v1", { name: "Sofa", place: "Hall" }); await run("belongings.add.v1", { name: "Oven", place: "Kitchen" });
    await mount();
    await type("Place", "Kitchen");
    await press("Add thing");
    expect(field("Where it is kept").value).toBe("Kitchen");
  });
  it("writes down another one of the same, without the first one's serial number", async () => {
    await run("belongings.add.v1", { name: "Office chair", place: "Study", maker: "Herman", serial: "A-1", price: 420.5, bought: "2026-12-01", warrantyMonths: 24, notes: "Squeaks" });
    await mount();
    await press("Office chair"); await press("More for Office chair"); await press("Add another like this…");
    expect([field("What is it").value, field("Maker").value, field("Serial number").value, field("Notes").value]).toEqual(["Office chair", "Herman", "", ""]);
    await key(await type("Serial number", "A-2"), "Enter");
    const { things } = await run<{ things: Record<string, unknown>[] }>("belongings.list.v1", {});
    expect(things.map((t) => t.serial).sort()).toEqual(["A-1", "A-2"]);
    expect(things.map((t) => [t.price, t.warrantyMonths, t.bought, t.place])).toEqual([[420.5, 24, "2026-12-01", "Study"], [420.5, 24, "2026-12-01", "Study"]]);
  });
  it("offers who borrowed before, and the usual days it is back", async () => {
    const drill = (await run("belongings.add.v1", { name: "Drill" })).thing.id;
    await run("belongings.lend.v1", { id: drill, to: "Ana", since: "2026-11-01" }); await run("belongings.returned.v1", { id: drill });
    await mount();
    await press("Drill"); await press("Lend it");
    await press("Ana", top() ?? document); await press("In 2 weeks", top() ?? document);
    expect(field("Back by (optional)").value).toBe("2027-01-07");
    await key(field("Who has it"), "Enter");
    expect((await run<{ thing: { lent: unknown } }>("belongings.get.v1", { id: drill })).thing.lent).toEqual({ to: "Ana", since: "2026-12-24", back: "2027-01-07" });
  });
  it("fills in every missing price in one window, says which cannot be read, and takes them all back", async () => {
    for (const name of ["Ring", "Sofa", "Table"]) await run("belongings.add.v1", { name });
    await mount();
    await press("More"); await press("For insurance"); await press("Fill in missing prices");
    const price = (of: string) => [...document.querySelectorAll<HTMLInputElement>("input")].find((i) => i.getAttribute("aria-label")?.startsWith(`Price of ${of}`))?.getAttribute("aria-label") ?? "";
    await type(price("Ring"), "250"); await key(await type(price("Sofa"), "a lot"), "Enter");
    expect(document.activeElement?.getAttribute("aria-label")).toBe(price("Sofa"));
    await type(price("Sofa"), "799"); await press("Save 2 prices");
    expect(top()?.textContent).toContain("€1,049 for 2 things. 1 more has no price.");
    await press("Close", top() ?? document); await press("Undo");
    const { things } = await run<{ things: { price?: number }[] }>("belongings.list.v1", {});
    expect(things.map((t) => t.price)).toEqual([undefined, undefined, undefined]);
  });
});

describe("under More", () => {
  it("adds up for the insurance and copies the list", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, languages: ["en"], language: "en", clipboard: { writeText } });
    await run("belongings.add.v1", { name: "Sofa", place: "Hall", price: 799 });
    await run("belongings.add.v1", { name: "Ring" });
    await mount();
    await press("More"); await press("For insurance");
    expect(top()?.textContent).toContain("€799 for 1 thing. 1 more has no price.");
    await press("Copy list");
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("- Sofa; €799"));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await press("Save as a spreadsheet file");
    expect(text()).toContain("Saving “Belongings 2026-12-24.csv” to your downloads.");
  });
  it("changes the currency without touching the numbers", async () => {
    await run("belongings.add.v1", { name: "Sofa", price: 799 });
    await mount();
    await press("More"); await press("Currency");
    await type("Prices are in", "INR"); await press("Save");
    expect(text()).toContain("Prices are now in Indian rupees");
    await press("Sofa");
    expect(top()?.textContent).toContain("₹799");
  });
  it("asks before it deletes for good", async () => {
    await run("belongings.add.v1", { name: "Sofa" }); await run("belongings.add.v1", { name: "Ring" });
    await run("belongings.delete.v1", { name: "Ring" });
    await mount();
    await press("More"); await press("Deleted things"); await press("Delete all for good");
    expect(top()?.textContent).toContain("This cannot be undone.");
    await press("Delete for good");
    expect(top()?.textContent).toContain("Nothing left to bring back.");
    expect([...host.kv.keys()].filter((k) => k.startsWith("bin:"))).toEqual([]);
  });
});

describe("the morning reminder", () => {
  const sets = () => shell.schedule.filter((s) => s.op === "set").map((s) => s.args);
  const offset = 0 - new Date(2026, 11, 24, 10).getTimezoneOffset();
  const menu = async () => { await press("More"); await press("Remind me in the morning"); };
  it("is off until it is turned on, then runs once each day at the time given, and can be turned off", async () => {
    await run("belongings.add.v1", { name: "Boots" });
    await mount();
    expect(shell.schedule).toEqual([]);
    await menu();
    const box = top()?.querySelector<HTMLElement>("[role=switch]");
    expect(box?.getAttribute("aria-checked")).toBe("true"); expect(top()?.textContent).toContain("Only while Mini is open.");
    await type("Time", "08:15"); await press("Save");
    expect(shell.settings).toEqual({ remind: true, remindAt: "08:15" });
    expect(sets()).toEqual([{ id: "morning", action: "belongings.remind.v1", daily: "08:15", enabled: true, label: "Morning reminder", tzOffsetMinutes: offset }]);
    expect(text()).toMatch(/Reminder on, at 0?8:15/);
    await menu();
    await act(async () => { top()?.querySelector<HTMLElement>("[role=switch]")?.click(); }); await press("Save");
    expect(shell.schedule.at(-1)).toEqual({ op: "remove", args: { id: "morning" } }); expect(shell.settings).toMatchObject({ remind: false });
  });
  it("is set again after a clock change, and left alone otherwise", async () => {
    shell.settings = { remind: true, remindAt: "09:00" };
    shell.entries = [{ id: "morning", enabled: true, tzOffsetMinutes: offset, spec: { kind: "daily", at: "09:00" } }];
    await mount();
    expect(shell.schedule).toEqual([]);
    shell.entries = [{ id: "morning", enabled: true, tzOffsetMinutes: offset - 60, spec: { kind: "daily", at: "09:00" } }];
    await act(async () => { send("visibility", true); }); await settle();
    expect(sets()).toMatchObject([{ daily: "09:00", tzOffsetMinutes: offset }]);
  });
  it("stays as it was, and says why, when Mini refuses", async () => {
    await run("belongings.add.v1", { name: "Boots" });
    await mount(); await menu();
    shell.refuse = "Mini did not allow it."; await press("Save");
    expect(top()?.textContent).toContain("Mini did not allow it."); expect(shell.settings).toEqual({});
  });
});

describe("what moves", () => {
  it("names a thing apart in each list it stands in, and settles the first one in place of the empty page", async () => {
    await mount();
    const played: Element[] = [];
    vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function (this: HTMLElement) { played.push(this); return { cancel() {} } as unknown as Animation; });
    await press("Add thing");
    await key(await type("What is it", "Drill"), "Enter");
    expect(played).toContain(root.querySelector(".bl-main"));
    vi.restoreAllMocks();
    await run("belongings.lend.v1", { name: "Drill", to: "Ana", back: "2026-12-24" });
    await act(async () => { send("storage.changed", { appId: "dev.mini.belongings", workspace: "local:ws_1", key: "thing:x" }); }); await settle(80);
    const names = [...root.querySelectorAll<HTMLElement>("li[data-flip-key]")].map((e) => e.dataset.flipKey);
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
  });
  it("offers to try again when the list cannot be opened", async () => {
    await run("belongings.add.v1", { name: "Drill" });
    const real = shell.call;
    shell.call = () => Promise.reject(new Error("Mini was busy."));
    await mount();
    expect(text()).toContain("Your things could not be opened");
    expect(text()).toContain("Mini was busy.");
    shell.call = real;
    const lay = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    await press("Try again");
    // The button went with the message: the keyboard goes on in what came in its place.
    expect(document.activeElement === document.body ? "nothing" : document.activeElement?.closest("main")?.tagName).toBe("MAIN");
    lay.mockRestore();
    expect(text()).not.toContain("could not be opened");
    expect(text()).toContain("Drill");
  });
});

describe("a form that was open while something else changed the same thing", () => {
  it("sends only what the person changed in it", async () => {
    const { thing: { id } } = await run("belongings.add.v1", { name: "Drill", place: "Garage", bought: "2026-12-01", price: 80, warrantyMonths: 24, returnDays: 30 });
    await mount({ thing: id });
    await press("Edit");
    await type("Notes", "Bits are in the case");
    await run("belongings.update.v1", { id, place: "Attic", price: 75, warrantyMonths: 36, returnDays: 0 });
    await press("Save changes");
    expect(top()?.textContent ?? "").not.toContain("Edit thing");
    expect((await run<{ thing: object }>("belongings.get.v1", { id })).thing).toMatchObject({ notes: "Bits are in the case", place: "Attic", price: 75, warrantyMonths: 36, canReturn: false });
  });
  it("does not give a thing back to who had it before", async () => {
    const { thing: { id } } = await run("belongings.add.v1", { name: "Drill" });
    await run("belongings.lend.v1", { id, to: "Ana", since: "2026-12-01" });
    await mount({ thing: id });
    await press("More for Drill"); await press("Change the loan…");
    await type("Back by (optional)", "2026-12-30");
    await run("belongings.returned.v1", { id }); await run("belongings.lend.v1", { id, to: "Ben" });
    await press("Save changes");
    expect((await run<{ thing: { lent: object } }>("belongings.get.v1", { id })).thing.lent).toEqual({ to: "Ben", since: "2026-12-24" });
    expect(top()?.textContent).toContain("“Drill” was changed again since");
  });
  it("saves a thing whose price has more decimals than the currency of now", async () => {
    await run("belongings.currency.set.v1", { currency: "KWD" });
    const { thing: { id } } = await run("belongings.add.v1", { name: "Drill", price: 1.234 });
    await run("belongings.currency.set.v1", { currency: "EUR" });
    await mount({ thing: id });
    await press("Edit"); await type("Where it is kept", "Attic"); await press("Save changes");
    expect((await run<{ thing: object }>("belongings.get.v1", { id })).thing).toMatchObject({ place: "Attic", price: 1.234 });
  });
});
