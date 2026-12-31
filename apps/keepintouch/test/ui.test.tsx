// @vitest-environment happy-dom
// The real view over the real worker, on the test host: what a person sees and presses.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), view: { params: {} as Record<string, unknown> },
  sent: [] as unknown[], reply: { ok: true, status: "opened" } as unknown,
  settings: {} as Record<string, unknown>, cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve(), apps: [] as unknown,
  handled: {} as Record<string, (input: unknown) => unknown>, linkable: undefined as unknown, open: undefined as ((key: string) => void) | undefined,
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.keepintouch" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle },
    typed: () => ({ call }), call, shared: { linkable: (i: unknown) => { shell.linkable = i; }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
    handle: (name: string, fn: (input: unknown) => unknown) => { shell.handled[name] = fn; return () => { delete shell.handled[name]; }; },
    get settings() { return shell.settings; }, cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args),
    updateSettings: async (patch: object) => { shell.settings = { ...shell.settings, ...patch }; return shell.settings; },
    intents: { send: async (o: unknown) => { shell.sent.push(o); return shell.reply; } },
    request: async () => { if (shell.apps instanceof Error) throw shell.apps; return shell.apps; },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, plan: ReturnType<typeof fakeSchedule>, restore: () => void, root: HTMLElement, wide = false;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const send = (name: string, v: unknown) => { for (const fn of shell.listeners.get(name) ?? []) fn(v); };
const run = (action: string, input: unknown) => host.run<{ person: { id: string } }>(worker, action, input);
const nameOf = (e: Element) => { const c = e.cloneNode(true) as HTMLElement; for (const x of c.querySelectorAll("[aria-hidden]")) x.remove(); return e.getAttribute("aria-label") ?? c.textContent?.trim() ?? ""; };
const buttons = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")];
function button(name: string): HTMLElement {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).startsWith(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  return hit;
}
const has = (name: string) => buttons().some((b) => nameOf(b) === name);
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
async function type(label: string, value: string) {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label) || i.getAttribute("aria-label") === label);
  if (!el) throw new Error(`No field “${label}”`);
  await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  return el;
}
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const text = () => root.textContent ?? "";
const group = (title: string) => [...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent?.startsWith(title))?.textContent?.replaceAll(" ·, ", " · ") ?? "";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }

beforeEach(() => {
  plan = fakeSchedule();
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: plan.caps });
  shell.sent.length = 0; shell.reply = { ok: true, status: "opened" };
  shell.settings = {}; shell.apps = []; shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear(); shell.view.params = {};
  wide = false;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("860") && wide, addEventListener() {}, removeEventListener() {} }));
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

