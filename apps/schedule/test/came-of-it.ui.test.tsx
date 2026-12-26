// @vitest-environment happy-dom
// What came of a meeting, in the whole app: an outcome under its point, decisions and next steps, a task on the Board, and the
// calm summary afterwards.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asha, ben, button, buttons, click, field, lab, me, need, openFolds, press, root, row, setUp, tearDown, type } from "./labsHarness";

vi.mock("@mini/sdk", async (load) => (await import("./labsHarness")).sdkMock(await load<object>()));
vi.mock("@mini/kit", async (load) => (await import("./labsHarness")).kitMock(await load<object>()));
import { App } from "../src/App";
import { outcomeId, stepId, taskId, type Outcome, type Step } from "../src/cameOfIt";
import type { Person, ScheduleEvent } from "../src/model";
import { pointId, tickId, type Point } from "../src/talk";

// Wednesday 7 February 2024; Planning runs from twelve to two.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const key = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const pid = (n: number, who: Person = me) => pointId(key(n), who.id), sid = (n: number, who: Person = me) => stepId(key(n), who.id);
const place = { event: "a", start: on(7, 12), of: on(7, 12) };
const point = (n: number, o: Partial<Point> = {}, who: Person = me) => ({ id: pid(n, who), seq: n, by: who.id, value: { text: `Point ${n}`, ...place, at: n * 1000, name: who.name, ...o } });
const tick = (n: number, who: Person = me) => ({ id: tickId(pid(n, who)), seq: 1, by: who.id, value: { done: true } });
const outcome = (n: number, o: Partial<Outcome> = {}, who: Person = me) => ({ id: outcomeId(pid(n), place.start), seq: 50 + n, by: who.id, value: { text: `Outcome ${n}`, ...place, at: n * 1000, name: who.name, about: `Point ${n}`, ...o } });
const step = (n: number, o: Partial<Step> = {}, who: Person = me) => ({ id: sid(n, who), seq: 70 + n, by: who.id, value: { text: `Step ${n}`, ...place, at: n * 1000, name: who.name, who: { id: who.id, name: who.name }, ...o } });
const planning = (o: Partial<ScheduleEvent> = {}) => row("a", { title: "Planning", host: asha, attendees: [me, ben], start: on(7, 12), end: on(7, 14), ...o });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const start = async () => { await act(async () => render(<App />, root)); await vi.waitFor(() => expect(button("Week")).toBeTruthy()); await settle(); };
const openEvent = async (title = "Planning") => { await click([...root.querySelectorAll<HTMLElement>(".ev")].find((e) => e.querySelector(".t")?.textContent === title)?.querySelector<HTMLElement>(".ev-body"), "the event"); await settle(); await openFolds(); };
const talk = () => need(document.querySelector<HTMLElement>(".talk"), "the section");
const texts = () => buttons(talk()).map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
const flat = (el: Element) => el.textContent?.replace(/\s+/g, " ").trim();
const came = () => [...talk().querySelectorAll(".talk-came")].map(flat);
const steps = () => [...talk().querySelectorAll(".talk-step-words")].map(flat);
const said = () => talk().querySelector('[role="status"]')?.textContent;
const line = () => need(document.querySelector<HTMLInputElement>('.talk [aria-label="What came of it"]'), "the line");
const next = () => need(document.querySelector<HTMLInputElement>('.talk [aria-label="What happens next"]'), "the next step");
const fill = (el: HTMLInputElement, text: string) => act(async () => { el.focus(); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
const keyDown = async (k: string) => {
  await act(async () => { need(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)); });
};
const menu = async (label: string, item?: string) => {
  const more = need(button(label, talk()), label);
  await act(async () => more.focus());
  await click(more, label);
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')], words = items.map((m) => m.querySelector(".t")?.textContent);
  if (item) await click(items[words.indexOf(item)], item);
  return words;
};
const theirs = (ops: Parameters<typeof lab.talk.write>[0], by = ben.id) => act(async () => lab.talk.write(ops, by));
const kept = (id: string) => lab.talk.rows.find((r) => r.id === id)?.value as Record<string, unknown> | undefined;
const board = () => { lab.actions = [{ id: "teamboard.task.create.v1" }]; };

beforeEach(() => { setUp(on(7, 13)); lab.shared.rows = [planning()]; });
afterEach(tearDown);

describe("while the meeting runs", () => {
  it("shows nothing of it before the start", async () => {
    vi.setSystemTime(on(7, 9));
    lab.talk.rows = [point(1), tick(1)];
    await start();
    await openEvent();
    expect(texts()).toEqual(["More for “Point 1”", "Add a point"]);
    expect(await menu("More for “Point 1”")).not.toContain("Write what came of it");
  });

  it("keeps what a point came to in one line, and that ticks the point off", async () => {
    lab.talk.rows = [point(1), point(2)];
    await start();
    await openEvent();
    // One question at a time.
    expect(texts().filter((t) => t?.startsWith("What came of"))).toEqual(["What came of “Point 1”?"]);
    await press("What came of “Point 1”?");
    expect(document.activeElement).toBe(line());
    await fill(line(), "  Ship on   Monday ");
    await keyDown("Enter");
    expect(came()).toEqual(["What came of it: Ship on Monday · You"]);
    expect(kept(outcomeId(pid(1), place.start))).toMatchObject({ text: "Ship on Monday", about: "Point 1", ...place, name: "Rico" });
    expect(kept(tickId(pid(1)))).toEqual({ done: true });
    expect(said()).toBe("Written down.");
    expect(document.activeElement).toBe(talk().querySelector('input[type="checkbox"]'));
    // The question goes on to the next one, and follows what is ticked off.
    expect(texts()).toContain("What came of “Point 2”?");
    expect(talk().querySelector("h3")?.textContent).toBe("What to talk about");
    expect(lab.shared.update).not.toHaveBeenCalled();
  });

  it("asks under the point that was ticked off last", async () => {
    lab.talk.rows = [point(1), point(2), point(3)];
    await start();
    await openEvent();
    await click(talk().querySelectorAll<HTMLElement>('input[type="checkbox"]')[1], "point 2");
    expect(texts().filter((t) => t?.startsWith("What came of"))).toEqual(["What came of “Point 2”?"]);
  });

  it("leaves with Escape and writes nothing, and the dialog stays", async () => {
    lab.talk.rows = [point(1)];
    await start();
    await openEvent();
    await press("What came of “Point 1”?");
    await keyDown("Escape");
    expect(came()).toEqual([]);
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    expect(lab.talk.batch).not.toHaveBeenCalled();
  });

  it("never writes over somebody else's words unseen, and keeps yours", async () => {
    lab.talk.rows = [point(1)];
    await start();
    await openEvent();
    await press("What came of “Point 1”?");
    await fill(line(), "On Monday");
    await theirs([{ op: "set", id: outcomeId(pid(1), place.start), value: { text: "On Friday", ...place, at: 5, name: "Ben", about: "Point 1" } }] as never);
    await keyDown("Enter");
    expect(kept(outcomeId(pid(1), place.start))?.text).toBe("On Friday");
    expect(talk().textContent).toContain("Ben wrote “On Friday” there a moment ago.");
    expect(line().value).toBe("On Monday");
    expect(document.activeElement).toBe(line());
    await keyDown("Enter");
    expect(came()).toEqual(["What came of it: On Monday · You"]);
  });

  it("keeps the words when they were not saved, and says why", async () => {
    lab.talk.rows = [point(1)];
    await start();
    await openEvent();
    await press("What came of “Point 1”?");
    await fill(line(), "On Monday");
    lab.talk.batch.mockRejectedValueOnce(new Error("The Portal did not answer."));
    await keyDown("Enter");
    expect(talk().textContent).toContain("That was not saved. The Portal did not answer.");
    expect(line().value).toBe("On Monday");
    await keyDown("Enter");
    expect(came()).toEqual(["What came of it: On Monday · You"]);
  });

  it("keeps what is being written when somebody removes what it is about", async () => {
    lab.talk.rows = [point(1, {}, ben), point(2)];
    await start();
    await openEvent();
    await press("What came of “Point 1”?");
    await fill(line(), "On Mon");
    await theirs([{ op: "del", id: pid(1, ben) }]);
    // As a decision of its own, still open to be finished.
    expect(line().value).toBe("On Mon");
    expect(document.activeElement).toBe(line());
    expect(talk().textContent).toContain("was removed");
    await fill(line(), "On Monday");
    await keyDown("Enter");
    expect(lab.talk.rows.map((r) => (r.value as { text?: string }).text)).toContain("On Monday");

    const field = () => document.querySelector<HTMLInputElement>('.talk [aria-label="Your point"]');
    await menu("More for “Point 2”", "Edit");
    await fill(need(field(), "the point"), "My better words");
    await theirs([{ op: "del", id: pid(2) }]);
    expect(document.querySelector<HTMLTextAreaElement>(".talk textarea")?.value).toBe("My better words");
  });

  it("keeps a next step that is being changed when somebody removes it", async () => {
    lab.talk.rows = [step(1)];
    await start();
    await openEvent();
    await menu("More for “Step 1”", "Edit");
    await fill(next(), "Call the printer today");
    await theirs([{ op: "del", id: sid(1) }]);
    expect(next().value).toBe("Call the printer today");
    expect(document.activeElement).toBe(next());
    await keyDown("Enter");
    expect(steps()[0]).toContain("Call the printer today");
  });

  it("takes an outcome away, and back", async () => {
    lab.talk.rows = [point(1), tick(1), outcome(1, {}, ben)];
    await start();
    await openEvent();
    expect(came()).toEqual(["What came of it: Outcome 1 · Ben"]);
    await menu("More for “Point 1”", "Remove what came of it");
    expect(came()).toEqual([]);
    await press("Undo");
    // Written again by whoever took it away: the line says whose it is now.
    expect(came()).toHaveLength(1);
    await menu("More for “Point 1”", "Change what came of it");
    expect(line().value).toBe("Outcome 1");
    await fill(line(), "Better");
    await keyDown("Enter");
    expect(came()).toEqual(["What came of it: Better · You"]);
  });

  it("a removed point takes its outcome with it, and Undo brings both back", async () => {
    lab.talk.rows = [point(1), tick(1), outcome(1), point(2)];
    await start();
    await openEvent();
    await menu("More for “Point 1”", "Remove");
    expect(talk().textContent).not.toContain("Outcome 1");
    await press("Undo");
    expect(came()).toEqual(["What came of it: Outcome 1 · You"]);
  });

  it("says what someone else wrote while it is open", async () => {
    lab.talk.rows = [point(1)];
    await start();
    await openEvent();
    await theirs([{ op: "set", id: sid(4, ben), value: step(4, { who: { id: me.id, name: me.name } }, ben).value }] as never);
    expect(steps()).toEqual(["Step 4 · You"]);
    expect(said()).toBe("Ben added a next step for you: “Step 4”.");
  });
});

describe("next steps", () => {
  it("are written with the keyboard, each with who does it and by when", async () => {
    lab.talk.rows = [point(1)];
    await start();
    await openEvent();
    await press("Add a next step");
    expect(document.activeElement).toBe(next());
    const who = need(talk().querySelector<HTMLSelectElement>("select"), "who");
    expect([...who.options].map((o) => o.textContent)).toEqual(["You", "Asha", "Ben"]);
    await act(async () => { who.value = ben.id; who.dispatchEvent(new Event("input", { bubbles: true })); who.dispatchEvent(new Event("change", { bubbles: true })); });
    await type("By (optional)", "2024-02-09");
    await fill(next(), "Send the notes");
    await keyDown("Enter");
    expect(steps()).toEqual(["Send the notes · Ben, by Fri, Feb 9"]);
    const made = lab.talk.rows.find((r) => r.id.startsWith("s~"));
    expect(made?.value).toEqual({ ...place, text: "Send the notes", who: { id: ben.id, name: "Ben" }, due: "2024-02-09", at: expect.any(Number), name: "Rico" });
    // Ready for the next one.
    expect(next().value).toBe("");
    expect(document.activeElement).toBe(next());
    await fill(next(), "Half a");
    await keyDown("Escape");
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Add a next step");
    await press("Add a next step");
    expect(next().value).toBe("Half a");
  });

  it("are their author's to change; the host may take one away", async () => {
    lab.shared.rows = [planning({ host: me, attendees: [ben] })];
    lab.talk.rows = [step(1), step(2, {}, ben)];
    await start();
    await openEvent();
    expect(await menu("More for “Step 2”")).toEqual(["Remove for everyone"]);
    await keyDown("Escape");
    await menu("More for “Step 1”", "Edit");
    expect(next().value).toBe("Step 1");
    await fill(next(), "Step one");
    await press("Save");
    expect(steps()).toEqual(["Step one · You", "Step 2 · Ben"]);
    await menu("More for “Step one”", "Remove");
    expect(steps()).toEqual(["Step 2 · Ben"]);
    await press("Undo");
    expect(steps()).toHaveLength(2);
  });

  it("stay in the form when they were not added", async () => {
    await start();
    await openEvent();
    await press("Add a next step");
    await fill(next(), "Call Dana");
    lab.talk.batch.mockRejectedValueOnce(new Error("No answer."));
    await press("Add");
    expect(next().value).toBe("Call Dana");
    expect(talk().textContent).toContain("The next step was not added. No answer.");
    await press("Add");
    expect(steps()).toEqual(["Call Dana · You"]);
  });
});

describe("a task on the Board", () => {
  it("is offered only where there is a Board", async () => {
    lab.talk.rows = [step(1)];
    await start();
    await openEvent();
    expect(talk().textContent).not.toContain("Make it a task");
  });

  it("is made with who does it and by when, once, and then opens there", async () => {
    board();
    lab.talk.rows = [step(1, { who: { id: ben.id, name: "Ben" }, due: "2024-02-09" })];
    lab.call.mockResolvedValue({ task: { id: "t1" } });
    await start();
    await openEvent();
    const make = need(button("Make “Step 1” a task"), "the button");
    await act(async () => { make.click(); make.click(); await new Promise((r) => setTimeout(r, 0)); });
    await settle();
    const made = lab.call.mock.calls.filter(([a]) => a === "teamboard.task.create.v1");
    expect(made).toEqual([["teamboard.task.create.v1", { title: "Step 1", notes: "From “Planning”, Wed, Feb 7.", assignee: `user:${ben.id}`, due: "2024-02-09" }]]);
    expect(kept(taskId(sid(1)))).toEqual({ state: "made", task: "t1", name: "Rico" });
    expect(said()).toBe("“Step 1” is on the Board.");
    await press("On the Board. Open “Step 1”");
    expect(lab.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
    expect(await menu("More for “Step 1”")).toEqual(["Remove"]);
  });

  it("says how the task stands, for everyone who has the meeting open, and strikes the step through once it is finished there", async () => {
    let column = "Doing", asked = 0, answers = true;
    lab.talk.rows = [step(1, { who: { id: ben.id, name: "Ben" }, due: "2024-02-09" }), step(2), { id: taskId(sid(1)), seq: 90, by: ben.id, value: { state: "made", task: "t1", name: "Ben" } } as never];
    lab.call.mockImplementation(async (action) => {
      if (action !== "teamboard.tasks.list.v1") return {};
      asked++;
      if (!answers) throw new Error("No answer.");
      return { board: { columns: [{ id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Step 1", column, columnId: column.toLowerCase(), due: "2024-02-12" }] };
    });
    await start();
    expect(asked).toBe(0);
    await openEvent();
    expect(button("On the Board: Doing. Open “Step 1”")?.textContent).toBe("On the Board: Doing");
    expect(steps()).toEqual(["Step 1 · Ben, by Mon, Feb 12", "Step 2 · You"]);
    // Asked again when the event is opened again; a Board that does not answer changes nothing.
    await keyDown("Escape");
    answers = false;
    await openEvent();
    expect(asked).toBe(2);
    expect(button("On the Board: Doing. Open “Step 1”")).toBeTruthy();
    await keyDown("Escape");
    answers = true; column = "Done";
    await openEvent();
    expect(button("Done on the Board. Open “Step 1”")).toBeTruthy();
    expect(talk().querySelectorAll(".talk-step-words.done")).toHaveLength(1);
    expect(kept(`d${sid(1).slice(1)}`)).toBeUndefined();
  });

  it("says why when the Board does not take it, and can be tried again", async () => {
    board();
    lab.talk.rows = [step(1)];
    lab.call.mockRejectedValue(new Error("This board is closed."));
    await start();
    await openEvent();
    await press("Make “Step 1” a task");
    await settle();
    expect(talk().textContent).toContain("No task was made. This board is closed.");
    expect(button("Make “Step 1” a task")).toBeTruthy();
    expect(kept(taskId(sid(1)))).toBeUndefined();
  });

  it("is not offered while somebody else is making it", async () => {
    board();
    lab.talk.rows = [step(1), { id: taskId(sid(1)), seq: 90, by: ben.id, value: { state: "making", name: "Ben" }, at: on(7, 13) } as never];
    await start();
    await openEvent();
    expect(talk().textContent).toContain("Ben is making this a task.");
    expect(button("Make “Step 1” a task")).toBeUndefined();
  });
});

describe("afterwards", () => {
  beforeEach(() => {
    vi.setSystemTime(on(7, 16));
    lab.talk.rows = [point(1), tick(1), outcome(1), point(2), outcome(8, { about: undefined } as never), step(1, { who: { id: ben.id, name: "Ben" } })]
      .map((r) => ({ ...r, value: JSON.parse(JSON.stringify(r.value)) }));
  });

  it("opens on what the meeting left, with the other points one press away", async () => {
    await start();
    await openEvent();
    expect(talk().querySelector("h3")?.textContent).toBe("What came of it");
    expect(came()).toEqual(["What came of it: Outcome 1 · You", "What came of it: Outcome 8 · You"]);
    expect(steps()).toEqual(["Step 1 · Ben"]);
    expect(talk().textContent).not.toContain("Point 2");
    expect(texts()).not.toContain("Add a point");
    await press("Show 1 more point");
    expect(talk().textContent).toContain("Point 2");
    expect(document.activeElement).toBe(talk().querySelectorAll('input[type="checkbox"]')[1]);
  });

  it("copies all of it as plain text", async () => {
    const writeText = vi.fn(async (_: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      await start();
      await openEvent();
      await press("Copy as text");
      await settle();
      expect(writeText).toHaveBeenCalledWith("Planning\nWed, Feb 7\n\nWhat came of it\n- Point 1\n  Outcome 1\n- Outcome 8\n\nNext steps\n- Step 1 (Ben)\n\nStill open\n- Point 2");
      expect(said()).toBe("Copied.");
    } finally { delete (navigator as { clipboard?: unknown }).clipboard; }
  });

  it("takes a decision that no point was about", async () => {
    lab.talk.rows = [];
    await start();
    await openEvent();
    expect(texts()).toEqual(["Add a decision", "Add a next step"]);
    await press("Add a decision");
    await fill(line(), "Meet every other week");
    await keyDown("Enter");
    expect(came()).toEqual(["What came of it: Meet every other week · You"]);
    await menu("More for “Meet every other week”", "Remove it");
    expect(came()).toEqual([]);
    await press("Undo");
    expect(came()).toHaveLength(1);
  });

  it("is there to read for someone who may only view, with nothing to change", async () => {
    board();
    lab.shared.readOnly = true;
    lab.talk.readOnly = true;
    await start();
    await openEvent();
    expect(came()).toHaveLength(2);
    expect(steps()).toHaveLength(1);
    expect(texts()).toEqual(["Show 1 more point", "Copy as text"]);
    expect(talk().querySelectorAll("input, select, textarea")).toHaveLength(0);
  });

  it("leaves out what makes no sense, and shows long words whole", async () => {
    const long = "Donaudampfschifffahrtsgesellschaft".repeat(5);
    lab.talk.rows = [outcome(1, { text: long }), { ...step(2), value: { text: 4 } } as never, { ...step(3, {}, ben), by: me.id }];
    await start();
    await openEvent();
    expect(came()[0]).toContain(long);
    expect(steps()).toEqual([]);
  });
});

describe("where it does not belong", () => {
  it("is not in a workspace of one's own", async () => {
    Object.assign(lab.shared.scope, { kind: "personal" });
    await start();
    await openEvent();
    expect(document.querySelector(".talk")).toBeNull();
  });
  it("is not on an Only me event", async () => {
    lab.shared.rows = [];
    lab.mine.rows = [row("m", { title: "Mine", start: on(7, 12), end: on(7, 14) })];
    await start();
    await openEvent("Mine");
    expect(document.querySelector(".talk")).toBeNull();
    expect(lab.sharedItems.filter(Boolean)).toEqual([]);
  });
});

describe("the open event, for the team", () => {
  const ask = (k: string) => act(async () => { need(lab.onShared, "the listener")(k); await new Promise((r) => setTimeout(r, 0)); });
  const dialog = () => document.querySelector('[role="dialog"]');
  const last = () => lab.sharedItems.at(-1) ?? null;
  beforeEach(() => { lab.shared.rows = [planning(), row("w", { title: "Standup", start: on(1, 10), end: on(1, 10, 15), repeat: "weekly", host: asha })]; });

  it("is named while it is open, by the title that is saved, and not after", async () => {
    await start();
    expect(last()).toBeNull();
    await openEvent();
    expect(last()).toEqual({ key: "a", title: "Planning" });
    await type("Title", "Something not saved");
    expect(last()).toEqual({ key: "a", title: "Planning" });
    await act(async () => { lab.shared.rows = [planning({ title: "Plan B" })]; lab.shared.tell(); });
    expect(last()).toEqual({ key: "a", title: "Plan B" });
  });

  it("names nothing for a new event", async () => {
    await start();
    await press("New event");
    await type("Title", "Not yet");
    expect(lab.sharedItems.filter(Boolean)).toEqual([]);
  });

  it("opens a teammate's key on its day, a series at its next time", async () => {
    await start();
    await ask("w");
    expect(field("Title").value).toBe("Standup");
    expect(last()).toEqual({ key: "w", title: "Standup" });
    expect(root.textContent).toMatch(/Feb 4\s*–\s*10/);
  });

  it("says so when it is gone, and never opens an event that is only yours", async () => {
    lab.mine.rows = [row("m", { title: "Mine", start: on(7, 12), end: on(7, 14) })];
    await start();
    for (const k of ["gone", "m"]) {
      await ask(k);
      expect(dialog()).toBeNull();
      expect(root.textContent).toContain("That event is no longer on this schedule.");
    }
  });

  it("waits for what is being written, and says so", async () => {
    const toast = vi.fn();
    lab.toast = toast;
    await start();
    await press("New event");
    await type("Title", "My words");
    await ask("a");
    expect(field("Title").value).toBe("My words");
    expect(toast).toHaveBeenCalledWith("“Planning” opens when you close this one.");
    await act(async () => { need(button("Discard") ?? button("Cancel"), "the way out").click(); await new Promise((r) => setTimeout(r, 0)); });
    await vi.waitFor(() => expect(field("Title").value).toBe("Planning"));
  });
});
