// @vitest-environment happy-dom
// Looking back on a week from the offer on Today to the review read back, over the real worker and a store in memory.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ store: new Map<string, unknown>(), fail: "", titles: [] as string[] }));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  const { store } = mocks;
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
    context: { workspace: "local:one" }, settings: {}, on: () => () => {}, ui: { setTitle: (t: string) => { mocks.titles.push(t); } }, activeInterval: () => () => {}, intents: { send: async () => ({ ok: true }) },
    call: async (name: string, input: object) => { if (mocks.fail && name.includes(mocks.fail)) throw new Error("The storage is full."); return actions[name]?.(input, ctx); },
  } };
});
import { App } from "../src/App";

const { store } = mocks;
const host = document.body.appendChild(document.createElement("div"));
const plain = (text: string | null | undefined) => (text ?? "").replace(/[\u00a0\u2009\u202f]/g, " ");
const settle = (ms = 40) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const all = () => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=radio]")];
const named = (text: string) => all().find(b => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(text));
const press = async (text: string) => { const b = named(text); if (!b) throw new Error(`Missing ${text}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const key = async (k: string, over: object = {}, on: EventTarget = window) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...over })); }); await settle(); };
const boxes = () => [...host.querySelectorAll<HTMLTextAreaElement>(".rv textarea")];
const write = (i: number, value: string) => act(async () => { const el = boxes()[i]; if (!el) throw new Error("No box"); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const row = (name: string) => [...host.querySelectorAll<HTMLElement>(".rv-row")].find(r => r.textContent?.includes(name));
const pick = async (name: string, to: string) => { const b = [...(row(name)?.querySelectorAll<HTMLElement>("[role=radio]") ?? [])].find(x => x.textContent === to); if (!b) throw new Error(`Missing ${to}`); await act(async () => b.click()); await settle(); };
const said = () => plain(host.textContent);
const keep = (id: string, date: string, over: object = {}) => store.set(`capital.hours.${id}`, { id, intention: id, date, startTime: "09:00", category: "Learning", workMode: "human", status: "planned", updatedAt: "2026-12-01T08:00:00.000Z", ...over });
const REVIEW = "capital.reviews.2026-12-21";
const open = async () => { await act(async () => render(<App />, host)); await settle(); };

// Saturday, Dec 26: the week from Monday, Dec 21 is nearly over.
beforeEach(() => {
  store.clear(); mocks.fail = ""; mocks.titles.length = 0; localStorage.clear();
  vi.stubGlobal("miniHome", { country: "GB", dates: "en-US", numbers: "en-US", first: 1, off: [6, 7] });
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 26, 10, 20));
  keep("Demo", "2026-12-22", { status: "completed", score: 5, output: "Demo shown" });
  keep("Draft", "2026-12-23"); keep("Call", "2026-12-24");
});
afterEach(() => { render(null, host); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("goes from the quiet offer to a finished review, moves what was chosen, and one Undo takes all of it back", async () => {
  await open();
  expect(said()).toContain("This week: 1 hour closed, 2 still open.");
  await press("Review the week");
  expect(mocks.titles.at(-1)).toBe("Week review");
  expect(said()).toContain("1 hour closed so far, 2 still open");
  expect(document.activeElement?.textContent).toBe("Back to Today");
  await press("+Demo shown");
  expect(boxes()[0]?.value).toBe("Demo shown");
  await write(2, "Start earlier");
  await pick("Draft", "Next week"); await pick("Call", "Backlog");
  expect(plain(row("Draft")?.textContent)).toContain("Goes to Wed, Dec 30 at 9:00 AM");
  expect(store.get("capital.hours.Draft")).toMatchObject({ date: "2026-12-23" });
  await press("Finish review and move 2 hours");
  expect(store.get("capital.hours.Draft")).toMatchObject({ date: "2026-12-30", startTime: "09:00" });
  expect(store.has("capital.hours.Call")).toBe(false);
  expect([...store.values()].some(v => (v as { title?: string }).title === "Call")).toBe(true);
  expect(store.get(REVIEW)).toMatchObject({ well: "Demo shown", change: "Start earlier", carried: [{ title: "Draft", to: "week" }, { title: "Call", to: "backlog" }] });
  expect(boxes()).toHaveLength(0);
  expect(said()).toContain("Carried over");
  expect(plain(document.body.textContent)).toContain("Moved 1 hour to next week and 1 to the backlog");
  await press("Undo");
  expect(store.get("capital.hours.Draft")).toMatchObject({ date: "2026-12-23" });
  expect(store.has("capital.hours.Call")).toBe(true);
  expect(store.get(REVIEW)).toMatchObject({ well: "Demo shown", finishedAt: "" });
  expect([...store.keys()].filter(k => k.startsWith("capital.backlog."))).toEqual([]);
  expect(boxes()[0]?.value).toBe("Demo shown");
});

it("keeps a draft and its choices when the page is left, and says so on Today", async () => {
  await open();
  await press("Review the week");
  await write(0, "Half a thought"); await pick("Draft", "Backlog");
  await press("Back to Today");
  expect(store.get(REVIEW)).toMatchObject({ well: "Half a thought", finishedAt: "" });
  expect(said()).toContain("Your review of Dec 21 – 27 is not finished.");
  await press("Continue");
  expect(boxes()[0]?.value).toBe("Half a thought");
  expect(named("Finish review")?.textContent).toBe("Finish review and move 1 hour");
  // And in a new window.
  render(null, host); await open(); await press("Continue");
  expect(boxes()[0]?.value).toBe("Half a thought");
});

it("keeps the words on the page when they cannot be saved, and finishes nothing until they are", async () => {
  await open(); await press("Review the week");
  mocks.fail = "review.save";
  await write(0, "Precious");
  await press("Finish review");
  expect(said()).toContain("This could not be saved. The storage is full. Your words are still here.");
  expect(store.has(REVIEW)).toBe(false);
  await press("Back to Today"); await press("Review the week");
  expect(boxes()[0]?.value).toBe("Precious");
  mocks.fail = "";
  await press("Try again");
  expect(store.get(REVIEW)).toMatchObject({ well: "Precious" });
  expect(said()).not.toContain("could not be saved");
});

it("is not offered again once the person says no", async () => {
  await open();
  await press("Not for this week");
  expect(named("Review the week")).toBeUndefined();
  render(null, host); await open();
  expect(named("Review the week")).toBeUndefined();
  // It can still be opened with the keyboard.
  await key("r", { code: "KeyR", altKey: true });
  expect(host.querySelector(".rv")).not.toBeNull();
});

it("reads back week by week, opens an earlier one, and changes and deletes it", async () => {
  store.set("capital.reviews.2026-12-14", { id: "2026-12-14", well: "Calm week", blocked: "", change: "Fewer calls", carried: [], finishedAt: "2026-12-20T10:00:00.000Z", updatedAt: "2026-12-20T10:00:00.000Z" });
  await open(); await press("Review the week");
  expect(said()).toContain("Last time you wanted to changeFewer calls");
  expect(named("Later week")?.hasAttribute("disabled")).toBe(true);
  await key("ArrowLeft");
  expect(said()).toContain("Last week");
  expect(said()).toContain("Calm week");
  await press("Edit");
  await write(0, "Calm and short"); await press("Done");
  expect(store.get("capital.reviews.2026-12-14")).toMatchObject({ well: "Calm and short", finishedAt: "2026-12-20T10:00:00.000Z" });
  await press("More for this review"); await press("Delete this review");
  expect(store.has("capital.reviews.2026-12-14")).toBe(false);
  await press("Undo");
  expect(store.get("capital.reviews.2026-12-14")).toMatchObject({ well: "Calm and short" });
  await key("Escape");
  expect(host.querySelector(".rv")).toBeNull();
  await press("History & backup");
  expect(host.querySelector(".rv-list")?.textContent).toContain("Fewer calls");
  await press("Dec 14");
  expect(said()).toContain("Calm and short");
});

it("copies the review as text, and says when it cannot", async () => {
  const writeText = vi.fn(async (_: string) => {});
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as unknown as Clipboard);
  await open(); await press("Review the week"); await write(1, "Meetings");
  await press("Copy as text");
  expect(plain(writeText.mock.calls[0]?.[0])).toContain("What got in the way?\nMeetings");
  expect(named("Copied")).toBeDefined();
  writeText.mockRejectedValueOnce(new Error("no"));
  await settle(1600); await press("Copy as text");
  expect(said()).toContain("Copying was not possible here.");
});

it("shows an empty week plainly, finishes with the keyboard, and can try again when reviews cannot be read", async () => {
  mocks.fail = "review.list";
  await open(); await key("r", { code: "KeyR", altKey: true });
  expect(said()).toContain("Your reviews could not be read. The storage is full.");
  mocks.fail = "";
  await press("Try again");
  await key("ArrowLeft"); await key("ArrowLeft");
  expect(said()).toContain("Nothing planned or closed");
  expect(named("Copy as text")).toBeUndefined();
  await write(0, "A holiday");
  await key("Enter", { ctrlKey: true }, boxes()[0]);
  expect(store.get("capital.reviews.2026-12-07")).toMatchObject({ well: "A holiday" });
  expect(boxes()).toHaveLength(0);
});

it("lights the hours of a category, and closes one that happened after all", async () => {
  keep("Ship", "2026-12-21", { status: "completed", category: "Artifact Creation" });
  await open(); await press("Review the week");
  await press("Making things");
  expect(host.querySelectorAll(".rv-days .is-faded")).toHaveLength(3);
  await press("More for Draft"); await press("Happened as planned");
  expect(store.get("capital.hours.Draft")).toMatchObject({ status: "completed" });
  expect(row("Draft")).toBeUndefined();
  expect(said()).toContain("3 hours closed so far, 1 still open");
});

it("an hour of a backlog item goes back to it, and the item is there once", async () => {
  const item = { id: "b1", title: "Call", category: "Learning", energy: "High", minutes: 60, status: "open", due: "2027-01-08", updatedAt: "2026-12-01T08:00:00.000Z" };
  store.set("capital.backlog.b1", item); store.set("capital.backlog.b2", { ...item, id: "b2", title: "Draft", status: "completed" });
  keep("Call", "2026-12-24", { backlogId: "b1" }); keep("Draft", "2026-12-23", { backlogId: "b2" });
  await open(); await press("Review the week"); await pick("Call", "Backlog"); await pick("Draft", "Backlog");
  await press("Finish review and move 2 hours");
  expect([store.has("capital.hours.Call"), store.has("capital.hours.Draft")]).toEqual([false, false]);
  // The item of the other is done, so that hour gets a new one.
  expect([...store].filter(([k]) => k.startsWith("capital.backlog.")).map(([, v]) => { const b = v as { title: string; status: string }; return `${b.title} ${b.status}`; }).sort()).toEqual(["Call open", "Draft completed", "Draft open"]);
  expect(store.get(REVIEW)).toMatchObject({ carried: [{ title: "Draft", to: "backlog" }, { title: "Call", to: "backlog" }] });
});