const add = async (name: string, x: Record<string, unknown> = {}) => (await run("keepintouch.person.add.v1", { name, ...x })).person.id;
const pick = async (label: string, value: string) => {
  const s = [...document.querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === label || [...x.labels].some((l) => l.textContent === label));
  if (!s) throw new Error(`No choice “${label}”`);
  await act(async () => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); });
};
const file = async (name: string, content: string | Uint8Array) => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("No file field");
  Object.defineProperty(input, "files", { configurable: true, value: [new File([content as BlobPart], name)] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(20);
};
const primary = async () => { await act(async () => { dialog()?.querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle(); };

describe("first run", () => {
  const NAMES = "Their names, one on each line";
  const box = () => root.querySelector<HTMLTextAreaElement>(".kt-names textarea");
  const said = async (name: string, when: string) => { const row = [...root.querySelectorAll(".kt-asks li")].find((li) => li.textContent?.startsWith(name)); await act(async () => { [...(row?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent === when)?.click(); }); };
  it("shows whose turn it is from names alone, and when each last talked", async () => {
    await mount(); await settle(20);
    expect(document.activeElement).toBe(box());
    await type(NAMES, "Maya\nTheo, every 2 weeks\nAda, friend");
    expect(text()).toContain("every 2 weeks"); expect(text()).toContain("every month · Friends");
    await said("Maya", "3 months ago"); await said("Theo", "A week ago"); await said("Ada", "A month ago");
    await press("Add 3 people");
    expect(group("Say hello")).toMatch(/Maya.*Ada/);
    expect(group("Say hello")).not.toContain("Theo");
    expect(text()).toContain("Added 3 people");
    await press("Undo");
    expect(box()?.value).toBe("");
  });
  it("has one rhythm for everyone, which can be another, and takes a name without a last talk", async () => {
    await mount();
    await type(NAMES, "Maya"); await pick("How often you want to talk", "week"); await press("Add Maya");
    expect((await host.run<{ person: { every: string; talks: unknown[] } }>(worker, "keepintouch.person.get.v1", { name: "Maya" })).person).toMatchObject({ every: "week", talks: [] });
    expect(box()).toBeNull();
  });
  it("is ready to type in when it is asked to start, and leaves a list with people as it is", async () => {
    shell.view.params = { startWith: "first" };
    await mount(); await settle(20);
    expect(document.activeElement).toBe(box());
    await add("Leena"); await act(async () => { render(null, root); }); await mount();
    await act(async () => { send("params", { startWith: "first" }); }); await settle(20);
    expect(box()).toBeNull(); expect(document.activeElement).toBe(document.body);
  });
  it("offers one thing to do, and adds someone with Enter", async () => {
    await mount();
    expect(root.querySelectorAll(".btn.primary")).toHaveLength(1);
    await press("Add person");
    await type("Birthday: day", "2"); await pick("Birthday: month", "1"); await type("Name", "Ravi Menon");
    await key(await type("Birthday: year, if you know it", "1987"), "Enter");
    expect(dialog()).toBeNull();
    expect(group("Coming up")).toContain("Ravi Menon's birthday");
    // A name in Arabic stays one piece, and "'s birthday" stands after it.
    expect([...document.querySelectorAll(".mini-lr-title bdi")].map((b) => b.textContent)).toContain("Ravi Menon");
    expect(group("Coming up")).toContain("Saturday, in 9 days · turns 40");
    expect(button("Ravi Menon's birthday, Saturday 2 Jan, turns 40")).toBeTruthy();
    expect(shell.setTitle).toHaveBeenLastCalledWith("Keep in touch", "1 coming up");
    await press("Undo");
    expect(text()).toContain("Who do you want to keep in touch with?");
  });
  it("keeps what was typed when something is wrong, and says it beside it", async () => {
    await mount();
    await press("Add person");
    await primary();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Give the person's name.");
    await type("Name", "Bo"); await type("Birthday: day", "29"); await pick("Birthday: month", "2");
    expect(dialog()?.textContent).toContain("In a year without a 29 February it shows on 28 February.");
    await type("Birthday: year, if you know it", "1987");
    await primary();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("There was no 29 February in 1987");
  });
  it("takes a circle of one's own, a rhythm and other dates", async () => {
    await mount();
    await press("Add person"); await type("Name", "Bo");
    await press("New group"); await type("Name of the new group", "Choir"); await press("Add group");
    expect(button("Choir").getAttribute("aria-pressed")).toBe("true");
    await pick("How often you want to talk", "month"); await type("Last talked (optional)", "2026-11-01");
    await press("More details"); await press("Add a date");
    await type("What the date is", "Exam"); await type("Exam: day", "5"); await pick("Exam: month", "1");
    await primary();
    expect(group("Say hello")).toContain("Last talked 7 weeks ago · every month");
    expect(group("Coming up")).toContain("Exam · Bo");
  });
});

describe("home", () => {
  beforeEach(async () => {
    await add("Leena", { every: "month", lastTalked: "2026-10-24", circles: ["Friends"], note: "Moving in March" });
    await add("Priya", { every: "week", lastTalked: "2026-12-10", circles: ["Work"], phone: "123" });
    await add("Hannah", { birthday: "12-25", circles: ["Family"], how: "My niece" });
  });

  it("notes a talk where it stands, once, keeps the keyboard there, and undoes it", async () => {
    await mount();
    expect(group("Say hello")).toMatch(/Leena.*Priya/);
    await press("Talked to Leena today");
    expect(nameOf(document.activeElement ?? root)).toBe("Talked to Leena, noted");
    expect(group("Say hello")).toContain("Leena");
    await press("Talked to Leena, noted");
    await press("Undo");
    expect(has("Talked to Leena today")).toBe(true);
    expect((await host.run<{ person: { talks: unknown[] } }>(worker, "keepintouch.person.get.v1", { name: "Leena" })).person.talks).toHaveLength(1);
  });
  it("says not now, and brings them back", async () => {
    await mount();
    await press("More for Leena"); await press("Not now, for a week");
    expect(group("Say hello")).not.toContain("Leena");
    expect(text()).toContain("Leena will show again on 31 Dec");
    await press("More for Leena"); await press("Show under Say hello again");
    expect(group("Say hello")).toContain("Leena");
  });
  it("filters by circle, and finds by name or by a word in a note", async () => {
    for (let i = 0; i < 6; i++) await add(`Someone ${i}`);
    await mount();
    await press("Family");
    expect(group("Family")).toContain("Hannah");
    expect(group("Say hello")).toBe("");
    await press("Family");
    await type("Search people and notes", "march"); await settle(250);
    expect(group("Found")).toContain("“Moving in March”");
    expect(group("Coming up")).toBe("");
    await type("Search people and notes", "zzz"); await settle(250);
    expect(text()).toContain("Nobody fits “zzz”");
    // With a group chosen it says where it looked.
    await press("Family");
    expect(text()).toContain("Nobody in Family fits “zzz”");
    await press("Show everyone");
    expect(group("Everyone")).toContain("Someone 5");
  });
  it("adds the name that was looked for and not found", async () => {
    for (let i = 0; i < 6; i++) await add(`Someone ${i}`);
    await mount();
    await type("Search people and notes", "Bob"); await settle(250);
    await press("Add “Bob”");
    expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("Bob");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => nameOf(b) === "Add person")?.click(); }); await settle();
    expect(group("Everyone")).toContain("Bob");
  });
  it("asks for a birthday on the page of someone without one, with the keyboard on the day", async () => {
    await add("Bob");
    await mount();
    await press("Bob");
    await press("Add a birthday");
    await settle(50);
    expect([[...document.querySelectorAll('[role="dialog"]')].some((d) => d.textContent?.includes("Edit person")), document.activeElement?.getAttribute("aria-label")]).toEqual([true, "Birthday: day"]);
    await type("Birthday: day", "12"); await pick("Birthday: month", "5");
    await press("Save changes");
    expect(text()).toContain("12 May");
    expect(has("Add a birthday")).toBe(false);
  });
  it("asks on their page how often to talk to someone who has no answer yet, and then brings them up", async () => {
    await run("keepintouch.person.add.v1", { name: "Bob", lastTalked: "2026-12-05" });
    await mount();
    expect(group("Say hello")).not.toContain("Bob");
    await press("Bob");
    await press("Set how often to talk");
    await press("Every 2 weeks");
    expect(has("Set how often to talk")).toBe(false);
    expect(group("Say hello")).toContain("Bob");
    expect(text()).toContain("every 2 weeks");
    await press("Undo");
    expect(group("Say hello")).not.toContain("Bob");
    expect(has("Set how often to talk")).toBe(true);
  });
  it("deletes with a way back, and never loses the keyboard", async () => {
    await mount();
    await press("More for Hannah"); await press("Delete");
    expect(group("Everyone")).not.toContain("Hannah");
    expect(document.activeElement).not.toBe(document.body);
    await press("Undo");
    expect(group("Everyone")).toContain("Hannah");
    await press("More for Hannah"); await press("Delete");
    await press("More"); await press("Deleted people"); await press("Bring back Hannah");
    expect(group("Everyone")).toContain("Hannah");
  });
  it("moves between rows with the arrow keys, on the same control", async () => {
    await mount();
    for (const li of root.querySelectorAll("li")) li.getClientRects = () => [{}] as unknown as DOMRectList;
    const from = button("Talked to Leena today"); from.focus();
    await key(from, "ArrowDown");
    expect(nameOf(document.activeElement ?? root)).toBe("Talked to Priya today");
    await key(document.activeElement ?? root, "ArrowUp");
    expect(document.activeElement).toBe(from);
  });
  it("follows a change made elsewhere, a person asked for, and the turn of the day", async () => {
    await mount();
    const { person } = await run("keepintouch.talked.v1", { name: "Leena" });
    send("storage.changed", { appId: "dev.mini.keepintouch", workspace: "local:ws_1", key: "cards:0" }); await settle(80);
    expect(group("Say hello")).not.toContain("Leena");
    await act(async () => send("params", { person: person.id })); await settle();
    expect(dialog()?.getAttribute("aria-label")).toBe("Leena");
    host.clock.set(new Date(2026, 11, 25, 0, 0, 5));
    await act(async () => { for (const tick of shell.ticks) tick(); }); await settle();
    expect(text()).toContain("Hannah's birthday is today");
    expect(shell.setTitle).toHaveBeenLastCalledWith("Keep in touch", "Birthday today");
  });
  it("shows a birthday that just passed until there is a talk, and takes what was said from the message", async () => {
    const id = await add("Ines", { birthday: "1990-12-22" });
    await mount();
    expect(group("Just passed")).toContain("Ines's birthday");
    expect(group("Just passed")).toContain("2 days ago · turned 36");
    await press("Talked to Ines today");
    expect(group("Just passed")).toBe("");
    await press("Add what was said");
    await key(await type("What was said", "Loved the card"), "Enter");
    expect(dialog()).toBeNull();
    const talks = async () => (await host.run<{ person: { talks: { date: string; note?: string }[] } }>(worker, "keepintouch.person.get.v1", { id })).person.talks.map((t) => [t.date, t.note]);
    expect(await talks()).toEqual([["2026-12-24", "Loved the card"]]);
    await press("Undo");
    expect(await talks()).toEqual([["2026-12-24", undefined]]);
  });
  it("shows someone who was just added, whatever circle was looked at", async () => {
    await add("Omar", { circles: ["Family"] }); await add("Lina", { circles: ["Work"] });
    await mount();
    await press("Family");
    expect(group("Family")).not.toContain("Lina");
    await press("Add person");
    await act(async () => { [...(dialog()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent === "Family")?.click(); });
    await key(await type("Name", "Noor"), "Enter");
    expect(group("Everyone")).toContain("Noor");
  });
  it("shows the host's words when the list cannot be read, and when a change fails", async () => {
    const real = shell.call;
    shell.call = () => Promise.reject(new Error("Keep in touch has not been allowed to use storage.kv."));
    await mount();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("has not been allowed");
    shell.call = (a, i) => (a === "keepintouch.talked.v1" ? Promise.reject(new Error("Try again in a moment.")) : real(a, i));
    send("visibility", true); await settle(80);
    await press("Talked to Leena today");
    expect(text()).toContain("Try again in a moment.");
    expect(has("Talked to Leena today")).toBe(true);
    // The end of a long one says what to do, so it stands on lines of its own, where nothing is cut.
    shell.call = (a, i) => (a === "keepintouch.talked.v1" ? Promise.reject(new Error("What you wrote about Dr. Leena could not be read. Nothing was changed. A backup may bring it back.")) : real(a, i));
    await press("Talked to Leena today");
    const last = document.querySelector(".mini-toast");
    expect(last?.querySelector(".tt")?.textContent).toBe("What you wrote about Dr. Leena could not be read.");
    expect(last?.querySelector(".td")?.textContent).toBe("Nothing was changed. A backup may bring it back.");
  });
  it("offers Talked today once for each person", async () => {
    await mount();
    const offered = [...root.querySelectorAll("button")].map(nameOf).filter((n) => n.startsWith("Talked to "));
    expect(offered).toEqual(["Talked to Leena today", "Talked to Priya today", "Talked to Hannah today"]);
  });
  it("reads a person's page again when the first try failed", async () => {
    const real = shell.call;
    shell.call = (a, i) => (a === "keepintouch.person.get.v1" ? Promise.reject(new Error("Mini was busy.")) : real(a, i));
    wide = true;
    await mount();
    await press("Leena");
    expect(text()).toContain("The rest about Leena could not be read");
    expect(text()).toContain("Mini was busy.");
    shell.call = real;
    await press("Try again");
    expect(text()).not.toContain("could not be read");
    expect(text()).toContain("Worth remembering");
  });
});

describe("one person", () => {
  beforeEach(async () => {
    await add("Ravi", { every: "month", lastTalked: "2026-11-17", birthday: "02-29", phone: "+91 1", email: "r@example.org", how: "Climbing" });
    wide = true;
    await mount(); await press("Ravi");
  });
  const side = () => root.querySelector("aside")?.textContent ?? "";

  it("keeps notes, one after the other, and changes them", async () => {
    expect(side()).toContain("In a year without a 29 February it shows on 28 February.");
    const field = await type("Something worth remembering", "Peanuts");
    await key(field, "Enter");
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("");
    await key(await type("Something worth remembering", "Maps"), "Enter");
    expect(side()).toMatch(/Peanuts.*Maps/);
    await press("Change: Peanuts"); await type("Worth remembering", "No peanuts"); await press("Save changes");
    expect(side()).toMatch(/No peanuts.*Maps/);
    await press("Change: Maps"); await press("Remove");
    expect(side()).not.toContain("Maps");
    await act(async () => { [...document.querySelectorAll<HTMLElement>(".mini-toast")].find((t) => t.textContent?.includes("Note removed"))?.querySelector<HTMLElement>("button")?.click(); }); await settle();
    expect(side()).toMatch(/No peanuts.*Maps/);
  });
  it("adds a line once however often Enter is pressed, and keeps what is written while it is saved", async () => {
    const call = shell.call, waiting: (() => void)[] = [];
    shell.call = async (action, input) => { if (action === "keepintouch.note.add.v1") await new Promise<void>((go) => { waiting.push(go); }); return call(action, input); };
    const field = await type("Something worth remembering", "Peanuts");
    await key(field, "Enter"); await key(field, "Enter");
    expect(field.value).toBe("");
    await type("Something worth remembering", "Maps");
    while (waiting.length) { waiting.shift()?.(); await settle(); }
    expect(field.value).toBe("Maps");
    expect(side().match(/Peanuts/g)).toHaveLength(1);
    shell.call = async (action, input) => { if (action === "keepintouch.note.add.v1") throw new Error("This device is full."); return call(action, input); };
    await key(field, "Enter");
    expect([field.value, side().includes("This device is full.")]).toEqual(["Maps", true]);
  });
  it("leaves a form open that was opened while a line was being saved", async () => {
    const call = shell.call, waiting: (() => void)[] = [];
    shell.call = async (action, input) => { if (action === "keepintouch.note.add.v1") await new Promise<void>((go) => { waiting.push(go); }); return call(action, input); };
    await key(await type("Something worth remembering", "Peanuts"), "Enter");
    await press("More for Ravi"); await press("Edit…"); await type("How you know them", "From school");
    waiting[0]?.(); await settle();
    expect(side()).toContain("Peanuts");
    expect(dialog()?.textContent).toContain("Edit person");
  });
  it("saves only what was changed in a form, not what changed elsewhere while it was open", async () => {
    const [person] = ((await run("keepintouch.people.search.v1", { query: "Ravi" })) as unknown as { people: { id: string }[] }).people, id = person?.id;
    await press("More for Ravi"); await press("Edit…");
    await run("keepintouch.person.update.v1", { id, phone: "+91 22", every: "week", circles: ["Work"] });
    await type("How you know them", "From school"); await press("Save changes");
    expect(await run("keepintouch.person.get.v1", { id, contact: true })).toMatchObject({ person: { how: "From school", every: "week", circles: ["Work"], contact: { phone: "+91 22" } } });
    await run("keepintouch.gift.add.v1", { id, idea: "Headlamp" }); await run("keepintouch.promise.add.v1", { id, text: "Lend the tent" });
    await act(async () => { send("storage.changed", { appId: "dev.mini.keepintouch", workspace: "local:ws_1" }); }); await settle(80);
    const { person: now } = (await run("keepintouch.person.get.v1", { id })) as unknown as { person: { gifts: { id: string }[]; promises: { id: string }[] } };
    await press("Change: Headlamp");
    await run("keepintouch.gift.update.v1", { id, gift: now.gifts[0]?.id, given: "2026-12-20" });
    await type("Gift idea", "Red headlamp"); await press("Save changes");
    await press("Change: Lend the tent");
    await run("keepintouch.promise.update.v1", { id, promise: now.promises[0]?.id, by: "2027-01-05" });
    await type("What you promised", "Lend the big tent"); await press("Save changes");
    expect(await run("keepintouch.person.get.v1", { id })).toMatchObject({ person: { gifts: [{ idea: "Red headlamp", given: "2026-12-20" }], promises: [{ text: "Lend the big tent", by: "2027-01-05" }] } });
  });
  it("keeps gift ideas until they are given", async () => {
    await press("Add a gift idea");
    await key(await type("A gift idea", "Headlamp"), "Enter");
    await press("Headlamp, given today");
    expect(side()).toContain("Given 24 December 2026");
    await press("Change: Headlamp"); await type("Given on (optional)", ""); await press("Save changes");
    expect(has("Headlamp, given today")).toBe(true);
  });
  it("keeps a promise until it is done", async () => {
    await press("Add a promise");
    await type("What you promised", "Lend the tent"); await key(await type("For which day (optional)", "2026-12-26"), "Enter");
    expect(side()).toMatch(/You promised.*Lend the tentFor Saturday 26 Dec/);
    expect(group("You promised")).toContain("Lend the tent");
    await press("Lend the tent, done");
    expect(side()).toContain("Done 24 December 2026");
    expect(group("You promised")).toBe("");
    await press("Undo");
    expect(group("You promised")).toContain("Lend the tent");
    await press("Change: Lend the tent"); await press("Remove");
    expect(side()).not.toContain("Lend the tent");
    expect(has("Add a promise")).toBe(true);
  });
  it("notes a talk of another day with what was said, and shows it", async () => {
    await press("Another day");
    await type("Day you talked", "2026-12-20");
    await key(await type("What was said (optional)", "New job"), "Enter");
    expect(side()).toContain("Last talked 4 days ago");
    expect(side()).toMatch(/20 December 2026New job.*17 November 2026/);
    await press("Change 20 December 2026"); await press("Remove");
    expect(side()).not.toContain("New job");
  });
  it("copies what helps to reach them", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as unknown as Clipboard);
    await press("Copy phone");
    expect(writeText).toHaveBeenCalledWith("+91 1");
    expect(text()).toContain("Phone copied");
  });
  it("edits with everything in sight, and closes with Escape", async () => {
    await press("More for Ravi"); await press("Edit…");
    expect(button("More details").getAttribute("aria-expanded")).toBe("true");
    await type("Name", "Ravi Menon"); await type("Phone", ""); await press("Save changes");
    expect(side()).toContain("Ravi Menon");
    expect(has("Copy phone")).toBe(false);
    await key(button("Close"), "Escape");
    expect(root.querySelector("aside")).toBeNull();
  });
});

