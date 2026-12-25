// @vitest-environment happy-dom
// Your week in review (Labs, `labsWeekreview`) on the real App: off it leaves no trace, on it reads once, makes one note however
// often it is pressed, leaves lines out, hides until the next week, and is the only big card while it is open.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import manifest from "../manifest.json";
import { REVIEW_KEY } from "../src/core/weekreview";
import type { ActionDef } from "../src/core/types";
import type { Store } from "../src/store";
import { audience } from "../src/ui/Redacted";
import { modal, weekReview } from "../src/ui/ctx";
import { button, decl, labHost, mountLab, press, settle, type LabHost } from "./labKit";

let aud: Record<string, unknown> = {};
const heard = new Set<(e: unknown) => void>();
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return aud; }, get context() { return { workspace: "acct/ws_1" }; }, on: (event: string, fn: (e: unknown) => void) => { if (event !== "storage.changed") return () => {}; heard.add(fn); return () => heard.delete(fn); }, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...aud, surface: "dashboard" }) } };
});

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
// Friday, January 16 2026, in the week of Monday the 12th.
const at = (day: number, h = 8, m = 0) => new Date(2026, 0, day, h, m);
beforeAll(async () => { await import("../src/ui/WeekReviewCard"); await import("../src/ui/WeekAheadCard"); await import("../src/ui/WrapUpCard"); });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: at(16, 14) }); });
afterEach(() => { render(null, root); store?.dispose(); store = undefined; aud = {}; audience.value = {}; modal.value = null; heard.clear(); vi.useRealTimers(); });

