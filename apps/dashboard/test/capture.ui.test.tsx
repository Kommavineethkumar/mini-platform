// @vitest-environment happy-dom
// Write it down as a person meets it: Enter does what the line says, one press goes elsewhere, and words leave the box only once
// they arrived.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", async () => ({
  mini: { context: { workspace: "w" }, audience: {}, redactWidget: (d: unknown, p: string | undefined, s: "dashboard") => redactWidgetOutput(d, p, { surface: s }), on: () => () => {}, ui: { setTitle: () => {} } },
}));
import { redactWidgetOutput } from "@mini/types";
import type { SentIntent } from "../src/client";
import { draftKey, without } from "../src/ui/Capture";
import { button, decl, key, labHost, mountLab, press, settle } from "./labKit";

let root: HTMLElement;
beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

const TILE = { id: "cap", ref: { t: "builtin" as const, id: "capture" }, size: "m" as const };
const box = (): HTMLTextAreaElement => { const b = root.querySelector<HTMLTextAreaElement>(".cap-in"); if (!b) throw new Error("no box"); return b; };
const type = async (v: string) => { await act(async () => { box().value = v; box().setSelectionRange(v.length, v.length); box().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const said = () => root.querySelector(".cap-said")?.textContent;
const places = () => [...root.querySelectorAll<HTMLButtonElement>(".cap-to button")].map((b) => b.getAttribute("aria-label"));
/** `app`: a name of its own per test, since what no app took is remembered for the apps that are there. */
async function mount(app: string, answer: (intent: string, data: Record<string, unknown>) => Promise<SentIntent> | SentIntent, mem = new Map<string, unknown>(), items = [TILE]) {
  const calls: [string, Record<string, unknown>][] = [];
  const h = labHost([decl("dev.mini.notes", "pinned", { appName: "Notes" }), decl(app, "x")], { sendIntent: async (i, d) => { calls.push([i, d]); return answer(i, d); }, askAgent: vi.fn(async () => "intent" as const) });
  const m = await mountLab(root, { host: h, items, mem });
  return { ...m, calls, host: h };
}
const ok = (handler: string, status = "ok"): SentIntent => ({ ok: true, status, handler });

it("Enter makes the note the line promises, the box empties once it arrived, and the last place is remembered", async () => {
  const mem = new Map<string, unknown>();
  const m = await mount("t.one", () => ok("dev.mini.notes/notes.create.v1"), mem);
  expect(places()).toEqual([]); // an empty box shows no row of buttons that do nothing
  await type("Paint the fence\nTwo coats");
  expect(places()).toEqual(["Ask", "Note, what Enter does", "Task", "Event"]);
  expect(said()).toContain("Enter makes a note");
  await key(box(), "Enter");
  expect(m.calls).toEqual([["create.note", { text: "Paint the fence\nTwo coats" }]]);
  expect(box().value).toBe("");
  expect(said()).toBe(""); // Mini's own notice says where it went, with Open: not twice
  await type("Buy paint");
  await press("Task");
  expect(m.calls[1]).toEqual(["create.task", { title: "Buy paint" }]);
  await type("Buy brushes");
  expect(places()).toContain("Task, what Enter does");
  expect(mem.get(draftKey("cap"))).toMatchObject({ last: "task" });
  m.store.dispose();
});

it("a date suggests an event and says which day; the Down key goes to the next place, and a question asks", async () => {
  const m = await mount("t.two", () => ok("dev.mini.schedule/view:main", "opened"));
  await act(async () => { m.store.minute.value = new Date(2026, 11, 24, 9).getTime(); });
  await type("Dentist tomorrow at 10");
  expect(places()).toContain("Event, what Enter does");
  expect(said()).toMatch(/^Enter makes an event on .*25/);
  await key(box(), "ArrowDown"); // past the last place, back to the first
  expect(places()).toContain("Ask, what Enter does");
  await key(box(), "ArrowDown"); await key(box(), "ArrowDown");
  expect(said()).toContain("Enter makes a task, due");
  await key(box(), "ArrowDown");
  await key(box(), "Enter");
  expect(m.calls).toEqual([["create.event", { title: "Dentist tomorrow at 10", start: "2026-12-25T10:00" }]]);
  expect(box().value).toBe("");
  await type("What is due this week?");
  await key(box(), "Enter");
  expect(m.host.askAgent).toHaveBeenCalledWith("What is due this week?", undefined, true);
  m.store.dispose();
});

it("Down inside the text is the cursor's own", async () => {
  const m = await mount("t.three", () => ok("x/y"));
  await type("one\ntwo");
  box().setSelectionRange(1, 1);
  await key(box(), "ArrowDown");
  expect(places()).toContain("Note, what Enter does");
  m.store.dispose();
});

it("keeps the words and says what happened when they did not arrive", async () => {
  let answer: SentIntent = { ok: false, status: "cancelled" };
  const m = await mount("t.four", () => answer);
  await act(async () => { m.store.minute.value = new Date(2026, 11, 24, 9).getTime(); });
  await type("Lunch tomorrow");
  await press(/^Event/);
  expect(box().value).toBe("Lunch tomorrow");
  expect(said()).toContain("Enter makes an event"); // closing the chooser needs no comment
  answer = { ok: false, status: "none" };
  await press(/^Event/);
  expect(box().value).toBe("Lunch tomorrow");
  expect(said()).toMatch(/^Your words are still here\. Enter makes a task, due .*25/);
  const opened = vi.spyOn(m.host, "openView");
  await press("Get Schedule"); // the app that takes them, one press away
  expect(opened).toHaveBeenCalledWith({ app: "core", view: "library", params: { tab: "apps", show: "dev.mini.schedule" } });
  // Nobody takes events here: a date does not lead Enter there again.
  await type("Lunch on Monday");
  expect(places()).toContain("Task, what Enter does");
  answer = { ok: false, status: "error", message: "The title is too long." };
  await press(/^Note/);
  expect(said()).toBe("Couldn't send that: The title is too long. Your words are still here.");
  answer = { ok: false, status: "pending" };
  await press(/^Task/);
  expect(said()).toContain("Waiting for your yes in Requests.");
  await press("Clear");
  expect(box().value).toBe("");
  m.store.dispose();
});

it("does not lead Enter to a place that no app here has, and only says so when it is sure", () => {
  const mini = ["core", "dev.mini.agent", "dev.mini.notes", "dev.mini.teamboard"];
  expect(without(mini)).toEqual(["event"]);
  expect(without([...mini, "dev.mini.schedule"])).toEqual([]);
  expect(without([...mini, "com.example.calendar"])).toEqual([]); // it may take events
  expect(without(null)).toEqual([]);
  expect(without([])).toEqual([]);
});

it("a day makes a task at the first Enter where Schedule is not here", async () => {
  const calls: string[] = [];
  const h = labHost([decl("dev.mini.notes", "pinned"), decl("dev.mini.teamboard", "due")], { sendIntent: async (i) => { calls.push(i); return ok("dev.mini.teamboard/x"); } });
  const m = await mountLab(root, { host: h, items: [TILE], mem: new Map() });
  await act(async () => { m.store.minute.value = new Date(2026, 11, 24, 9).getTime(); });
  await type("Call the printer tomorrow at 10");
  expect(said()).toMatch(/^Enter makes a task, due .*25/);
  await key(box(), "Enter");
  expect(calls).toEqual(["create.task"]);
  m.store.dispose();
});

it("what was sent from here shows in Recent activity at once", async () => {
  const m = await mount("t.recent", () => ok("dev.mini.teamboard/x"), new Map(), [TILE, { id: "act", ref: { t: "builtin", id: "activity" }, size: "m" } as never]);
  const read = vi.spyOn(m.store, "refresh");
  await type("Paint the fence");
  await press("Task");
  expect(read).toHaveBeenCalledWith("act");
  m.store.dispose();
});

it("sends once for a double press, and does not clear what was written meanwhile", async () => {
  let finish!: (r: SentIntent) => void;
  const m = await mount("t.five", () => new Promise<SentIntent>((r) => { finish = r; }));
  await type("First");
  await act(async () => { button(/^Note/)?.click(); button(/^Note/)?.click(); });
  expect(m.calls).toHaveLength(1);
  expect(box().value).toBe("First"); // still here until the answer
  await type("Second");
  await act(async () => { finish(ok("dev.mini.notes/x")); }); await settle();
  expect(box().value).toBe("Second");
  m.store.dispose();
});

it("an unsent line is there after a reload, and a sent one is not", async () => {
  const mem = new Map<string, unknown>();
  const a = await mount("t.six", () => ok("dev.mini.notes/x"), mem);
  await type("Do not lose me");
  await act(async () => { window.dispatchEvent(new Event("pagehide")); }); await settle();
  await act(async () => { render(null, root); }); a.store.dispose();
  const b = await mount("t.six", () => ok("dev.mini.notes/x"), mem);
  expect(box().value).toBe("Do not lose me");
  await key(box(), "Enter");
  await act(async () => { render(null, root); }); b.store.dispose();
  const c = await mount("t.six", () => ok("dev.mini.notes/x"), mem);
  expect(box().value).toBe("");
  c.store.dispose();
});

it("a text too long for a task stays, with the way out", async () => {
  const m = await mount("t.seven", () => ok("x/y"));
  await type("x".repeat(25_000));
  await press("Task");
  expect(m.calls).toEqual([]);
  expect(said()).toBe("That is too long for a task. Save it as a note instead.");
  m.store.dispose();
});

it("a long text pasted into the empty box is a note, whatever its first line names; a pasted line goes by the usual rule", async () => {
  const m = await mount("t.eight", () => ok("x/y"), new Map(), [{ ...TILE, ref: { t: "builtin" as const, id: "greeting" } }]);
  const paste = async (v: string) => { await act(async () => { box().dispatchEvent(Object.assign(new Event("paste", { bubbles: true }), { clipboardData: { getData: () => v } })); }); await type(v); };
  await paste("Handover on 7 January\n- [ ] Clear the wall");
  expect(places()).toContain("Note, what Enter does");
  await type("");
  await paste("Paint the fence");
  expect(places()).toContain("Ask, what Enter does");
  m.store.dispose();
});

it("has no Task for somebody who may only look here, not by the Down key either, and has it again once they may write", async () => {
  const m = await mount("t.look", () => ok("dev.mini.notes/notes.create.v1"));
  await act(() => { m.store.mayWrite.value = false; });
  await type("Paint the fence");
  expect(places()).toEqual(["Ask", "Note, what Enter does", "Event"]);
  await key(box(), "ArrowDown");
  expect(places()).toEqual(["Ask", "Note", "Event, what Enter does"]);
  await act(() => { m.store.mayWrite.value = true; });
  expect(places()).toContain("Task");
});