describe("files", () => {
  const vcf = (...people: [string, string?][]) => people.map(([n, b]) => `BEGIN:VCARD\nVERSION:3.0\nFN:${n}\n${b ? `BDAY:${b}\n` : ""}END:VCARD`).join("\n");
  const ticks = () => [...document.querySelectorAll<HTMLInputElement>(".kt-ticks label.mini-check input")].map((i) => [i.closest("label")?.textContent?.replace(" · , ", " · "), i.checked]);

  it("ticks those with a birthday who are not here yet, and adds only who is ticked", async () => {
    await add("Ann"); await mount();
    await press("More"); await press("Import contacts…");
    await file("c.vcf", vcf(["Zoë", "1990-01-02"], ["ann", "1980-05-05"], ["Bo"]));
    expect(ticks()).toEqual([["annAlready here · 5 May 1980", false], ["Bo", false], ["Zoë2 January 1990", true]]);
    await pick("Put them in a group", "Friends");
    await press("Add 1 person");
    expect(group("Everyone")).toMatch(/Ann.*Zoë/);
    expect(group("Everyone")).not.toContain("Bo");
    await press("Undo");
    expect(group("Everyone")).not.toContain("Zoë");
  });
  it("fills in what is missing for people who are here already, changes nothing they have, and takes all of it back", async () => {
    const ann = await add("Ann", { phone: "0171 2345678", birthday: "05-05" }), bo = await add("Bo"), cy = await add("Cy", { birthday: "1990-01-01" });
    const about = async (id: string) => { const { person: p } = await run("keepintouch.person.get.v1", { id, contact: true }) as unknown as { person: { birthday?: string; contact: { phone?: string; phones?: unknown; email?: string } } }; return { birthday: p.birthday, ...p.contact }; };
    const was = [await about(ann), await about(bo), await about(cy)];
    await mount(); await press("More"); await press("Import contacts…");
    const card = (n: string, ...l: string[]) => ["BEGIN:VCARD", "VERSION:3.0", `FN:${n}`, ...l, "END:VCARD"].join("\n");
    await file("c.vcf", [card("ann", "BDAY:1980-05-05", "TEL:+49 171 2345678", "EMAIL:ann@example.org"), card("Bo", "BDAY:--02-29", "TEL;TYPE=WORK:1", "TEL:2"), card("Cy", "BDAY:1970-03-03", "TEL:3"), card("Zoë", "BDAY:1990-01-02")].join("\n"));
    const box = [...document.querySelectorAll<HTMLInputElement>("label.mini-check input")].find((i) => i.closest("label")?.textContent?.startsWith("Fill in what is missing for 3 people already here"));
    expect(box?.checked).toBe(false);
    await act(async () => { box?.click(); }); await settle();
    await press("Add 1 person");
    expect(text()).toContain("Added 1 person. Filled in 2 people");
    expect(await about(ann)).toEqual({ birthday: "1980-05-05", phone: "0171 2345678", email: "ann@example.org" });
    expect(await about(bo)).toEqual({ birthday: "02-29", phone: "1", phones: [{ value: "1", label: "work" }, { value: "2" }] });
    expect(await about(cy)).toEqual(was[2]);
    await press("Undo");
    expect([await about(ann), await about(bo), await about(cy)]).toEqual(was);
    expect(group("Everyone")).not.toContain("Zoë");
  });
  it("shows contacts brought in from Mini in the same window, and turns them away while a person is being written", async () => {
    await mount();
    const bring = async (id: string) => { let said: unknown; await act(async () => { said = shell.handled["file.bring"]?.({ id, file: new File([vcf(["Zoë", "1990-01-02"])], "c.vcf") }); }); await settle(20); return said; };
    expect(await bring("1")).toEqual({ taken: true });
    expect(ticks()).toEqual([["Zoë2 January 1990", true]]);
    expect(group("Everyone")).toBe("");
    await press("Cancel");
    await press("Add person");
    expect(await bring("2")).toEqual({ taken: false, why: "Finish or close what is open in Keep in touch first." });
  });
  it("adds 2,000 and takes them back", async () => {
    await mount();
    await press("Import contacts");
    await file("c.vcf", vcf(...Array.from({ length: 2000 }, (_, i) => [`Person ${i}`, "1990-07-07"] as [string, string])));
    expect(dialog()?.textContent).toContain("2000 of 2000 ticked");
    expect(ticks().length).toBeLessThan(200);
    await type("Search this file", "person 1999");
    await press("Untick all");
    await press("Add 1999 people"); await settle(100);
    expect(text()).toContain("Everyone, 1999 people");
    expect(root.querySelectorAll(".kt-card > li").length).toBeLessThan(200);
    await press("Undo"); await settle(100);
    expect(text()).toContain("Who do you want to keep in touch with?");
  });
  it("asks about dates that can be read in two ways, and says what is wrong with a file", async () => {
    await mount();
    await press("Import contacts");
    await file("notes.txt", "hello");
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("no column of names");
    await file("empty.vcf", "BEGIN:VCARD\nTEL:1\nEND:VCARD");
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("There is nobody in this file with a name.");
    await file("b.csv", new Uint8Array([...new TextEncoder().encode("Name,Birthday\nZo"), 0xeb, ...new TextEncoder().encode(",03/04/1980\n")]));
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === "Day first")?.click(); }); await settle();
    expect(dialog()?.textContent).toContain("03/04/1980 is read as 3 April 1980.");
    await press("Add 1 person");
    expect(group("Everyone")).toContain("Birthday 3 April 1980");
  });
  it("saves everyone as contacts and as a table, which come back whole", async () => {
    await add("Ravi", { birthday: "01-02", phone: "+91 1", note: "Peanuts", every: "week", lastTalked: "yesterday" });
    const saved: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => { saved.push(b); return "blob:x"; }, revokeObjectURL: () => {} }));
    await mount();
    await press("More"); await press("Export as contacts (.vcf)");
    expect(text()).toContain("keep-in-touch-2026-12-24.vcf");
    await press("More"); await press("Export as a table (.csv)");
    expect(await saved[1]?.text()).toContain("Ravi,2 January,,,every week,2026-12-23,+91 1,,,Peanuts");
    await press("More for Ravi"); await press("Delete");
    await press("Import contacts"); await file("x.vcf", await saved[0]?.text() ?? ""); await press("Add 1 person");
    expect(await host.run(worker, "keepintouch.person.get.v1", { name: "Ravi", contact: true })).toMatchObject({ person: { birthday: "01-02", every: "week", last: "2026-12-23", notes: [{ text: "Peanuts" }], contact: { phone: "+91 1" } } });
  });
});

