// @vitest-environment happy-dom
// Capital's lists can be changed and put back: move, remove and edit from a row's menu, each said with Undo. Runs the real worker
// over a store in memory.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}),
    async cap(_cap: string, op: string, args: { key: string; value?: unknown; prefix?: string }) {
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: structuredClone(store.get(args.key) ?? null) };
        case "set": store.set(args.key, structuredClone(args.value)); return {};
        case "delete": store.delete(args.key); return {};
        case "getPrefix": return { entries: [...store].filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value: structuredClone(value) })) };
        default: throw new Error(op);
      }
    },
  };
  const actions = worker as unknown as Record<string, (input: object, ctx: unknown) => Promise<unknown>>;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    context: { workspace: "local:one" }, settings: {}, on: () => () => {}, ui: { setTitle() {} }, activeInterval: () => () => {}, intents: { send: async () => ({ ok: true }) },
    call: (name: string, input: object) => actions[name]?.(input, ctx),
  } };
});
import { App } from "../src/App";
import { dayAfter } from "../src/planTimes";
import { dayOf } from "../src/todayGlanceModel";

const host = document.body.appendChild(document.createElement("div"));
const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return dayOf(d); };
const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 40)); });
const named = (text: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find(b => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(text));
const press = async (text: string) => { const b = named(text); if (!b) throw new Error(`Missing ${text}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const type = (selector: string, value: string) => act(async () => { const el = document.querySelector<HTMLInputElement>(selector); if (!el) throw new Error(`Missing ${selector}`); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const submit = async (text: string) => { await act(async () => { named(text)?.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
const rows = () => [...host.querySelectorAll("article strong")].map(x => plain(x.textContent));
const today = () => dayOf(new Date());
const keep = (id: string, over: object = {}) => store.set(`capital.hours.${id}`, { id, intention: id, date: today(), startTime: "08:00", category: "Learning", workMode: "human", status: "planned", updatedAt: "2026-12-01T08:00:00.000Z", ...over });

beforeEach(() => { store.clear(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 10, 20)); });
afterEach(() => { render(null, host); vi.useRealTimers(); });
const open = async () => { await act(async () => render(<App />, host)); await settle(); };

it("offers the next free hour, and is ready for the next one once an hour is planned", async () => {
  await open();
  const time = () => host.querySelector<HTMLInputElement>('input[type="time"]')?.value;
  expect(time()).toBe("11:00");
  await type("#intention", "Write the plan");
  await submit("Plan hour");
  expect(rows()).toEqual(["11:00 AM · Write the plan"]);
  expect(host.querySelector<HTMLInputElement>("#intention")?.value).toBe("");
  expect(document.activeElement?.id).toBe("intention");
  expect(time()).toBe("12:00");
});

it("moves an hour to tomorrow, where it is listed under Coming up, and Undo brings it back", async () => {
  keep("Draft", { startTime: "11:00" });
  await open();
  await press("More for Draft");
  await press("Move to tomorrow");
  expect(store.get("capital.hours.Draft")).toMatchObject({ date: dayAfter(today()), startTime: "09:00" });
  expect(host.textContent).toContain("Coming up");
  expect(rows()).toEqual(["Tomorrow 9:00 AM · Draft"]);
  expect(plain(document.body.textContent)).toContain("Moved “Draft” to tomorrow at 9:00 AM");
  await press("Undo");
  expect(store.get("capital.hours.Draft")).toMatchObject({ date: today(), startTime: "11:00" });
  expect(host.textContent).not.toContain("Coming up");
});

it("removes an hour, and Undo puts it back", async () => {
  keep("Draft");
  await open();
  await press("More for Draft");
  await press("Remove from plan");
  expect(rows()).toEqual([]);
  await press("Undo");
  expect(rows()).toEqual(["8:00 AM · Draft"]);
});

it("lists an hour left open on an earlier day, to close out or bring to today", async () => {
  keep("Forgotten", { date: "2026-12-23", startTime: "15:00" });
  await open();
  expect(host.textContent).toContain("Still open from earlier days");
  expect(rows()).toEqual(["Yesterday 3:00 PM · Forgotten"]);
  await press("More for Forgotten");
  await press("Close out with details");
  expect(host.querySelector<HTMLInputElement>("#close-activity")?.value).toBe("Forgotten");
  await press("Cancel");
  await press("Move to today: Forgotten");
  expect(rows()).toEqual(["11:00 AM · Forgotten"]);
  expect(host.textContent).not.toContain("Still open from earlier days");
});

it("starts each close-out from its own hour, never from what was written for the last one, and can be cancelled", async () => {
  keep("One", { expectedOutput: "A page" });
  keep("Two", { startTime: "09:00" });
  await open();
  const activity = () => host.querySelector<HTMLInputElement>("#close-activity")?.value;
  await press("Close out One");
  expect(activity()).toBe("One");
  expect([...host.querySelectorAll<HTMLInputElement>("form input")].some(i => i.value === "A page")).toBe(true);
  await type("#close-activity", "Something else");
  await press("Close out Two");
  expect(activity()).toBe("Two");
  await press("Cancel");
  expect(host.querySelector("#close-activity")).toBeNull();
  expect(store.get("capital.hours.Two")).toMatchObject({ status: "planned" });
});

it("keeps a half-written close-out while another hour or section is looked at, until it is saved or cancelled", async () => {
  keep("One"); keep("Two", { startTime: "09:00" });
  await open();
  const activity = () => host.querySelector<HTMLInputElement>("#close-activity")?.value, notes = () => host.querySelector<HTMLTextAreaElement>(".close-form textarea")?.value;
  await press("Close out One");
  await type("#close-activity", "Half of it"); await type(".close-form textarea", "The rest needs Priya");
  await press("Backlog");
  expect(activity()).toBeUndefined();
  await press("Today");
  expect([activity(), notes()]).toEqual(["Half of it", "The rest needs Priya"]);
  await press("Close out Two");
  expect([activity(), notes()]).toEqual(["Two", ""]);
  await press("Close out One");
  expect([activity(), notes()]).toEqual(["Half of it", "The rest needs Priya"]);
  await act(async () => { document.querySelector("#close-activity")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect(activity()).toBeUndefined();
  await press("Close out One");
  expect(notes()).toBe("The rest needs Priya");
  await submit("Save close-out");
  expect(store.get("capital.hours.One")).toMatchObject({ status: "completed", actualActivity: "Half of it", notes: "The rest needs Priya" });
  await press("Change One");
  expect(notes()).toBe("The rest needs Priya");
  await type(".close-form textarea", "Never mind");
  await press("Cancel");
  await press("Change One");
  expect(notes()).toBe("The rest needs Priya");
  // Nothing written: the form does not come back by itself.
  await press("Backlog"); await press("Today");
  expect(activity()).toBeUndefined();
});

it("puts right what was written when an hour was closed, on Today and in History, with Undo", async () => {
  keep("One", { status: "completed", actualActivity: "Half a page", output: "A page", score: 2, focus: 4, energy: "High", interruptions: 1, notes: "Noisy" });
  await open();
  expect(host.querySelector("#close-activity")).toBeNull();
  await press("Change One");
  expect(host.querySelector("h2 + form.close-form")?.getAttribute("aria-label")).toBe("Change One");
  expect([...host.querySelectorAll<HTMLInputElement>(".close-form :is(input:not([type=checkbox]), select, textarea)")].map(i => i.value)).toEqual(["Half a page", "A page", "High", "1", "", "Noisy"]);
  const marks = () => [...host.querySelectorAll(".close-rate [aria-checked=true]")].map(b => b.textContent);
  expect(marks()).toEqual(["2", "4"]);
  await act(async () => { host.querySelectorAll<HTMLElement>(".close-rate button")[4]?.click(); });
  await submit("Save changes");
  expect(store.get("capital.hours.One")).toMatchObject({ status: "completed", actualActivity: "Half a page", output: "A page", score: 5, focus: 4, energy: "High", interruptions: 1, notes: "Noisy" });
  expect(plain(document.body.textContent)).toContain("Changed “One”");
  expect(host.querySelector("#close-activity")).toBeNull();
  await press("Undo");
  expect(store.get("capital.hours.One")).toMatchObject({ score: 2 });
  await press("History & backup");
  await press("Change One");
  await type("#close-activity", "A whole page");
  await submit("Save changes");
  expect(store.get("capital.hours.One")).toMatchObject({ actualActivity: "A whole page", score: 2 });
  expect(host.querySelector("#close-activity")).toBeNull();
});

it("edits and deletes a backlog item, with Undo for both", async () => {
  await open();
  await press("Backlog");
  await type("form input", "Tidy desk");
  await submit("Add to backlog");
  expect(host.querySelector<HTMLInputElement>("form input")?.value).toBe("");
  await press("More for Tidy desk");
  await press("Edit");
  await type("article form input", "Tidy the whole desk");
  await submit("Save");
  expect(rows()).toEqual(["Tidy the whole desk"]);
  await press("Undo");
  expect(rows()).toEqual(["Tidy desk"]);
  await press("More for Tidy desk");
  await press("Delete");
  expect(rows()).toEqual([]);
  await press("Undo");
  expect(rows()).toEqual(["Tidy desk"]);
});

it("asks whether a task the Agent has is done, instead of handing it over again", async () => {
  await open();
  await press("More"); // nothing kept yet: the rarer sections wait behind More
  await press("Agent queue");
  await type("form input", "Sort mail");
  await submit("Queue task");
  expect(host.querySelector<HTMLInputElement>("form input")?.value).toBe("");
  await press("Hand to Agent: Sort mail");
  expect(named("Hand to Agent")).toBeUndefined();
  await press("Mark complete: Sort mail");
  expect(host.querySelector("article p")?.textContent).toContain("Completed");
  await press("More for Sort mail");
  await press("Put back in the queue");
  expect(named("Hand to Agent: Sort mail")).toBeDefined();
});

it("reads today's hours in time order, with the time now between the ones behind and the ones to come", async () => {
  keep("late", { startTime: "15:00", intention: "Later" }); keep("done", { intention: "Earlier", status: "completed", score: 4, focus: 5 }); keep("mid", { startTime: "09:00", intention: "Middle" });
  await open();
  expect(rows()).toEqual(["8:00 AM · Earlier", "9:00 AM · Middle", "3:00 PM · Later"]);
  expect(host.querySelector("article p")?.textContent).toBe("Closed · Learning · Value 4 of 5, focus 5 of 5");
  const line = host.querySelector(".now-line");
  expect(plain(line?.nextElementSibling?.textContent)).toContain("11:00 AM – 3:00 PM · 4 free hours");
  expect(line?.nextElementSibling?.nextElementSibling?.textContent).toContain("Later");
  expect(line?.previousElementSibling?.textContent).toContain("Middle");
});

it("starts an empty day from the last one's plan, leaving out what is already past", async () => {
  keep("early", { date: yesterday(), startTime: "09:00", intention: "Mail", status: "completed" });
  keep("noon", { date: yesterday(), startTime: "13:00", intention: "Write", status: "completed", category: "Learning" });
  keep("late", { date: yesterday(), startTime: "15:00", intention: "Review", status: "completed" });
  await open();
  await press("Use the plan from yesterday (2 hours)");
  await settle();
  expect(rows()).toEqual(["1:00 PM · Write", "3:00 PM · Review"]);
  expect(host.textContent).toContain("Planned 2 hours, the same as yesterday");
  expect(named("Use the plan")).toBeUndefined();
});

it("puts a follow-up on the backlog when asked, and closes the current hour from its card", async () => {
  keep("now", { startTime: "10:00", intention: "Draft" });
  await open();
  await press("Close out Draft now");
  const field = [...host.querySelectorAll("label")].find(l => l.textContent?.startsWith("Follow-up"))?.querySelector("input");
  if (!field) throw new Error("no follow-up field");
  await act(async () => { field.value = "Send it to Priya"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { [...host.querySelectorAll("label")].find(l => l.textContent?.includes("Put the follow-up"))?.querySelector("input")?.click(); });
  await submit("Save close-out");
  await settle();
  expect(plain(document.body.textContent)).toContain("Added “Send it to Priya” to the backlog");
  await press("Backlog");
  expect(rows()).toEqual(["Send it to Priya"]);
});

const sections = () => [...host.querySelectorAll(".sections button")].map(b => b.textContent);
const dayTimes = () => [...host.querySelectorAll(".day-plan li .time")].map(x => x.textContent?.replace(/\u00a0/g, " "));

it("asks for the first hour at first, with a few to begin from", async () => {
  await open();
  expect(sections()).toEqual(["Today", "Backlog", "More"]);
  expect(host.querySelector("h2")?.textContent).toBe("Plan your first hour");
  expect([...host.querySelectorAll("button.primary")].map(b => b.textContent)).toEqual(["Plan hour"]);
  expect(named("Usual days")).toBeUndefined();
  // Projects wait until there is something to put together.
  await press("Backlog"); expect(document.body.textContent).not.toContain("New project"); await press("Today");
  await press("Learn something new"); await submit("Plan hour");
  expect(rows()).toEqual(["11:00 AM · Learn something new"]);
  // It is in the list below, so it is not offered above it as well.
  expect(host.querySelector(".intent-chips")).toBeNull();
  expect(sections()).toHaveLength(5);
});

it("offers a whole day at first, adds the ticked and reworded hours in one press, and one Undo takes all back", async () => {
  await open();
  await press("Plan the whole day");
  expect(host.querySelector("#intention")).toBeNull();
  await press("Plan one hour");
  expect(host.querySelector("#intention")).not.toBeNull();
  await press("Plan the whole day");
  expect(dayTimes()).toEqual(["11:00 AM", "12:00 PM", "1:00 PM", "2:00 PM", "Not planned"]);
  expect(store.size).toBe(0);
  await act(async () => { host.querySelectorAll<HTMLInputElement>('.day-plan li input[type="checkbox"]')[2]?.click(); });
  expect(dayTimes()).toEqual(["11:00 AM", "12:00 PM", "Not planned", "1:00 PM", "Not planned"]);
  await type('.day-plan input[aria-label="Hour 1"]', "Finish the pitch");
  expect(host.querySelectorAll("button.primary")).toHaveLength(1);
  await submit("Add 3 hours");
  expect(rows()).toEqual(["11:00 AM · Finish the pitch", "12:00 PM · Messages and mail", "1:00 PM · Small tasks and paperwork"]);
  expect(host.querySelector(".day-plan")).toBeNull();
  expect(sections()).toHaveLength(5);
  expect(document.body.textContent).toContain("Planned 3 hours for today");
  await press("Undo");
  expect([...store.keys()].filter(k => k.startsWith("capital.hours."))).toEqual([]);
  // The list comes back with the person's own words.
  expect(host.querySelector<HTMLInputElement>('.day-plan input[aria-label="Hour 1"]')?.value).toBe("Finish the pitch");
});

it("never offers a day to someone who has planned before", async () => {
  keep("Old", { date: "2026-11-01", status: "completed" });
  await open();
  expect(host.querySelector(".day-plan")).toBeNull();
  expect(sections()).toHaveLength(5);
});

// Outside `act`, which holds back drawing: focus moves in the frame after the draw.
const drawn = () => new Promise(r => setTimeout(r, 60));
const keyed = async (text: string) => { const b = named(text); if (!b) throw new Error(`Missing ${text}`); b.focus(); b.click(); await drawn(); };
const key = async (init: KeyboardEventInit) => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); await drawn(); };
const focused = () => plain(document.activeElement?.getAttribute("aria-label") ?? (document.activeElement?.id || document.activeElement?.textContent));

it("closing an hour says so with Undo, and Undo puts the keyboard back on that hour", async () => {
  keep("a", { startTime: "10:00", intention: "Draft" }); keep("b", { startTime: "14:00", intention: "Read" });
  await open(); await drawn();
  await keyed("Close out Draft");
  named("Save close-out")?.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await drawn();
  expect(store.get("capital.hours.a")).toMatchObject({ status: "completed", score: 3 });
  expect(document.body.textContent).toContain("Closed “Draft”");
  expect(focused()).toBe("Close out Read");
  await keyed("Undo");
  expect(store.get("capital.hours.a")).toMatchObject({ status: "planned" });
  expect(focused()).toBe("Close out Draft");
  await keyed("More for Read"); await keyed("Remove from plan");
  await key({ key: "z", ctrlKey: true });
  expect(rows()).toHaveLength(2);
  expect(document.activeElement).not.toBe(document.body);
});

it("one Undo takes back a close-out and the follow-up it put on the backlog", async () => {
  keep("a", { startTime: "10:00", intention: "Draft" });
  await open();
  await press("Close out Draft");
  const field = [...host.querySelectorAll("label")].find(l => l.textContent?.startsWith("Follow-up"))?.querySelector("input");
  await act(async () => { if (field) { field.value = "Send it"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
  await act(async () => { [...host.querySelectorAll("label")].find(l => l.textContent?.includes("Put the follow-up"))?.querySelector("input")?.click(); });
  await submit("Save close-out");
  expect([...store.keys()].filter(k => k.startsWith("capital.backlog."))).toHaveLength(1);
  await press("Undo"); await settle();
  expect([...store.keys()].filter(k => k.startsWith("capital.backlog."))).toEqual([]);
  expect(store.get("capital.hours.a")).toMatchObject({ status: "planned" });
});

it("the undo key works from the empty field that a removed hour leaves the keyboard in, not over words", async () => {
  keep("a", { startTime: "10:00", intention: "Draft" });
  await open();
  await press("More for Draft"); await press("Remove from plan");
  const field = document.getElementById("intention") as HTMLInputElement;
  field.focus(); field.value = "Half a thought";
  await key({ key: "z", ctrlKey: true });
  expect(rows()).toEqual([]);
  field.value = "";
  await key({ key: "z", ctrlKey: true });
  expect(rows()).toEqual(["10:00 AM · Draft"]);
});

it("a section opened with a key keeps the keyboard, and so does the page of an hour that is started", async () => {
  keep("a", { startTime: "10:00", intention: "Draft" });
  await open(); await drawn();
  await keyed("Start Draft");
  await drawn();
  expect(focused()).toBe("Start");
  await key({ key: "3", code: "Digit3", altKey: true });
  expect(focused()).toBe("Backlog");
  expect(document.activeElement?.getAttribute("aria-current")).toBe("page");
});

it("shows the same week again after a visit to another section", async () => {
  keep("a", { date: "2026-12-30", startTime: "10:00", intention: "Next week's plan" });
  await open();
  await press("Week"); await press("Later week");
  const title = () => host.querySelector(".week-nav h2")?.textContent;
  const before = title();
  expect(before).toContain("Next week");
  await press("Backlog"); await press("Today");
  expect(title()).toBe(before);
  await press("This week");
  expect(title()).toContain("This week");
});

it("shows categories in everyday words and saves the name Capital has always kept", async () => {
  keep("a", { startTime: "10:00", intention: "Draft", category: "Work & Domain Depth" });
  await open();
  expect(host.querySelector("article .row-main p")?.textContent).toBe("Planned · Main work");
  const select = [...host.querySelectorAll("label")].find(l => l.textContent?.startsWith("Category"))?.querySelector("select");
  await act(async () => { if (select) { select.value = "Artifact Creation"; select.dispatchEvent(new Event("change", { bubbles: true })); } });
  expect(select?.selectedOptions[0]?.textContent).toBe("Making things");
  await type("#intention", "Slides");
  await submit("Plan hour");
  expect([...store.values()].find(h => (h as { intention?: string }).intention === "Slides")).toMatchObject({ category: "Artifact Creation" });
  expect(host.textContent).not.toMatch(/Artifact Creation|Domain Depth|Opportunity Development/);
});

it("moves what a press changed: the hour that goes, the close-out that comes, and nothing when the page opens", async () => {
  keep("draft"); keep("review", { startTime: "11:00" });
  const proto = HTMLElement.prototype as unknown as { animate?: unknown };
  const moved: string[] = [];
  proto.animate = function (this: HTMLElement) { moved.push(`${this.hasAttribute("data-exit") ? `left ${this.textContent?.includes("draft") ? "draft" : ""}` : this.dataset.flipKey ?? this.tagName}`); return { cancel() {}, finish() {} }; };
  const at = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const y = [...host.querySelectorAll("section, article")].indexOf(this) * 20;
    return { left: 0, top: y, right: 100, bottom: y + 20, width: 100, height: 20, x: 0, y, toJSON: () => ({}) } as DOMRect;
  });
  try {
    await open();
    expect(moved).toEqual([]);
    await press("Close out review");
    expect(moved).toContain("close/review");
    moved.length = 0;
    await press("More for draft"); await press("Remove from plan");
    expect(moved).toContain("left draft");
    expect(moved).toContain("review");
  } finally { delete proto.animate; at.mockRestore(); }
});

const titled = (label: string) => [...host.querySelectorAll("label")].find(l => l.textContent?.startsWith(label))?.querySelector("input") ?? host.querySelector<HTMLInputElement>('.plan-form input');
const kept = () => [...store].filter(([k]) => k.startsWith("capital.backlog.")).map(([, v]) => v as { title: string; minutes: number });
const typeIn = (el: HTMLInputElement | null | undefined, value: string) => act(async () => { if (!el) throw new Error("Missing field"); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const minutes = () => host.querySelector<HTMLInputElement>('.plan-form input[type="number"]');

it("lets the minutes be emptied and typed again, and asks for them when they are missing", async () => {
  await open();
  await press("Backlog");
  await typeIn(titled("Title"), "Read the paper");
  await typeIn(minutes(), "");
  expect(minutes()?.value).toBe("");
  await submit("Add to backlog");
  expect(kept()).toEqual([]);
  expect(host.textContent).toContain("Say how many minutes.");
  expect(document.activeElement).toBe(minutes());
  await typeIn(minutes(), "45");
  expect(host.textContent).not.toContain("Say how many minutes.");
  await submit("Add to backlog");
  expect(kept()).toMatchObject([{ title: "Read the paper", minutes: 45 }]);
  await press("More for Read the paper"); await press("Edit");
  const edit = () => host.querySelector<HTMLInputElement>('article input[type="number"]');
  await typeIn(edit(), "");
  expect(edit()?.value).toBe("");
  await submit("Save");
  expect(host.querySelector("article")?.textContent).toContain("Say how many minutes.");
  await typeIn(edit(), "30"); await submit("Save");
  expect(kept()).toMatchObject([{ minutes: 30 }]);
});

it("says so when what was added is not in sight because of the search", async () => {
  await open();
  await press("Backlog");
  await typeIn(titled("Title"), "Read the paper"); await submit("Add to backlog");
  expect(document.body.textContent).not.toContain("hides it here");
  await typeIn(host.querySelector<HTMLInputElement>('input[type="search"]'), "paper");
  await typeIn(titled("Title"), "Call Priya"); await submit("Add to backlog");
  expect(rows()).toEqual(["Read the paper"]);
  expect(document.body.textContent).toContain("Added “Call Priya”. The search hides it here");
  await typeIn(titled("Title"), "Paper clips"); await submit("Add to backlog");
  expect(rows()).toHaveLength(2);
});

it("makes a change once when its button is pressed twice", async () => {
  await open();
  await press("Backlog");
  await typeIn(titled("Title"), "Read the paper");
  const form = named("Add to backlog")?.closest("form");
  await act(async () => { for (let i = 0; i < 2; i++) form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  expect(kept()).toHaveLength(1);
  // The same words later are another one.
  await typeIn(titled("Title"), "Read the paper"); await submit("Add to backlog");
  expect(kept()).toHaveLength(2);
});

it("keeps what is typed for the next one while the last one is still being saved", async () => {
  keep("old", { status: "completed" });
  await act(async () => render(<App />, host)); await settle();
  await type("#intention", "First");
  // The words for the second are written before the first is answered.
  await act(async () => { named("Plan hour")?.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); const el = document.querySelector<HTMLInputElement>("#intention"); if (el) { el.value = "Second"; el.dispatchEvent(new Event("input", { bubbles: true })); } });
  await settle();
  expect(document.querySelector<HTMLInputElement>("#intention")?.value).toBe("Second");
  await press("Backlog");
  const title = () => document.querySelector<HTMLInputElement>(".plan-form input");
  await type(".plan-form input", "Item one");
  await act(async () => { title()?.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); const el = title(); if (el) { el.value = "Item two"; el.dispatchEvent(new Event("input", { bubbles: true })); } });
  await settle();
  expect(title()?.value).toBe("Item two");
  expect([...store.values()].map(v => (v as { title?: string }).title).filter(Boolean)).toEqual(["Item one"]);
});
