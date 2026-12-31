// @vitest-environment happy-dom
// The real view over the real worker, on the test host: what a person sees and presses.
import { createTestHost } from "@mini/sdk/testing";
import { applyMotion, clearGhosts } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), view: { params: {} as Record<string, unknown> },
  linkable: [] as unknown[], sent: [] as unknown[], reply: { ok: true, status: "opened" } as unknown, open: undefined as ((key: string) => void) | undefined,
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.countdowns" }, context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle }, typed: () => ({ call }), call,
    shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
    intents: { send: async (o: unknown) => { shell.sent.push(o); return shell.reply; } },
    onViewParams: (fn: Listener) => { fn(shell.view.params); const set = shell.listeners.get("params") ?? new Set(); shell.listeners.set("params", set.add(fn)); return () => set.delete(fn); },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? e.textContent?.trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button")];
function button(name: string): HTMLElement {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).includes(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
async function type(label: string, value: string) {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label));
  if (!el) throw new Error(`No field “${label}”`);
  await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  return el;
}
const enter = async (el: Element) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle(); };
const focused = () => nameOf(document.activeElement ?? root), text = () => root.textContent ?? "", dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
/** From the list, through its page, into the form. */
const edit = async (name: string) => { await press(name); await press("Edit"); };
const primary = async () => { await act(async () => { dialog()?.querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle(); };
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }
const add = (line: string, x: object = {}) => host.run<{ countdown: { id: string } }>(worker, "countdowns.add.v1", { text: line, ...x });
const LINE = "What, and which day";

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear(); shell.view.params = {}; shell.linkable.length = 0; shell.sent.length = 0; shell.reply = { ok: true, status: "opened" };
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); });

it("starts empty, reads a line before saving it, adds it with Enter and takes it back", async () => {
  await mount();
  expect(text()).toContain("What are you counting to?");
  await press("Add countdown");
  const line = await type(LINE, "Exam 14 March");
  expect(dialog()?.textContent).toContain("80 days · Sunday 14 March 2027");
  await enter(line);
  expect(dialog()).toBeNull();
  expect(text()).toContain("1 coming up");
  expect(nameOf(button("Exam"))).toContain("80 days");
  await press("Undo");
  expect(text()).toContain("What are you counting to?");
});
it("offers the other year when the line did not say it", async () => {
  await mount(); await press("Stopped smoking");
  expect(dialog()?.textContent).toContain("since Thursday 1 January");
  await press("Use 1 January 2027 instead");
  expect(dialog()?.textContent).toContain("8 days · Friday 1 January 2027");
  await primary();
  expect(text()).toContain("1 coming up");
});
it("asks for the day when the line has none, and says so when it is missing", async () => {
  await mount(); await press("Add countdown");
  await enter(await type(LINE, "Exam"));
  expect(dialog()?.textContent).toContain("Say the day too");
  await type("Day", "2027-01-05"); await primary();
  expect(text()).toContain("12 days");
});
it("changes one in its own fields, and undoes that", async () => {
  await add("Exam 14 March"); await mount(); await edit("Exam");
  await type("Name", "Final exam"); await type("Day", "2027-03-15"); await press("Violet"); await primary();
  expect(text()).toContain("Final exam"); expect(text()).toContain("81 days"); await press("All countdowns");
  expect(root.querySelector(".cd-num")?.getAttribute("data-peer-hue")).toBe("6");
  await press("Undo");
  expect(text()).not.toContain("Final exam"); expect(text()).toContain("80 days");
});
it("deletes one, keeps the keyboard in the page, and brings it back", async () => {
  await add("Exam 14 March"); await add("Wedding 6 June 2027"); await mount(); await edit("Exam"); await press("Delete");
  expect(dialog()).toBeNull(); expect(text()).not.toContain("Exam 14"); expect(text()).toContain("1 coming up");
  await press("Undo");
  expect(text()).toContain("2 coming up");
});
it("keeps those counting up in their own group, and folds those that passed", async () => {
  await add("Exam 14 March"); await add("Stopped smoking 1 Jan"); await add("Interview 1 Dec 2026", { up: false }); await mount();
  expect(root.querySelector('section[aria-label="Counting up"]')?.textContent).toContain("Stopped smoking");
  expect(button("Passed (1)").getAttribute("aria-expanded")).toBe("false");
  await press("Passed (1)");
  expect(nameOf(button("Interview"))).toContain("23 days ago");
});
it("turns the day at midnight while it is open", async () => {
  await add("Exam 25 Dec 2026"); await mount();
  expect(text()).toContain("Tomorrow");
  host.clock.set(new Date(2026, 11, 25, 0, 0, 5));
  await act(async () => { for (const t of shell.ticks) t(); });
  expect(text()).toContain("Today");
});
it("shows what something else added, and opens the one it is asked for", async () => {
  await mount(); const { countdown } = await add("Exam 14 March");
  for (const fn of shell.listeners.get("storage.changed") ?? []) fn({ appId: "dev.mini.countdowns", workspace: "local:ws_1" });
  await settle(90);
  expect(text()).toContain("Exam");
  await act(async () => { for (const fn of shell.listeners.get("params") ?? []) fn({ countdown: countdown.id }); }); await settle();
  expect(focused()).toBe("Exam"); expect(text()).toContain("days to go");
  expect(shell.setTitle).toHaveBeenLastCalledWith("Countdowns", "1 coming up");
});
it("opens one from what it is linked to, tells Mini which one is open, and never loses what was typed", async () => {
  const { countdown: a } = await add("Exam 14 March"), { countdown: b } = await add("Wedding 6 June 2027"), name = () => document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value ?? root.querySelector(".cd-title")?.textContent;
  await mount();
  expect(shell.linkable).toEqual([null]);
  const go = async (key: string) => { await act(async () => { shell.open?.(key); }); await settle(); };
  await go(`mine:${a.id}`);
  expect(name()).toBe("Exam");
  expect(shell.linkable.at(-1)).toEqual({ key: `mine:${a.id}`, title: "Exam" });
  await go(`mine:${b.id}`);
  expect(name()).toBe("Wedding");
  await press("Edit"); await type("Name", "Our wedding");
  await go(`mine:${a.id}`);
  expect(name()).toBe("Our wedding");
  expect(document.body.textContent).toContain("Finish or close what is open in Countdowns first.");
  await press("Cancel"); await press("All countdowns");
  expect(shell.linkable.at(-1)).toBeNull();
  for (const key of ["mine:gone", a.id]) { await go(key); expect(dialog()).toBeNull(); }
  expect(document.body.textContent).toContain("That countdown is not there any more.");
});