describe("the morning reminder", () => {
  it("is turned on with a time, and Mondays apart", async () => {
    await add("Ravi");
    await mount();
    await press("More"); await press("Remind me in the morning");
    // On already, as asked for; turned off, it has no time and no Mondays.
    await press("Morning reminder"); expect(has("Also tell me on Mondays")).toBe(false);
    await press("Morning reminder"); await type("Time", ""); await press("Save");
    const time = document.querySelector('[role="dialog"] input[type="time"]');
    expect([time?.getAttribute("aria-invalid"), document.getElementById(time?.getAttribute("aria-describedby") ?? "")?.textContent]).toEqual(["true", "Give a time, like 09:00."]);
    await type("Time", "07:30"); await press("Also tell me on Mondays"); await press("Save");
    expect(dialog()).toBeNull();
    expect(plan.entries.get("morning")?.spec.at).toBe("07:30");
    expect(shell.settings).toEqual({ remind: true, remindAt: "07:30", remindHello: true });
    await press("More");
    expect(button("Remind me in the morning").getAttribute("aria-current")).toBe("true");
  });
});

describe("a time to talk, in Schedule", () => {
  const schedule = [{ id: "dev.mini.schedule", enabled: true }];
  const asked: { action: string; input: unknown }[] = [];
  const answer = (output: unknown) => { const own = shell.call; asked.length = 0; shell.call = async (action, input) => { if (!action.startsWith("schedule.")) return own(action, input); asked.push({ action, input }); return output; }; };
  beforeEach(async () => { await add("Ravi"); });
  it("is offered only when Schedule is here and on", async () => {
    for (const apps of [[], [{ id: "dev.mini.schedule", enabled: false }], new Error("no"), "junk"]) {
      shell.apps = apps;
      await mount(); await press("More for Ravi");
      expect(has("Plan a time to talk")).toBe(false);
      await act(async () => { render(null, root); });
    }
  });
  it("adds half an hour called after the person", async () => {
    shell.apps = schedule; answer({ created: true });
    await mount(); await press("More for Ravi"); await press("Plan a time to talk");
    await type("Day", "2026-12-28"); await type("Time", "19:15"); await press("Add to Schedule");
    expect(asked).toEqual([{ action: "schedule.event.create.v1", input: { title: "Talk to Ravi", date: "2026-12-28", time: "19:15", minutes: 30 } }]);
    expect(dialog()).toBeNull();
    expect(text()).toMatch(/Added to Schedule: 28 Dec, /);
  });
  it("keeps what was picked and says why when Schedule does not add it", async () => {
    shell.apps = schedule; answer({ created: false, message: "That time has already passed." });
    await mount(); await press("More for Ravi"); await press("Plan a time to talk"); await press("Add to Schedule");
    expect(dialog()?.textContent).toContain("That time has already passed.");
  });
});