const ON = { labsWeekreview: true };
const action = (id: string, appId: string): ActionDef => ({ id, appId, title: id, sideEffect: "none" });
const ALL = [action("teamboard.tasks.list.v1", "dev.mini.teamboard"), action("notes.search.v1", "dev.mini.notes"), action("notes.todos.ticked.v1", "dev.mini.notes"), action("notes.create.v1", "dev.mini.notes"), action("focus.digest.list.v1", "dev.mini.focus"), action("capital.hour.list.v1", "dev.mini.capital")];
const done = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Task ${i + 1}`, columnId: "z", due: null, updatedAt: at(14).getTime() - i }));
interface Fake { asked: { hours: unknown[]; outcomes: unknown[] }; made: { id: string; text: string }[]; trash: unknown[] }
/** Notes that keeps what it is given, and the other apps with a little in each. */
function host(over: Partial<LabHost> = {}, tasks: object[] = [...done(7), { id: "o1", title: "Order the banners", columnId: "a", due: "2026-01-16", updatedAt: 1 }]): LabHost & Fake {
  const f: Fake = { asked: { hours: [], outcomes: [] }, made: [], trash: [] };
  const h = labHost([decl("dev.mini.teamboard", "due-soon"), decl("dev.mini.notes", "todos")], {
    async actions() { return ALL; },
    readHours: async (i) => { f.asked.hours.push(i); return null; },
    readOutcomes: async (i) => { f.asked.outcomes.push(i); return { meetings: [{ event: "e1", day: "2026-01-14", title: "Launch", decided: [{ id: "d1", text: "14 March", about: "Date" }], steps: [] }] }; },
    invokePerson: async (a, i) => {
      const input = i as { text: string; id?: string };
      if (a === "notes.delete.v1") { f.trash.push(input); f.made.splice(f.made.findIndex((n) => n.id === input.id), 1); return {}; }
      const id = `n_${f.made.length + 1}`;
      f.made.push({ id, text: input.text });
      return { id, undo: { action: "notes.delete.v1", input: { id, expectedUpdatedAt: 5 } } };
    },
    ...over,
  });
  h.answers = {
    "teamboard.tasks.list.v1": { board: { columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks },
    "notes.search.v1": { notes: [] }, "notes.todos.ticked.v1": { todos: [], more: false }, "notes.list.v1": { notes: [] },
    "focus.digest.list.v1": { digests: [{ id: "f", title: "Task 1", linkedTaskId: "t0", focusedMin: 90, completedAt: at(13, 10).toISOString() }] }, "capital.hour.list.v1": { hours: [] },
  };
  const read = h.invokeRead;
  h.invokeRead = async (a, i) => {
    if (a !== "notes.get.v1") return read(a, i);
    h.reads.push({ action: a, input: i });
    const note = f.made.find((n) => n.id === (i as { id: string }).id);
    if (!note) throw new Error("No note with that id");
    return { note };
  };
  return Object.assign(h, f);
}
/** What the card asked for: the Dashboard itself looks at the agent's runs. */
const own = (h: LabHost) => h.reads.filter((r) => r.action !== "agent.runs.list.v1");
const card = () => root.querySelector('[data-testid="weekreview"]');
const says = () => card()?.querySelector(".wk-says")?.textContent;
const mount = async (h: LabHost, settings: Record<string, unknown> = ON, mem?: Map<string, unknown>, more: object = {}) => {
  const m = await mountLab(root, { host: h, settings, ...(mem ? { mem } : {}), ...more });
  store = m.store;
  await settle(); await settle();
  return m;
};
const tick = async (d: Date) => { vi.setSystemTime(d); await act(async () => { if (store) store.minute.value = d.getTime(); }); await settle(); };
const untick = async (words: string) => { const l = [...root.querySelectorAll<HTMLLabelElement>(".rv-line label")].find((x) => x.textContent?.endsWith(words)); await act(async () => { l?.querySelector("input")?.click(); }); await settle(); };

it("is declared as a switch that starts off", () => {
  expect(manifest.settings.find((x) => x.key === "labsWeekreview")).toMatchObject({ type: "boolean", default: false, title: "Labs: Your week in review" });
});

it("off: nothing shows, nothing is read or kept", async () => {
  const h = host(), m = await mount(h, {});
  expect(card()).toBeNull();
  expect(own(h)).toEqual([]);
  expect(h.asked).toEqual({ hours: [], outcomes: [] });
  expect(m.touched).not.toContain(REVIEW_KEY);
});

it("shows from Friday noon until Monday noon, and reads once, not by the minute", async () => {
  vi.setSystemTime(at(16, 11, 58));
  const h = host();
  await mount(h);
  expect(card()).toBeNull();
  expect(own(h)).toEqual([]);
  await tick(at(16, 12));
  expect(says()).toBe("You finished 7 tasks, decided 1 thing in a meeting and focused for 1 hr 30 min.");
  const reads = own(h).length;
  for (const m of [1, 2, 30]) await tick(at(16, 12, m));
  expect(own(h)).toHaveLength(reads);
  expect(h.asked).toEqual({ hours: [{ from: "2026-01-12", to: "2026-01-18" }], outcomes: [{ from: "2026-01-12", to: "2026-01-18" }] });
  await tick(at(19, 11));
  expect(card()?.textContent).toContain("Jan 12 to Jan 16");
  await tick(at(19, 12));
  expect(card()).toBeNull();
  expect(weekReview.value).toBeNull();
});

it("shows five lines a group with the rest behind one press, and a press on a line opens it", async () => {
  const h = host();
  await mount(h);
  expect(card()?.textContent).toContain("Task 5");
  expect(card()?.textContent).not.toContain("Task 6");
  await press("Show 2 more under Done");
  expect(card()?.textContent).toContain("Task 7");
  await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".rv-line .wu-line")].find((b) => b.textContent === "Task 2")?.click(); });
  expect(h.opened).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } }]);
});

it("makes one note of the ticked lines in sight, opens it, and a second press opens the same one", async () => {
  const h = host(), m = await mount(h);
  await untick("Task 2");
  expect(says()).toContain("finished 6 tasks");
  await act(async () => { button("Write it up in Notes")?.click(); button("Write it up in Notes")?.click(); });
  await settle(); await settle();
  expect(h.made).toEqual([{ id: "n_1", text: "Week of Jan 12\n\nFinished 6 tasks, decided 1 thing in a meeting and focused for 1 hr 30 min.\n\n## Done\n\n- Task 1\n- Task 3\n- Task 4\n- Task 5\n- and 2 more\n\n## Decided\n\n- Date: 14 March (Launch)\n\n## Time\n\n- Task 1 (1 hr 30 min of focus)\n\n## Still open for next week\n\n- Order the banners (due Jan 16)\n" }]);
  expect(h.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } }]);
  expect(m.mem.get(REVIEW_KEY)).toEqual({ week: "2026-01-12", hidden: false, note: "n_1", off: ["task:t1"] });
  // The card has folded to one line that leads to the note.
  expect(card()).toBeNull();
  expect(root.querySelector('[data-testid="weekreview-done"]')?.textContent).toContain("Your week is written up in Notes.");
  await press("Open the note");
  await press("Show Your week in review again");
  await press("Open the note");
  expect(h.made).toHaveLength(1);
  expect(h.opened).toHaveLength(3);
});

it("finds the note another window made, and does not write over it", async () => {
  const h = host(), m = await mount(h);
  h.made.push({ id: "n_9", text: "Week of Jan 12, edited" });
  m.mem.set(REVIEW_KEY, { week: "2026-01-12", note: "n_9" });
  await press("Write it up in Notes");
  expect(h.made).toEqual([{ id: "n_9", text: "Week of Jan 12, edited" }]);
  expect(h.opened.at(-1)).toMatchObject({ params: { noteId: "n_9" } });
});

it("Undo puts the note in Trash and the card is back; a note that is gone is said, not made again unasked", async () => {
  const h = host();
  await mount(h);
  await press("Write it up in Notes");
  await press("Undo");
  expect(h.trash).toEqual([{ id: "n_1", expectedUpdatedAt: 5 }]);
  expect(card()).not.toBeNull();
  await press("Write it up in Notes");
  h.made.length = 0;
  await press("Open the note");
  expect(root.textContent).toContain("That note is not in Notes any more. You can write your week up again.");
  expect(h.made).toHaveLength(0);
  expect(button("Write it up in Notes")).toBeDefined();
});

it("says so when Notes refuses, and keeps nothing", async () => {
  const h = host({ invokePerson: async () => { throw new Error("Notes is full"); } }), m = await mount(h);
  await press("Write it up in Notes");
  expect(root.textContent).toContain("Couldn't make the note: Notes is full");
  expect(m.mem.get(REVIEW_KEY)).toBeUndefined();
  expect(card()).not.toBeNull();
});

it("without Notes there is only Copy, which holds the same without marks", async () => {
  const wrote: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { wrote.push(t); } } });
  await mount(host({ async actions() { return ALL.filter((a) => a.appId === "dev.mini.teamboard"); }, readOutcomes: async () => null }));
  expect(button("Write it up in Notes")).toBeUndefined();
  await press("Copy your week");
  expect(wrote).toEqual(["Week of Jan 12\n\nFinished 7 tasks.\n\nDone\n- Task 1\n- Task 2\n- Task 3\n- Task 4\n- Task 5\n- and 2 more\n\nStill open for next week\n- Order the banners (due Jan 16)"]);
  // An app that is not here is not spoken of.
  expect(card()?.textContent).not.toMatch(/could not be read|Focus|Capital|Schedule/);
});

it("an app that refuses leaves out only its part, in one calm line", async () => {
  const h = host();
  h.answers["teamboard.tasks.list.v1"] = new Error("no");
  await mount(h);
  expect(says()).toBe("You decided 1 thing in a meeting and focused for 1 hr 30 min.");
  expect(card()?.textContent).toContain("Board could not be read, so its part is missing.");
});

it("asks a team's board only for the person's own tasks", async () => {
  const h = host();
  await mountLab(root, { host: h, settings: ON, workspace: () => "acct/ws_1" }).then((m) => { store = m.store; });
  expect(h.reads.find((r) => r.action === "teamboard.tasks.list.v1")?.input).toEqual({ limit: 500 });
  Object.assign(store ?? {}, { orgWorkspace: () => true });
  await act(async () => { store?.setHidden("t", true); });
  vi.setSystemTime(at(16, 15));
  await act(async () => { store?.setHidden("t", false); });
  await settle();
  expect(h.reads.filter((r) => r.action === "teamboard.tasks.list.v1").at(-1)?.input).toEqual({ limit: 500, assignee: "me" });
});

it("hides until the next week, with Undo, and comes back from the menu", async () => {
  const m = await mount(host());
  await press("Hide until next week");
  expect(card()).toBeNull();
  expect(m.mem.get(REVIEW_KEY)).toMatchObject({ week: "2026-01-12", hidden: true });
  await press("Undo");
  expect(card()).not.toBeNull();
  await press("Hide until next week");
  await press("Edit");
  await press("More");
  await press("Show Your week in review");
  await press("Done");
  expect(card()).not.toBeNull();
  await press("Hide until next week");
  await tick(at(23, 13));
  expect(card()).not.toBeNull();
});

it("is the one big card: the others wait behind a button each, and asking for one folds this", async () => {
  vi.setSystemTime(at(16, 17));
  await mount(host(), { ...ON, labsWeekahead: true, labsWrapup: true });
  const big = () => ["weekreview", "wrapup", "weekahead"].filter((id) => root.querySelector(`[data-testid="${id}"]`));
  expect(big()).toEqual(["weekreview"]);
  await press("Wrap up the day");
  expect(big()).toEqual(["wrapup"]);
  await press("Show Your week in review");
  expect(big()).toEqual(["weekreview"]);
  await press("Write it up in Notes");
  expect(big()).toEqual(["wrapup"]);
});

it("leads to The week ahead, and gives way to it once hidden", async () => {
  await mount(host(), { ...ON, labsWeekahead: true });
  await press("Show The week ahead");
  expect(card()).toBeNull();
  expect(root.querySelector('[data-testid="weekahead"]')).not.toBeNull();
  await press("Show Your week in review");
  expect(root.querySelector('[data-testid="weekahead"]')).toBeNull();
  await press(/^Hide until next week$/);
  expect(root.querySelector('[data-testid="weekahead"]')).not.toBeNull();
});

it("with nothing recorded it is one line that holds nothing back, and says nothing while presenting", async () => {
  const h = host({ readOutcomes: async () => ({ meetings: [] }) }, []);
  h.answers["focus.digest.list.v1"] = { digests: [] };
  await mount(h, { ...ON, labsWeekahead: true });
  expect(card()).toBeNull();
  expect(root.querySelector('[data-testid="weekreview-none"]')?.textContent).toBe("Your week in review: nothing is recorded for this week yet.");
  expect(root.querySelector('[data-testid="weekahead"]')).not.toBeNull();
  await act(async () => { aud = { presenting: true }; audience.value = { presenting: true }; });
  await settle();
  expect(root.querySelector('[data-testid="weekreview-none"]')).toBeNull();
});
