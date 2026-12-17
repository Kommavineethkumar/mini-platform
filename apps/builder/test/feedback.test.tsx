// @vitest-environment happy-dom
// Feedback comes home (Trail, Labs): notes left on an app's board frames (Canvas) or in its review session (Creative) come back
// to its working screen. The notes merge and stay ticked off (core/feedback.ts); the line opens a list where "Change this" fills
// the chat box and never runs the model, Done is kept per app, Not now sets a note aside; new notes step in unless motion is
// reduced. Off, nothing is asked.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkFeedbackBack } from "@mini/sdk";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import type { SmokeResult } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { changeRequest, doneFor, FEEDBACK_DONE_LIMITS, feedbackLine, homeNotes, markDone, readDoneBook, storedDone } from "../src/core/feedback";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const PROJECT = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const BOARD = { title: "Launch tracker", back: { go: "f1:2,f1:3" } };
const SESSION = { title: "Review: Launch tracker", back: { session: "s1", title: "Review: Launch tracker", kind: "review" } };
const BACK: WorkFeedbackBack = {
  canvas: { notes: [{ id: "n1", text: "Make it say Join free", part: "Sign up", at: 30 }, { id: "n2", text: "Too many headings", part: "Headings", at: 10 }, { id: "n3", text: "Old", at: 5, resolved: true }], place: BOARD },
  creative: { notes: [{ id: "n9", text: "Sort the list by date", at: 20 }], place: SESSION },
};