describe("what moves", () => {
  it("names a person apart in each list they stand in", async () => {
    await add("Leena", { every: "week", lastTalked: "2026-11-01", birthday: "12-30", dates: [{ title: "Anniversary", date: "12-30", yearly: true }] });
    await mount();
    const names = [...root.querySelectorAll<HTMLElement>("li[data-flip-key]")].map((e) => e.dataset.flipKey);
    expect(names).toHaveLength(4);
    expect(new Set(names).size).toBe(4);
  });
  it("fades in what is read about a person, under what was known", async () => {
    await add("Leena");
    await mount();
    const played: Element[] = [];
    vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(function (this: HTMLElement) { played.push(this); return { cancel() {} } as unknown as Animation; });
    await act(async () => { root.querySelector<HTMLElement>("li button")?.click(); }); await settle();
    const page = document.querySelector(".kt-page");
    expect(played).toContain([...page?.children ?? []].find((e) => e.textContent?.includes("Worth remembering")));
    expect(played).not.toContain(page?.querySelector(":scope > .kt-acts"));
    vi.restoreAllMocks();
  });
});

describe("linked to something in another app", () => {
  it("opens a person by their key, tells Mini that they can be linked, and says so when they are gone", async () => {
    const { person: { id } } = await run("keepintouch.person.add.v1", { name: "Priya Raman" });
    wide = true;
    await mount(); expect(shell.linkable).toBeNull();
    await act(async () => { shell.open?.(`mine:${id}`); }); await settle();
    expect(document.querySelector("aside h2")?.textContent).toBe("Priya Raman");
    expect(shell.linkable).toEqual({ key: `mine:${id}`, title: "Priya Raman" });
    await press("Close"); expect(shell.linkable).toBeNull();
    // A key without `mine:` is a team's, and is never looked up among the person's own.
    for (const key of ["mine:nope", id]) { await act(async () => { shell.open?.(key); }); await settle(); expect(document.querySelector("aside")).toBeNull(); }
    expect(document.body.textContent).toContain("That person is not there any more.");
  });
  it("takes nothing half written away: a line on a person's page, or an open form", async () => {
    const { person: { id } } = await run("keepintouch.person.add.v1", { name: "Priya Raman" }), { person: { id: tomas } } = await run("keepintouch.person.add.v1", { name: "Tomas" });
    const go = async (to: string) => { await act(async () => { shell.open?.(`mine:${to}`); }); await settle(); }, shown = () => document.querySelector("aside h2")?.textContent, BUSY = "Finish or close what is open in Keep in touch first.";
    wide = true;
    await mount(); await go(id);
    const line = await type("Something worth remembering", "Got the flat");
    await go(id); expect(document.body.textContent).not.toContain(BUSY);
    await go(tomas); expect(document.body.textContent).toContain(BUSY);
    expect([shown(), line.isConnected, line.value]).toEqual(["Priya Raman", true, "Got the flat"]);
    await press("Add this note"); await go(tomas); expect(shown()).toBe("Tomas");
    await press("Add person"); await type("Name", "Ada"); await go(id);
    expect([shown(), dialog()?.querySelector("input")?.value]).toEqual(["Tomas", "Ada"]);
  });
});