const given = (words: string, title = "Course guide, p. 3") => ({ intent: "share.text", from: "dev.mini.reader", data: { text: words, title } });
it("takes a day from words that another app sends, and adds it only when Add is pressed", async () => {
  shell.view.params = given("> Come early. The final exam for this course is on 12 March 2027 at 9 am.\n\n[Course guide, p. 3]"); await mount();
  expect(dialog()?.querySelector("input")?.value).toBe("The final exam for this course 12 March 2027 9 am");
  expect((await host.run<{ countdowns: unknown[] }>(worker, "countdowns.list.v1", {})).countdowns).toEqual([]);
  await primary(); expect(text()).toContain("The final exam for this courseFriday 12 March 2027, 9 am".slice(0, 30));
  // Something half written stays.
  await press("Add countdown"); await type(LINE, "Trip 3 May");
  await act(async () => { for (const fn of shell.listeners.get("params") ?? []) fn(given("Essay due 5 February")); }); await settle();
  expect(dialog()?.querySelector("input")?.value).toBe("Trip 3 May"); expect(document.body.textContent).toContain("Finish or close what is open");
});
const field = (label: string) => [...(dialog()?.querySelectorAll("input") ?? [])].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label));
const day = (data: unknown) => ({ intent: "create.countdown", from: "dev.mini.trips", data });
it("takes a name and a day from another app as they are, and adds them only when Add is pressed", async () => {
  shell.view.params = day({ title: "3 May weekend, Rome 2027", date: "2027-02-03" }); await mount();
  expect(field("Name")?.value).toBe("3 May weekend, Rome 2027"); expect(field(LINE)).toBeUndefined();
  expect(dialog()?.textContent).toContain("41 days · Wednesday 3 February 2027");
  expect((await host.run<{ countdowns: unknown[] }>(worker, "countdowns.list.v1", {})).countdowns).toEqual([]);
  await primary(); expect(dialog()).toBeNull();
  expect((await host.run<{ countdowns: unknown[] }>(worker, "countdowns.list.v1", {})).countdowns).toMatchObject([{ name: "3 May weekend, Rome 2027", date: "2027-02-03", group: "coming" }]);
  // Something half written stays.
  await press("Add countdown"); await type(LINE, "Trip 3 May");
  await act(async () => { for (const fn of shell.listeners.get("params") ?? []) fn(day({ title: "Oslo", date: "2027-03-01" })); }); await settle();
  expect(dialog()?.querySelector("input")?.value).toBe("Trip 3 May"); expect(document.body.textContent).toContain("Finish or close what is open");
});
it("takes a birthday from another app as one that comes every year", async () => {
  shell.view.params = day({ title: "Ravi's birthday", date: "1986-02-03", yearly: true }); await mount();
  expect(dialog()?.textContent).toContain("41 days · Wednesday 3 February 2027 · 41 years old");
  await primary(); expect((await host.run<{ countdowns: unknown[] }>(worker, "countdowns.list.v1", {})).countdowns).toMatchObject([{ name: "Ravi's birthday", yearly: true, group: "coming" }]);
});
it("asks for the day when another app gave none that can be counted down to, and opens as usual without anything to use", async () => {
  shell.view.params = day({ title: "Rome", date: "2027-02-31" }); await mount();
  expect(field("Name")?.value).toBe("Rome"); await primary(); expect(dialog()?.querySelector('[role="alert"]')?.textContent).toMatch(/day/i);
  await press("Cancel");
  for (const odd of [null, "x", {}, { title: 7, date: 7 }]) { await act(async () => { for (const fn of shell.listeners.get("params") ?? []) fn(day(odd)); }); await settle(); expect(dialog()).toBeNull(); }
});
it("hands a day to Schedule, as it is in the form, and says when Schedule is not here", async () => {
  const { countdown } = await add("Exam 12 March 2027 9 am"); await add("Stopped smoking 1 Jan 2024"); await mount();
  await edit("Exam"); shell.reply = { ok: false, status: "none" }; await press("Add to Schedule"); expect(dialog()?.textContent).toContain("Schedule is not here.");
  shell.reply = { ok: true, status: "opened" }; await press("Add to Schedule");
  expect(shell.sent.at(-1)).toEqual({ intent: "create.event", data: { title: "Exam", start: "2027-03-12T09:00", back: { view: "main", params: { countdown: countdown.id } } } });
  expect(dialog()).toBeNull();
  await press("All countdowns"); await edit("Stopped smoking"); expect(buttons().map(nameOf)).not.toContain("Add to Schedule");
});