describe("Feedback comes home, as Builder reads it", () => {
  it("merges both apps' notes newest first, leaves resolved and ticked-off ones out, and each once", () => {
    const notes = homeNotes(BACK);
    expect(notes.map((n) => [n.key, n.text])).toEqual([["canvas:n1", "Make it say Join free"], ["creative:n9", "Sort the list by date"], ["canvas:n2", "Too many headings"]]);
    expect(homeNotes(BACK, new Set(["canvas:n1", "creative:n9"])).map((n) => n.key)).toEqual(["canvas:n2"]);
    const one = { id: "n1", text: "Make it say Join free", at: 30 };
    const twice = homeNotes({ canvas: { notes: [one, one], place: BOARD }, creative: null });
    expect(twice).toHaveLength(1);
  });

  it("re-checks each way back by Builder's own rule: a way back it would not open is left off, the notes stay", () => {
    const [n] = homeNotes({ canvas: { notes: [{ id: "n1", text: "x", at: 1 }], place: { title: "B", back: { go: "javascript:alert(1)" } } }, creative: null });
    expect(n?.place).toEqual({ title: "B" });
    expect(homeNotes(BACK)[0]?.place.back).toEqual({ app: "canvas", params: { go: "f1:2,f1:3" } });
  });

  it("says how many came back and from where, in words", () => {
    expect(feedbackLine(homeNotes(BACK))).toBe("3 notes came back: 2 from the board, 1 from the review session");
    expect(feedbackLine([{ from: "creative" }])).toBe("1 note came back from the review session");
    expect(feedbackLine([{ from: "canvas" }, { from: "canvas" }])).toBe("2 notes came back from the board");
    expect(feedbackLine([])).toBe("");
  });

  it("writes a change request a person can read and send", () => {
    expect(changeRequest({ from: "canvas", text: "make it say Join free", part: "Sign up" })).toBe("On “Sign up”: make it say Join free");
    expect(changeRequest({ from: "canvas", text: "Bigger" })).toBe("From the board: Bigger");
    expect(changeRequest({ from: "creative", text: "Sort by date" })).toBe("From the review session: Sort by date");
  });

  it("keeps what was ticked off per app, the newest apps, and nothing malformed", () => {
    let book = markDone([], PROJECT, "canvas:n1");
    book = markDone(book, "other", "creative:n9");
    book = markDone(book, PROJECT, "canvas:n2");
    expect(doneFor(book, PROJECT)).toEqual(new Set(["canvas:n1", "canvas:n2"]));
    expect(book.at(-1)?.project).toBe(PROJECT);
    expect(markDone(book, "../x", "canvas:n1")).toBe(book);
    expect(markDone(book, PROJECT, "evil:n1")).toBe(book);
    expect(readDoneBook(storedDone(book))).toEqual(book);
    expect(readDoneBook({ projects: [{ project: "a", notes: ["canvas:n1", 3, "x"] }, { project: 4 }, "junk"] })).toEqual([{ project: "a", notes: ["canvas:n1"] }]);
    expect(readDoneBook(null)).toEqual([]);
    let many: ReturnType<typeof readDoneBook> = [];
    for (let i = 0; i < FEEDBACK_DONE_LIMITS.projects + 5; i++) many = markDone(many, `p${i}`, "canvas:n1");
    expect(many).toHaveLength(FEEDBACK_DONE_LIMITS.projects);
  });
});

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tally</title></head><body><main><h1>Tally</h1><button>Sign up</button></main></body></html>`;
async function appDraft(): Promise<Draft> {
  const app = await commit(undefined, { html: page, header, ask: "Count the cups of tea I drink", status: "done", reply: "@@SAY done", at: 1 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"], projectId: PROJECT };
}
const complete = vi.fn(async function* () { yield { type: "done" as const }; });
const model: HostModel = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
const smoke = async (): Promise<SmokeResult> => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); complete.mockClear(); document.documentElement.setAttribute("data-motion", "full"); });
afterEach(() => { render(null, root); root.remove(); document.documentElement.removeAttribute("data-motion"); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const button = (name: string, within: ParentNode = root) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const line = () => root.querySelector<HTMLButtonElement>(".bd-feedback-line");

function fakeHost(settings: Record<string, unknown> = { labsTrail: true }, answer: WorkFeedbackBack = BACK, kept: unknown = undefined) {
  const asked: string[] = [];
  const rest = vi.fn();
  const stored: unknown[] = [];
  let active: ((a: boolean) => void) | null = null;
  const source = vi.fn(() => ({ ask: async (p: string) => { asked.push(p); return answer; }, rest }));
  const opened: unknown[] = [];
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model, smoke, settings: () => settings,
    openView: (o) => { opened.push(o); },
    request: async () => [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.creative", enabled: true }],
    feedback: {
      source, onActive: (cb) => { active = cb; return () => { active = null; }; },
      done: { get: async () => kept, set: async (v) => { stored.push(JSON.parse(JSON.stringify(v))); } },
    },
  };
  return { host, asked, rest, stored, source, opened, setActive: (a: boolean) => active?.(a) };
}
const mount = async (f: ReturnType<typeof fakeHost>) => {
  await act(async () => { render(h(App, { initial: await appDraft(), host: f.host }), root); });
  await settle();
};
const openList = async () => { await act(async () => { line()?.click(); }); return root.querySelector<HTMLElement>("#bd-feedback-list"); };

describe("Feedback comes home on the working screen (Labs, Trail)", () => {
  it("shows one calm line, and a list where each note says where it came from and what part it was on", async () => {
    const f = fakeHost();
    await mount(f);
    expect(f.asked).toEqual([PROJECT]);
    expect(line()?.textContent).toContain("3 notes came back: 2 from the board, 1 from the review session");
    expect(line()?.getAttribute("aria-expanded")).toBe("false");
    const list = await openList();
    expect(line()?.getAttribute("aria-expanded")).toBe("true");
    const items = [...(list?.querySelectorAll("li") ?? [])];
    expect(items.map((li) => li.querySelector(".bd-feedback-text")?.textContent)).toEqual(["Make it say Join free", "Sort the list by date", "Too many headings"]);
    expect(items[0]?.querySelector(".bd-feedback-from")?.textContent).toBe("Canvas · Launch tracker");
    expect(items[0]?.querySelector(".bd-feedback-part")?.textContent).toBe("On Sign up");
    expect(items[1]?.querySelector(".bd-feedback-from")?.textContent).toBe("Creative · Review: Launch tracker");
    // One primary action per note.
    expect(items.every((li) => li.querySelectorAll(".btn.primary").length === 1)).toBe(true);
  });

  it("Change this puts a change request in the chat box and waits: the model is not run", async () => {
    const f = fakeHost();
    await mount(f);
    const list = await openList();
    await act(async () => { button("Change this", list?.querySelector("li") ?? root)?.click(); });
    await settle();
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
    expect(box?.value).toBe("On “Sign up”: Make it say Join free");
    expect(document.activeElement).toBe(box);
    expect(complete).not.toHaveBeenCalled();
    expect(root.querySelector("#bd-feedback-list")).toBeNull();
  });

  it("keeps Change this and subsequent edits with their own project, not the next app", async () => {
    const f = fakeHost();
    let open!: (params: unknown) => void | Promise<void>;
    f.host.onViewParams = (cb) => { open = cb; return () => {}; };
    const other = { ...await appDraft(), projectId: "second", name: "Counter" };
    await f.host.store.save(other);
    await mount(f);
    const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
    const edit = async (value: string) => {
      const field = box();
      if (!field) throw new Error("Missing change box");
      await act(async () => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    await openList();
    await act(async () => { button("Change this")?.click(); });
    expect(box()?.value).toBe("On “Sign up”: Make it say Join free");
    await edit("On Sign up: Join today");
    await act(async () => { await open({ project: other.projectId }); });
    expect(f.asked.at(-1)).toBe(other.projectId);
    expect(box()?.value).toBe("");
    await edit("Group by week");
    await act(async () => { await open({ project: PROJECT }); });
    expect(box()?.value).toBe("On Sign up: Join today");
    await act(async () => { await open({ project: other.projectId }); });
    expect(box()?.value).toBe("Group by week");
    expect(complete).not.toHaveBeenCalled();
  });

  it("ignores a late poll after Trail is turned off and keeps the edited chat box", async () => {
    const f = fakeHost();
    let settings!: (s: Record<string, unknown>) => void;
    f.host.onSettings = (cb) => { settings = cb; };
    let release!: (answer: WorkFeedbackBack) => void;
    const late = new Promise<WorkFeedbackBack>((resolve) => { release = resolve; });
    const source = f.source();
    f.source.mockReturnValue(source);
    await mount(f);
    await openList();
    await act(async () => { button("Change this")?.click(); });
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
    if (!box) throw new Error("Missing change box");
    await act(async () => { box.value = "Keep my edit"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    const ask = vi.spyOn(source, "ask").mockReturnValueOnce(late);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(ask).toHaveBeenCalledOnce();
    await act(async () => { settings({ labsTrail: false }); });
    await act(async () => { release(BACK); await late; });
    expect(line()).toBeNull();
    expect(box.value).toBe("Keep my edit");
    expect(complete).not.toHaveBeenCalled();
  });

  it("merges a quick Done with a slow device read, preserving this app's and other apps' ticks on reopen", async () => {
    const f = fakeHost();
    const prior = markDone(markDone([], "other", "canvas:old"), PROJECT, "canvas:n2");
    let release!: (v: unknown) => void;
    const pending = new Promise<unknown>((resolve) => { release = resolve; });
    if (!f.host.feedback?.done) throw new Error("Missing Done storage");
    f.host.feedback.done.get = () => pending;
    await mount(f);
    await openList();
    await act(async () => { button("Done")?.click(); });
    expect(line()?.textContent).toContain("2 notes came back");
    expect(f.stored).toEqual([]);
    await act(async () => { release(storedDone(prior)); await pending; });
    await settle();
    expect(line()?.textContent).toContain("1 note came back from the review session");
    expect(f.stored).toEqual([storedDone(markDone(prior, PROJECT, "canvas:n1"))]);
    render(null, root);
    await mount(fakeHost(undefined, BACK, f.stored[0]));
    expect(line()?.textContent).toContain("1 note came back from the review session");
  });

  it("serializes consecutive Done clicks so an older write cannot finish last", async () => {
    const f = fakeHost();
    if (!f.host.feedback?.done) throw new Error("Missing Done storage");
    let release!: () => void;
    const first = new Promise<void>((resolve) => { release = resolve; });
    const save = f.host.feedback.done.set;
    const write = vi.spyOn(f.host.feedback.done, "set").mockImplementationOnce(async (value) => { await first; await save(value); });
    await mount(f);
    await openList();
    await act(async () => { button("Done")?.click(); });
    await act(async () => { button("Done")?.click(); });
    expect(line()?.textContent).toContain("1 note came back from the board");
    expect(write).toHaveBeenCalledOnce();
    await act(async () => { release(); await first; });
    await settle();
    expect(f.stored.at(-1)).toEqual({ v: 1, projects: [{ project: PROJECT, notes: ["canvas:n1", "creative:n9"] }] });
  });

  it("does not replace unreadable device history with a single tick", async () => {
    const f = fakeHost();
    if (!f.host.feedback?.done) throw new Error("Missing Done storage");
    f.host.feedback.done.get = async () => { throw new Error("Read failed"); };
    await mount(f);
    await openList();
    await act(async () => { button("Done")?.click(); });
    expect(line()?.textContent).toContain("2 notes came back");
    expect(f.stored).toEqual([]);
  });

  it("Done ticks a note off for this app on this device; Not now sets one aside for this visit", async () => {
    const f = fakeHost();
    await mount(f);
    let list = await openList();
    await act(async () => { button("Done", list?.querySelector("li") ?? root)?.click(); });
    await settle();
    expect(f.stored.at(-1)).toEqual({ v: 1, projects: [{ project: PROJECT, notes: ["canvas:n1"] }] });
    expect(line()?.textContent).toContain("2 notes came back: 1 from the board, 1 from the review session");
    list = root.querySelector("#bd-feedback-list");
    await act(async () => { button("Not now", list?.querySelector("li") ?? root)?.click(); });
    await settle();
    expect(line()?.textContent).toContain("1 note came back from the board");
    expect(f.stored).toHaveLength(1);
    // Opened again later, the note ticked off stays away; the one set aside is back.
    render(null, root);
    const g = fakeHost(undefined, BACK, f.stored.at(-1));
    await mount(g);
    expect(line()?.textContent).toContain("2 notes came back: 1 from the board, 1 from the review session");
  });

  it("the chip opens where the note was written, through the re-checked way back", async () => {
    const f = fakeHost();
    await mount(f);
    const list = await openList();
    await act(async () => { button("Creative · Review: Launch tracker", list ?? root)?.click(); });
    await settle();
    expect(f.opened.at(-1)).toEqual({ app: "dev.mini.creative", view: "main", params: SESSION.back });
  });

  it.each(["Done", "Not now"])("%s restores lost focus but respects a newer move to the composer", async (action) => {
    await mount(fakeHost());
    await openList();
    const box = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');
    if (!box) throw new Error("Missing change box");
    const dismiss = async () => {
      const control = button(action);
      if (!control) throw new Error("Missing feedback action");
      control.focus();
      await act(async () => { control.click(); });
      expect(control.isConnected).toBe(false);
    };
    await dismiss();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(button("Change this"));
    await dismiss();
    box.focus();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(box);
  });

  it("works from the keyboard: Escape closes the list and gives the line the focus back", async () => {
    const f = fakeHost();
    await mount(f);
    const list = await openList();
    const first = button("Change this", list?.querySelector("li") ?? root);
    first?.focus();
    await act(async () => { first?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector("#bd-feedback-list")).toBeNull();
    expect(document.activeElement).toBe(line());
  });

  it("new notes step in a beat apart; with reduced motion they simply appear", async () => {
    const f = fakeHost();
    await mount(f);
    const marks = [...root.querySelectorAll<HTMLElement>(".bd-feedback-mark")];
    expect(marks.map((m) => m.hasAttribute("data-arriving"))).toEqual([true, true]);
    expect(marks.map((m) => m.style.getPropertyValue("--fb-i"))).toEqual(["0", "1"]);
    render(null, root);
    document.documentElement.setAttribute("data-motion", "reduced");
    await mount(fakeHost());
    expect(root.querySelector(".bd-feedback-line")).toBeTruthy();
    expect(root.querySelectorAll("[data-arriving]")).toHaveLength(0);
    const list = await openList();
    expect(list?.querySelectorAll("[data-arriving]")).toHaveLength(0);
  });

  it("asks again when the window gets focus, and lets the links go while off screen", async () => {
    const f = fakeHost();
    await mount(f);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(f.asked).toHaveLength(2);
    await act(async () => { f.setActive(false); });
    expect(f.rest).toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(f.asked).toHaveLength(2);
    await act(async () => { f.setActive(true); });
    await settle();
    expect(f.asked).toHaveLength(3);
  });

  it("nothing came back, or no provider: nothing is shown", async () => {
    const f = fakeHost(undefined, { canvas: null, creative: null });
    await mount(f);
    expect(root.querySelector(".bd-feedback")).toBeNull();
  });

  it("with the lab off, asks nothing and shows nothing", async () => {
    const f = fakeHost({});
    await mount(f);
    expect(f.source).not.toHaveBeenCalled();
    expect(f.asked).toEqual([]);
    expect(root.querySelector(".bd-feedback")).toBeNull();
  });
});