describe("one step instead of three", () => {
  const group9 = async () => { for (const n of ["Ada", "Ben", "Cleo", "Dev", "Eli", "Finn", "Gus", "Hana", "Ines"]) await add(n, n === "Ines" ? { circles: ["Family"] } : n === "Ben" ? { circles: ["Friends"] } : {}); };
  const search = () => root.querySelector<HTMLInputElement>('input[type="search"]') as HTMLInputElement;
  it("keeps the name of a new group that was typed and not added yet", async () => {
    await add("Ada"); await mount();
    await press("Add person"); await type("Name", "Theo"); await press("New group"); await type("Name of the new group", "Choir");
    await primary();
    expect((await host.run<{ person: { circles: string[] } }>(worker, "keepintouch.person.get.v1", { name: "Theo" })).person.circles).toEqual(["Choir"]);
  });
  it("starts somebody new in the group the list is showing", async () => {
    await group9(); await mount();
    await press("Family"); await press("Add person"); await type("Name", "Uma"); await primary();
    expect((await host.run<{ person: { circles: string[] } }>(worker, "keepintouch.person.get.v1", { name: "Uma" })).person.circles).toEqual(["Family"]);
    expect(button("Family").getAttribute("aria-pressed")).toBe("true");
  });
  it("calls, texts and writes from the page, and never to what is not a number", async () => {
    const id = await add("Ravi", { phone: "+44 (0)20 7946 0958 ext 12", email: "ravi@example.com", address: "12 MG Road" }), odd = await add("Ina", { phone: "ask Mum", email: "none" });
    shell.view.params = { person: id }; await mount(); await settle(20);
    const links = () => [...document.querySelectorAll(".kt-copy a")].map((a) => [a.getAttribute("aria-label"), a.getAttribute("href")]);
    expect(links()).toEqual([["Text Ravi", "sms:+442079460958"], ["Call Ravi", "tel:+442079460958"], ["Write to Ravi", "mailto:ravi@example.com"]]);
    await act(async () => { send("params", { person: odd }); }); await settle(20);
    expect(has("Copy phone")).toBe(true); expect(links()).toEqual([]);
  });
  it("notes a talk on the birthday itself and just after it, from the row, and takes it back", async () => {
    await add("Maya", { birthday: "1990-12-24" }); await add("Ravi", { birthday: "1990-12-22" }); await add("Zoe", { birthday: "1990-12-30" });
    await mount();
    const act1 = (title: string) => [...root.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent?.startsWith(title))?.querySelectorAll<HTMLElement>('[data-col="act"] button') ?? [];
    expect([...act1("Coming up")].map(nameOf)).toEqual(["Talked to Maya today"]);
    await act(async () => { act1("Just passed")[0]?.click(); }); await settle();
    expect(group("Just passed")).toBe("");
    expect(text()).toContain("Talked to Ravi today");
    await press("Undo");
    expect(group("Just passed")).toContain("Ravi");
    await act(async () => { act1("Coming up")[0]?.click(); }); await settle();
    expect(group("Coming up")).toContain("Talked");
    expect(act1("Coming up")).toHaveLength(0);
  });
  it("changes how often to talk from the menu, and says it", async () => {
    await add("Maya", { every: "month" }); await mount();
    await press("More for Maya"); await press("How often to talk…");
    const now = document.querySelector('[role="menuitem"][aria-current="true"]');
    expect(now?.textContent).toContain("Every month"); expect(document.activeElement).toBe(now);
    await press("Every week");
    expect(text()).toContain("Talk to Maya every week");
    await press("Undo");
    await press("More for Maya"); await press("How often to talk…"); await press("No set time");
    expect((await host.run<{ person: { every?: string } }>(worker, "keepintouch.person.get.v1", { name: "Maya" })).person.every).toBeUndefined();
  });
  it("goes from the search into the list, back up, and opens the first with Enter", async () => {
    wide = true; await group9(); await mount();
    search().focus(); await key(search(), "ArrowDown");
    expect(document.activeElement?.closest("li")).toBe(root.querySelector(".kt-groups li"));
    await key(document.activeElement as Element, "ArrowUp");
    expect(document.activeElement).toBe(search());
    await type("Search people and notes", "ha"); await key(search(), "Enter"); await settle(20);
    expect(root.querySelector(".kt-beside h2")?.textContent).toBe("Hana");
    expect(document.activeElement?.closest(".kt-beside")).toBeTruthy();
  });
});