it("a birthday comes every year by itself, and once when that is wanted", async () => {
  await mount(); await press("Add countdown"); await type(LINE, "Mum's birthday 3 Feb 1960");
  expect(dialog()?.textContent).toContain("41 days · Wednesday 3 February 2027 · 67 years old");
  await type(LINE, "Mum's birthday 3 Feb"); await press("Only this once");
  expect(dialog()?.textContent).toContain("41 days · Wednesday 3 February 2027"); expect(dialog()?.textContent).not.toContain("2027 · every year");
  await press("Every year"); await primary();
  expect(nameOf(button("Mum's birthday"))).toContain("1 month, 10 days · Wednesday 3 February 2027 · every year");
});
/** Pasted into the line, as a list copied from a note is. Answers whether the line took it as it was. */
const paste = async (words: string) => { const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => words } }); await act(async () => { dialog()?.querySelector("input")?.dispatchEvent(e); }); await settle(); return !e.defaultPrevented; };
it("adds a pasted list in one go, after showing what each line was read as, and takes it back in one", async () => {
  await mount(); await press("Add countdown");
  expect(await paste("Exam 14 March")).toBe(true);
  expect(await paste("Birthdays\n- Mum 3 Feb 1960\n- Dad 9 May")).toBe(false);
  expect(dialog()?.textContent).toContain("Add 2 countdowns"); expect(dialog()?.textContent).toContain("BirthdaysNo day in it, so it is left out");
  expect(nameOf(document.activeElement as Element)).toBe("Add all 2");
  // The heading says that they come every year, and one press says that they do not.
  expect(dialog()?.textContent).toContain("Mum41 days · Wednesday 3 February 2027 · every year · 67 years");
  const every = async () => { await act(async () => { dialog()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); }); await settle(); };
  await every(); expect(dialog()?.textContent).toContain("since Wednesday 3 February 1960"); await every();
  await primary();
  expect(dialog()).toBeNull(); expect(text()).toContain("2 coming up"); expect(document.body.textContent).toContain("Added 2 countdowns");
  await press("Undo"); expect(text()).toContain("What are you counting to?");
});
it("a list pasted into words that stand there already goes into the line", async () => {
  await mount(); await press("Add countdown"); await type(LINE, "Trip"); expect(await paste("Mum 3 Feb\nDad 9 May")).toBe(true);
});
it("says how many were added when one of a list could not be", async () => {
  const run = shell.call; let n = 0;
  await mount(); await press("Add countdown"); await paste("Mum 3 Feb\nDad 9 May\nAnn 1 June");
  shell.call = (a, i) => (a === "countdowns.add.v1" && ++n > 2 ? Promise.reject(new Error("There is no room.")) : run(a, i));
  await primary(); expect(document.body.textContent).toContain("Added 2 of 3 countdowns"); expect(document.body.textContent).toContain("There is no room.");
  await press("Undo"); expect(text()).toContain("What are you counting to?");
});
it("clears what has passed in one go, and brings all of it back", async () => {
  for (const d of ["2026-12-01", "2026-11-20", "2026-10-02"]) await add("", { name: `Old ${d}`, date: d, up: false });
  await add("Exam 14 March"); await mount(); await press("Passed (3)"); await press("Delete all 3");
  expect(text()).not.toContain("Passed"); expect(text()).toContain("Exam"); expect(document.body.textContent).toContain("Deleted 3 countdowns that passed");
  await press("Undo"); expect(text()).toContain("Passed (3)");
});
it("brings all of it back when more has passed than goes back at once", async () => {
  await shell.call("countdowns.add.many.v1", { countdowns: Array.from({ length: 100 }, (_, i) => ({ name: `Old ${i}`, date: "2026-11-20", up: false })) });
  await add("", { name: "Older", date: "2026-10-02", up: false }); await mount(); await press("Passed (101)"); await press("Delete all 101");
  expect(document.body.textContent).toContain("Deleted 101 countdowns that passed");
  await press("Undo"); await settle(); expect(text()).toContain("Passed (101)"); expect(document.body.textContent).toContain("Undone: 101 changes");
});
it("goes through the list with the arrow keys, and deletes with one", async () => {
  await add("Dentist 29 December"); await add("Exam 14 March"); await add("Trip 3 May"); await mount();
  const rows = () => [...root.querySelectorAll<HTMLElement>(".cd-row")], on = () => document.activeElement?.textContent ?? "";
  const key = async (k: string) => { for (const li of root.querySelectorAll("li")) li.getClientRects = () => [{}] as unknown as DOMRectList; await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
  expect(rows().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  rows()[0]?.focus(); await key("ArrowDown"); expect(on()).toContain("Exam");
  await key("Delete"); expect(rows()).toHaveLength(2); expect(on()).toContain("Trip"); expect(document.body.textContent).toContain("Deleted: Exam");
  await key("Backspace"); expect(on()).toContain("Dentist");
  await press("Undo"); expect(rows()).toHaveLength(2);
});

/** What starts to move, in order: "comes", "goes", "slides" or "rolls" and its words. Things are laid out by their place in the document. */
function watchMoves(): string[] {
  const seen: string[] = [], place = (el: Element) => [...document.querySelectorAll("*")].filter((n) => !n.closest("[data-exit]")).indexOf(el);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { const top = place(this); return { x: 0, y: top, left: 0, top, right: 100, bottom: top + 5, width: 100, height: 5, toJSON: () => ({}) } as DOMRect; });
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) {
    const from = String(frames[0]?.transform ?? ""), words = (this.textContent ?? "").replace(/\u00a0/g, " ").trim();
    seen.push(`${this.closest("[data-exit]") ? "goes" : /translateY\(-?(?:0\.6em|12px)/.test(from) ? "rolls" : from.startsWith("translate(") ? "slides" : from.startsWith("scale(1.") ? "pops" : "comes"} ${words}`.trim());
    return { cancel() {}, finish() {}, effect: null } as unknown as Animation;
  } as unknown as typeof HTMLElement.prototype.animate;
  vi.stubGlobal("innerHeight", 5000);
  return seen;
}
/** Nobody pressed anything lately: the last thing was a letter typed. */
const typedLast = () => { const box = document.createElement("input"); document.body.append(box); box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true })); box.remove(); };
const stopWatching = () => { clearGhosts(); applyMotion("system"); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (HTMLElement.prototype as { animate?: unknown }).animate; };

