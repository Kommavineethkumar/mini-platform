// @vitest-environment happy-dom
// Usual days and repeating hours as a person meets them: keep today, lay it on other days with what clashes left out, take it back;
// repeat an hour from its menu, skip one, change the later ones, stop. The real worker over a store in memory; Schedule is a stand-in.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ store: new Map<string, unknown>(), events: [] as object[], fail: "" }));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}),
    async cap(_cap: string, op: string, args: { key: string; value?: unknown; prefix?: string }) {
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: structuredClone(host.store.get(args.key) ?? null) };
        case "set": host.store.set(args.key, structuredClone(args.value)); return {};
        case "delete": host.store.delete(args.key); return {};
        case "list": return { keys: [...host.store.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
        case "getPrefix": return { entries: [...host.store].filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value: structuredClone(value) })) };
        default: throw new Error(op);
      }
    },
  };
  const actions = worker as unknown as Record<string, (input: object, ctx: unknown) => Promise<unknown>>;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    context: { workspace: "local:one" }, settings: {}, on: () => () => {}, ui: { setTitle() {} }, activeInterval: () => () => {}, intents: { send: async () => ({ ok: true }) },
    cap: async () => ({ actions: [{ id: "schedule.events.list.v1" }] }), kv: { get: async () => null, set: async () => {} },
    call: async (name: string, input: object) => { if (host.fail && name.includes(host.fail)) throw new Error("This device is full."); return name.startsWith("schedule.") ? { events: host.events } : actions[name]?.(input, ctx); },
  } };
});
import { App } from "../src/App";
import { addDays } from "../src/planTimes";
import type { Repeat } from "../src/usual/model";
import { RepeatForm } from "../src/usual/RepeatForm";