describe("several numbers", () => {
  it("are one box until there is a second, are changed with their labels, and each can be called and copied", async () => {
    const id = await add("Ravi", { phone: "+91 1" }); await mount(); await press("Ravi");
    expect(has("Copy phone")).toBe(true);
    await press("More for Ravi"); await press("Edit…");
    expect(document.querySelector('[aria-label="What Phone is for"]')).toBeNull();
    await press("Add a phone number"); await type("Phone 2", "+91 2");
    await pick("What Phone 2 is for", "work"); await pick("What Phone is for", "own"); await type("Own words for Phone", "Boat");
    await press("Save changes");
    expect((await run("keepintouch.person.get.v1", { id, contact: true }) as unknown as { person: { contact: unknown } }).person.contact).toEqual({ phone: "+91 1", phones: [{ value: "+91 1", label: "Boat" }, { value: "+91 2", label: "work" }] });
    expect(has("Copy phone, Boat")).toBe(true); expect(document.body.textContent).toContain("Phone, work");
    expect([...document.querySelectorAll("a")].map((a) => a.getAttribute("aria-label"))).toContain("Call Ravi, work");
    await press("Undo"); expect((await run("keepintouch.person.get.v1", { id, contact: true }) as unknown as { person: { contact: unknown } }).person.contact).toEqual({ phone: "+91 1" });
  });
});