describe("what moves", () => {
  afterEach(stopWatching);
  const changed = async () => { typedLast(); await act(async () => { for (const fn of shell.listeners.get("storage.changed") ?? []) fn({ appId: "dev.mini.countdowns", workspace: "local:ws_1" }); }); await settle(90); };
  it("a countdown that is added, given another day or deleted comes, travels or goes, and its number rolls", async () => {
    await add("Exam 14 March 2027"); await add("Dentist 29 December"); await mount();
    applyMotion("full"); const seen = watchMoves(), about = (name: string) => seen.filter((s) => /^(comes|goes|slides)/.test(s) && s.includes(name)).map((s) => s.split(" ")[0]);
    await press("Add countdown"); await type(LINE, "Trip to Goa 20 January 2027"); await primary();
    expect(about("Trip to Goa")).toContain("comes"); expect(about("Exam")).toEqual(["slides"]); expect(seen).toContain("rolls 3");
    seen.length = 0; await act(async () => { document.querySelector<HTMLElement>(".cd-row")?.focus(); }); await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })); }); await settle();
    expect(about("Dentist")).toContain("goes");
  });
  it("nothing moves for a change made elsewhere, nor with motion off", async () => {
    await add("Exam 14 March 2027"); await mount();
    applyMotion("full"); const seen = watchMoves();
    await add("Dentist 29 December"); await changed(); expect(text()).toContain("Dentist"); expect(seen).toEqual([]);
    applyMotion("off"); await edit("Exam"); await press("Delete"); expect(root.querySelectorAll("li")).toHaveLength(1); expect(seen).toEqual([]);
  });
});