const TODAY = "2026-12-22", on = (n: number) => addDays(TODAY, n); // a Tuesday
const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); }); };
const plain = (t: string | null | undefined) => (t ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const all = () => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")];
const named = (text: string) => all().find((b) => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(text));
const press = async (text: string) => { const b = named(text); if (!b) throw new Error(`Missing ${text}. There: ${all().map((x) => plain(x.getAttribute("aria-label") ?? x.textContent)).join(" | ")}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const type = (el: Element | null | undefined, value: string) => act(async () => { if (!(el instanceof HTMLInputElement)) throw new Error("Missing field"); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const submit = async (sel: string) => { await act(async () => { document.querySelector(sel)?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
const tick = async (words: string) => { const l = [...root.querySelectorAll("label.mini-check")].find((x) => plain(x.textContent).includes(words)); await act(async () => { l?.querySelector("input")?.click(); }); await settle(); };
const text = () => plain(document.body.textContent);
const rows = () => [...host.store].filter(([k]) => k.startsWith("capital.hours.")).map(([, v]) => v as Record<string, string>).map((h) => `${h.date} ${h.startTime} ${h.intention}`).sort();
const seed = (date: string, startTime: string, intention: string, extra: object = {}) => { const id = `${date}-${startTime.replace(":", "")}`; host.store.set(`capital.hours.${id}`, { id, date, startTime, intention, category: "Learning", workMode: "human", expectedOutput: "", status: "planned", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", ...extra }); };
const open = async () => { await act(async () => { render(<App/>, root); }); await settle(); };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, 8, 0) }); host.store.clear(); host.events = []; host.fail = ""; });
afterEach(() => { render(null, root); vi.useRealTimers(); });

it("keeps today, uses it on other days without what clashes, and takes all of it back with one Undo", async () => {
  seed(TODAY, "09:00", "Write"); seed(TODAY, "14:00", "Review"); seed(on(2), "14:30", "Dentist");
  host.events = [{ title: "Standup", start: `${on(1)}T09:15`, end: `${on(1)}T09:30`, mine: true }];
  await open();
  await press("More for today"); await press("Keep as a usual day");
  expect((document.activeElement as HTMLInputElement).value).toBe("Workday");
  await submit(".ud-edit form");
  expect(text()).toContain("Kept “Workday”");
  await press("Use Workday");
  // Today has both already, so it begins on the next day; today can still be looked at.
  expect(named("Tomorrow")?.getAttribute("aria-pressed")).toBe("true");
  await press("Today, 2 planned");
  expect(text()).toContain("Planned already");
  await press("Today, 2 planned"); await press("Thu, Dec 24");
  expect(text()).toContain("Clashes with Standup, 9:15");
  expect(text()).toContain("Clashes with Dentist, 2:30 PM");
  expect(text()).toContain("2 hours on 2 days. 2 clash and are left out.");
  await tick("9:00 AM WriteClashes with Standup");
  await press("Plan 3 hours");
  expect(rows()).toEqual([`${TODAY} 09:00 Write`, `${TODAY} 14:00 Review`, `${on(1)} 09:00 Write`, `${on(1)} 14:00 Review`, `${on(2)} 09:00 Write`, `${on(2)} 14:30 Dentist`]);
  // It goes on to the week they are in.
  expect(root.querySelector(".week")).not.toBeNull();
  await press("Undo");
  expect(rows()).toEqual([`${TODAY} 09:00 Write`, `${TODAY} 14:00 Review`, `${on(2)} 14:30 Dentist`]);
});

it("starts from a common day, refuses a name twice, asks before words are lost, and orders, copies and deletes", async () => {
  await open();
  const key = (k: string) => act(async () => { (document.activeElement ?? window).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "u", cancelable: true })); }); await settle();
  expect(text()).toContain("Keep a day you would plan again");
  await press("Start from a common day");
  await press("Take out A walk"); await submit(".ud-edit form");
  await press("More for Workday"); await press("Make a copy");
  await press("More for Workday (copy)"); await press("Move earlier");
  expect([...root.querySelectorAll(".ud-card h3")].map((x) => plain(x.textContent))).toEqual(["Workday (copy)", "Workday"]);
  await press("New usual day");
  await type(root.querySelector(".ud-name input"), "workday"); await submit(".ud-edit form");
  expect(plain(root.querySelector(".ud-wrong")?.textContent)).toBe("Another usual day has this name.");
  await type(root.querySelector(".ud-name input"), "Friday"); await submit(".ud-edit form");
  expect(plain(root.querySelector(".ud-wrong")?.textContent)).toBe("Write what at least one hour is for.");
  await key("Escape"); await settle();
  expect(text()).toContain("Leave without saving?");
  await press("Leave");
  await press("More for Workday (copy)"); await press("Delete");
  expect(root.querySelectorAll(".ud-card")).toHaveLength(1);
  await press("Undo");
  expect(root.querySelectorAll(".ud-card")).toHaveLength(2);
  await press("Back to Today");
  expect(root.querySelector("#intention")).not.toBeNull();
  // An empty day offers them where it is planned.
  await press("Use “Workday (copy)”");
  expect(plain(root.querySelector(".ud-head h2")?.textContent)).toBe("Use “Workday (copy)”");
});

it("repeats an hour, skips one, changes the later ones and stops", async () => {
  seed(TODAY, "09:00", "Read"); seed(on(14), "09:30", "Dentist");
  await open();
  await press("More for Read"); await press("Repeat");
  expect(root.querySelector(".ud-dayb[aria-pressed=true]")?.getAttribute("aria-label")).toBe("Tuesday");
  await press("4 weeks");
  expect(text()).toContain("1 day has something then");
  expect(text()).toContain("2 more hours, Tue, Dec 29 to Tue, Jan 12.");
  await submit(".ud-rep");
  expect(rows()).toEqual([`${TODAY} 09:00 Read`, `${on(7)} 09:00 Read`, `${on(14)} 09:30 Dentist`, `${on(21)} 09:00 Read`]);
  expect(text()).toContain("Repeats: Every Tuesday");
  // What is coming up shows the next one, not each of them.
  expect(text()).toContain("Repeats: Every Tuesday · 1 more after it");
  await press("Usual days");
  expect(text()).toContain("3 hours left");
  await press("More for Read"); await press("Change");
  await type(root.querySelector(".ud-rep input[type=time]"), "10:00"); await submit(".ud-rep");
  expect(rows().filter((r) => r.includes("Read"))).toEqual([`${TODAY} 10:00 Read`, `${on(7)} 10:00 Read`, `${on(21)} 10:00 Read`]);
  await press("Back to Today");
  await press("More for Read"); await press("Skip this one");
  expect(rows().filter((r) => r.includes("Read"))).toEqual([`${on(7)} 10:00 Read`, `${on(21)} 10:00 Read`]);
  await press("Undo");
  await press("More for Read"); await press("Stop repeating");
  expect(rows()).toEqual([`${on(14)} 09:30 Dentist`]);
  await press("Undo");
  expect(rows().filter((r) => r.includes("Read"))).toHaveLength(3);
});

it("says when they cannot be read, and that a change was not saved", async () => {
  seed(TODAY, "09:00", "Read"); host.fail = "usualday.list";
  await open(); await press("Usual days");
  expect(text()).toContain("Your usual days could not be read. Nothing was changed.");
  host.fail = ""; await press("Try again");
  expect(text()).toContain("Keep a day you would plan again");
  host.fail = "usualday.save";
  await press("Start from today"); await submit(".ud-edit form");
  expect(plain(root.querySelector(".error")?.textContent)).toContain("full");
  expect(root.querySelector(".ud-edit")).not.toBeNull();
});

it("saves only what was changed of a usual day, and leaves what changed elsewhere meanwhile", async () => {
  const hours = [{ id: "h1", startTime: "09:00", intention: "Write", category: "Learning", workMode: "human", expectedOutput: "" }], day = { id: "u1", name: "Workday", place: 1, hours, updatedAt: "2026-12-01T00:00:00Z" };
  host.store.set("capital.usualdays.u1", day); seed(TODAY, "09:00", "Write");
  await open(); await press("Usual days"); await press("Edit Workday").catch(async () => { await press("More for Workday"); await press("Edit"); });
  host.store.set("capital.usualdays.u1", { ...day, hours: [...hours, { ...hours[0], id: "h2", startTime: "11:00", intention: "Call" }] });
  await type(root.querySelector(".ud-edit .ud-name input"), "Office"); await submit(".ud-edit form");
  expect(host.store.get("capital.usualdays.u1")).toMatchObject({ name: "Office", hours: [{ intention: "Write" }, { intention: "Call" }] });
});

it("a repeating hour that got another time elsewhere keeps it when only its words are changed", async () => {
  const repeat = { id: "r1", intention: "Write", startTime: "09:00", category: "Learning", workMode: "human", expectedOutput: "", weekdays: [2], from: on(-7), until: on(14) } as Repeat;
  const hours = [0, 7, 14].map((n) => ({ id: `h${n}`, date: on(n), startTime: "09:00", intention: "Write", category: "Learning", workMode: "human", expectedOutput: "", status: "planned", repeatId: "r1", repeatDate: on(n) }));
  const asked: object[] = [], form = (rule: Repeat) => <RepeatForm repeat={rule} from={TODAY} hours={hours} now={new Date()} today={TODAY} lookedAt={0} links={{}} act={async (_a, input) => { asked.push(input); return true; }} onDone={() => {}} onCancel={() => {}}/>;
  await act(async () => render(form(repeat), root)); await settle();
  await type(root.querySelector(".ud-rep-what input"), "Write the book");
  await act(async () => render(form({ ...repeat, startTime: "10:00", until: on(21) }), root)); await settle();
  await submit(".ud-rep");
  expect(asked).toEqual([{ id: "r1", from: TODAY, intention: "Write the book", leaveOut: [] }]);
});