describe("counting down to a birthday", () => {
  const ROW = "Count down to the birthday";
  it("hands whose it is and the day to Countdowns, every year, and only for someone with a birthday", async () => {
    await add("Ravi", { birthday: "1986-03-14", note: "Moving in March" }); await add("Hannah", { birthday: "12-25" }); await add("Leap", { birthday: "02-29" }); await add("Theo"); await mount();
    for (const name of ["Ravi", "Hannah", "Leap"]) { await press(`More for ${name}`); await press(ROW); }
    const sent = (title: string, date: string) => ({ intent: "create.countdown", data: { title, date, yearly: true } });
    expect(shell.sent).toEqual([sent("Ravi's birthday", "1986-03-14"), sent("Hannah's birthday", "2026-12-25"), sent("Leap's birthday", "2024-02-29")]);
    expect(document.body.textContent).not.toContain("Countdowns");
    await press("More for Theo"); expect(has(ROW)).toBe(false);
  });
  it("says when Countdowns is not here, and nothing when it is closed without a choice", async () => {
    await add("Ravi", { birthday: "03-14" }); await mount();
    shell.reply = { ok: false, status: "cancelled" }; await press("More for Ravi"); await press(ROW); expect(document.body.textContent).not.toContain("Countdowns");
    shell.reply = { ok: false, status: "none" }; await press("More for Ravi"); await press(ROW);
    expect(document.body.textContent).toContain("Countdowns is not here. Add it from the Library, then try again.");
  });
});