describe("a calendar file", () => {
  const events = (...all: [string, string, string?][]) => ["BEGIN:VCALENDAR", ...all.flatMap(([name, day, rule]) => ["BEGIN:VEVENT", `SUMMARY:${name}`, `DTSTART;VALUE=DATE:${day}`, ...(rule ? [`RRULE:${rule}`] : []), "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
  const choose = async (words: string, name = "Family.ics") => { const el = document.querySelector<HTMLInputElement>('input[type="file"]'); Object.defineProperty(el, "files", { configurable: true, value: [new File([words], name)] }); await act(async () => { el?.dispatchEvent(new Event("change", { bubbles: true })); }); for (let i = 0; i < 50 && !dialog() && !document.body.textContent?.includes("not a calendar file"); i++) await settle(10); };
  const boxes = () => [...(dialog()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])], box = (name: string) => boxes().find((b) => b.closest("label")?.textContent?.startsWith(name)) as HTMLInputElement;
  const tick = async (name: string) => { await act(async () => { box(name).click(); }); await settle(); };
  it("shows why too many do not go in, each time Add is pressed", async () => {
    const seen: string[] = [], proto = Element.prototype as unknown as { scrollIntoView?: unknown }, was = proto.scrollIntoView;
    await mount(); await choose(events(...Array.from({ length: 101 }, (_, n): [string, string] => [`E${n}`, "20270101"]))); await press("Choose all 101");
    proto.scrollIntoView = function (this: Element) { seen.push(this.textContent ?? ""); };
    try { await primary(); await primary(); } finally { proto.scrollIntoView = was; }
    expect(seen).toEqual([expect.stringContaining("Up to 100 go in at once"), expect.stringContaining("Up to 100 go in at once")]);
  });
  it("says how many events a search leaves, and that nothing fits", async () => {
    const heard = () => [...(dialog()?.querySelectorAll('[role="status"]') ?? [])].map((e) => e.textContent).filter(Boolean);
    await mount(); await choose(events(...["Exam maths", "Exam art", "Trip", "Concert", "Fair", "Race", "Party", "Dentist", "Show"].map((n): [string, string] => [n, "20270314"])));
    const region = dialog()?.querySelector('[role="status"]');
    expect(heard()).toEqual([]);
    const search = async (q: string) => { const el = dialog()?.querySelector<HTMLInputElement>('input[aria-label="Search these events"]') as HTMLInputElement; await act(async () => { el.value = q; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
    await search("exam"); expect(heard()).toEqual(["2 events found"]);
    await search("zebra"); expect(heard()).toEqual(["Nothing here fits."]);
    // The same place all along: words that come together with their place are not read out.
    expect(dialog()?.querySelector('[role="status"]')).toBe(region);
  });
  it("brings in the events that are chosen, keeps yearly ones yearly, and goes back with one Undo", async () => {
    await mount(); expect(nameOf(button("Add from a calendar file…"))).toBeTruthy();
    await choose(events(["Mum", "19600203", "FREQ=YEARLY"], ["Exam", "20270314"], ["Class", "20260105", "FREQ=WEEKLY;BYDAY=MO,WE"], ["Moved in", "20150606"], ["", "20270101"]));
    expect(dialog()?.textContent).toContain("Family.ics · 4 events"); expect(dialog()?.textContent).toContain("Wednesday 3 February 2027 · every year · 67 years"); expect(dialog()?.textContent).toContain("only the next time"); expect(dialog()?.textContent).toContain("1 event left out");
    expect(boxes().map((b) => b.checked)).toEqual([true, true, true, false]); expect(boxes().map((b) => b.closest("label")?.textContent?.slice(0, 4))).toEqual(["Clas", "Mum4", "Exam", "Show"]); expect(dialog()?.textContent).not.toContain("Moved in");
    await tick("Class"); await tick("Show 1 that has passed too"); await tick("Moved in"); expect(button("Add 3 countdowns")).toBeTruthy();
    await primary(); expect(dialog()).toBeNull(); expect(text()).toContain("2 coming up, 1 counting up"); expect(document.body.textContent).toContain("Added 3 countdowns");
    // Once more: what is there cannot be chosen again.
    await choose(events(["Mum", "19600203", "FREQ=YEARLY"], ["Exam", "20270314"])); expect(boxes().map((b) => b.disabled)).toEqual([true, true]); expect(dialog()?.textContent).toContain("In your list already");
    await primary(); expect(dialog()?.textContent).toContain("All of these are in your list already."); await press("Cancel");
    await press("Undo"); expect(text()).toContain("What are you counting to?");
  });
  it("lets a few be found in a long calendar, where none is chosen beforehand", async () => {
    await mount(); await choose(events(...Array.from({ length: 130 }, (_, n): [string, string] => [n % 13 ? `Meeting ${n}` : `Birthday ${n}`, `2027${String(1 + (n % 12)).padStart(2, "0")}15`])));
    expect(boxes().filter((b) => b.checked)).toHaveLength(0); expect(boxes()).toHaveLength(100); await press("Show 30 more of 30"); expect(boxes()).toHaveLength(130);
    await primary(); expect(dialog()?.textContent).toContain("Choose at least one."); await press("Choose all 130"); await primary(); expect(dialog()?.textContent).toContain("Up to 100 go in at once, and 130 are chosen."); await press("Choose none");
    const find = dialog()?.querySelector<HTMLInputElement>('input[type="search"]') as HTMLInputElement; await act(async () => { find.value = "birth"; find.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
    expect(boxes()).toHaveLength(10); await press("Choose these 10"); await primary(); expect(text()).toContain("10 coming up");
  });
  it("says in words that a file is no calendar", async () => {
    await mount(); await choose("name,day", "days.csv"); expect(dialog()).toBeNull(); expect(document.body.textContent).toContain("This is not a calendar file.");
  });
});

it("a change that cannot be saved leads to the box that is wrong", async () => {
  await add("Exam 14 March 2027");
  await mount();
  await edit("Exam");
  const here = () => { const el = document.activeElement as HTMLInputElement; return [el.labels?.[0]?.textContent, el.getAttribute("aria-invalid"), document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent]; };
  await type("Name", ""); await primary();
  expect(here()).toEqual(["Name", "true", "Give it a name, like “Exam”."]);
  await type("Name", "Exam"); expect(document.activeElement?.hasAttribute("aria-invalid")).toBe(false);
  await type("Day", ""); await primary();
  expect(here()).toEqual(["Day", "true", expect.stringContaining("Say the day too")]);
});
