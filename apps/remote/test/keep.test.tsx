/** @vitest-environment happy-dom */
// Keep from the phone: what is typed on a paired phone becomes a note, a task or an event in one press, says where, and can be undone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { keepCall, keepsIn, keptOf, undoIn, undoneSaid } from "../src/keep";
import type { RemoteAppDescriptor, RemoteCommandResult } from "../src/protocol";
import { LiveOutput } from "../src/ui/LiveOutput";
import type { RemoteCtl } from "../src/ui/state";
import { AGENT, app, snapshot } from "./fixtures";

const act1 = (id: string, sideEffect = "local") => ({ id, title: id, sideEffect, handler: "worker", input: {} }) as RemoteAppDescriptor["actions"][number];
const NOTES = app({ id: "dev.mini.notes", name: "Notes", actions: [act1("notes.create.v1"), act1("notes.delete.v1", "destructive"), act1("notes.share.v1", "external")] });
const BOARD = app({ id: "dev.mini.teamboard", name: "Board", actions: [act1("teamboard.task.create.v1", "external"), act1("teamboard.task.delete.v1", "destructive")] });
const SCHEDULE = app({ id: "dev.mini.schedule", name: "Schedule", actions: [act1("schedule.event.create.v1"), act1("schedule.event.type.v1"), act1("schedule.event.undo.v1")] });
const ALL = snapshot({ apps: [NOTES, BOARD, SCHEDULE, AGENT] });
const NOW = new Date(2026, 11, 24, 16, 0).getTime();

describe("where it goes", () => {
  it("offers only what an app on the computer takes, and nothing before the computer has said", () => {
    expect(keepsIn(ALL)).toEqual(["note", "task", "event"]);
    expect(keepsIn(snapshot({ apps: [NOTES] }))).toEqual(["note"]);
    expect(keepsIn(snapshot({ apps: [] }))).toEqual([]);
  });
  it("gives each what it takes: all of a note, a task's title, rest and day", () => {
    const text = "Pay the plumber tomorrow\nIBAN is in the mail";
    expect(keepCall("note", text, NOW, ALL)).toEqual({ action: "notes.create.v1", input: { text } });
    expect(keepCall("task", text, NOW, ALL)).toEqual({ action: "teamboard.task.create.v1", input: { title: "Pay the plumber tomorrow", notes: "IBAN is in the mail", due: "2026-12-25" } });
  });
  it("sends one line with a time to Schedule as typed, and several as fields", () => {
    expect(keepCall("event", "Lunch with Sam tomorrow 1pm", NOW, ALL)).toEqual({ action: "schedule.event.type.v1", input: { line: "Lunch with Sam tomorrow 1pm" } });
    expect(keepCall("event", "Lunch tomorrow 1pm\nBring the plans", NOW, ALL)).toEqual({ action: "schedule.event.create.v1", input: { title: "Lunch tomorrow 1pm", date: "2026-12-25", time: "13:00", notes: "Bring the plans" } });
  });
  it("asks for the time an event does not name, with the day it does, and adds it at what was picked", () => {
    expect(keepCall("event", "Dentist", NOW, ALL)).toEqual({ slot: { day: "2026-12-24", time: "" } });
    expect(keepCall("event", "Dentist on 28 December", NOW, ALL)).toEqual({ slot: { day: "2026-12-28", time: "" } });
    expect(keepCall("event", "Dentist", NOW, ALL, { day: "2026-12-29", time: "09:30" })).toEqual({ action: "schedule.event.create.v1", input: { title: "Dentist", date: "2026-12-29", time: "09:30" } });
  });
  it("cuts nothing without saying so", () => {
    const long = `${"word ".repeat(40)}`.trim(), r = keepCall("event", long, NOW, ALL, { day: "2026-12-29", time: "09:30" });
    expect(r).toMatchObject({ input: { notes: long } });
    expect("input" in r && (r.input.title as string).length).toBe(120);
    expect(keepCall("event", `A\n${"x".repeat(2500)}`, NOW, ALL, { day: "2026-12-29", time: "09:30" })).toEqual({ refused: expect.stringContaining("too long for an event") });
    expect(keepCall("task", "x".repeat(30_000), NOW, ALL)).toEqual({ refused: expect.stringContaining("too long for a task") });
  });
});

describe("what came of it", () => {
  it("says the app by name, a team's board as one, and when an event is", () => {
    expect(keptOf("note", { id: "n1" }, ALL, false, NOW)).toEqual({ ok: true, said: "Kept in Notes." });
    expect(keptOf("task", {}, ALL, true, NOW).said).toBe("Added to Board, where your team sees it.");
    expect(keptOf("event", { created: true, start: "2026-12-25T13:00" }, ALL, false, NOW).said).toMatch(/^Added to Schedule for .*25.*1:00/);
    expect(keptOf("event", { created: false, message: "That time has already passed." }, ALL, false, NOW)).toEqual({ ok: false, said: "That time has already passed." });
  });
  it("undoes with an action of the same app only, never one that sends something out", () => {
    const undo = { action: "notes.delete.v1", input: { id: "n1" } };
    expect(undoIn({ undo }, NOTES)).toEqual(undo);
    expect(undoIn({ undo: { ...undo, action: "teamboard.task.delete.v1" } }, NOTES)).toBeUndefined();
    expect(undoIn({ undo: { ...undo, action: "notes.share.v1" } }, NOTES)).toBeUndefined();
    expect(undoIn({ undo: { ...undo, input: { id: "x".repeat(9000) } } }, NOTES)).toBeUndefined();
    for (const bad of [null, "x", {}, { undo: "notes.delete.v1" }, { undo: { action: 1, input: {} } }]) expect(undoIn(bad, NOTES)).toBeUndefined();
    expect(undoIn({ id: "e1", version: 4 }, SCHEDULE)).toEqual({ action: "schedule.event.undo.v1", input: { id: "e1", version: 4 } });
    expect(undoneSaid({ removed: false, message: "That event changed after it was added." })).toBe("That event changed after it was added.");
    expect(undoneSaid({ deleted: true })).toBe("Taken back.");
  });
});

const roots: HTMLElement[] = [];
beforeEach(() => localStorage.clear());
afterEach(() => { for (const r of roots.splice(0)) { render(null, r); r.remove(); } });
function phone(answer: (cmd: { action?: string }) => RemoteCommandResult, over: Record<string, unknown> = {}) {
  const send = vi.fn(async (cmd: never) => answer(cmd));
  const ctl = { via: "direct", snapshot: ALL, send, haptic: vi.fn(), source: {}, commandLifecycle: "", ...over } as unknown as RemoteCtl;
  const root = document.createElement("div");
  document.body.append(root); roots.push(root);
  act(() => { render(<LiveOutput ctl={ctl} />, root); });
  const type = async (v: string) => { const el = root.querySelector("textarea")!; await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
  const press = async (text: string) => { await act(async () => { button(text)!.click(); await new Promise((r) => setTimeout(r, 0)); }); };
  return { root, send, type, button, press, said: () => root.querySelector(".keep-said")?.textContent ?? "" };
}

describe("the box on the phone", () => {
  it("keeps a note in one press, says where, and takes it back", async () => {
    const p = phone((c) => (c.action === "notes.create.v1" ? { ok: true, output: { id: "n1", undo: { action: "notes.delete.v1", input: { id: "n1" } } } } : { ok: true, output: { deleted: true } }));
    expect(p.button("Note")).toBeUndefined();
    await p.type("The door code changed");
    await p.press("Note");
    expect(p.send).toHaveBeenCalledWith({ op: "invoke_action", action: "notes.create.v1", input: { text: "The door code changed" } }, "keep:note");
    expect(p.said()).toBe("Kept in Notes.Undo");
    expect(p.root.querySelector("textarea")?.value).toBe("");
    await p.press("Undo");
    expect(p.send).toHaveBeenLastCalledWith({ op: "invoke_action", action: "notes.delete.v1", input: { id: "n1" } }, "keep:undo");
    expect(p.said()).toBe("Taken back.");
  });

  it("leaves the keyboard in the box's own section after a press whose button goes with the words", async () => {
    const p = phone((c) => (c.action === "notes.create.v1" ? { ok: true, output: { id: "n1", undo: { action: "notes.delete.v1", input: { id: "n1" } } } } : { ok: true, output: { deleted: true } }));
    await p.type("The door code changed");
    p.button("Note")!.focus();
    await p.press("Note");
    expect(document.activeElement).toBe(p.root.querySelector("section"));
    p.button("Undo")!.focus();
    await p.press("Undo");
    expect(document.activeElement).toBe(p.root.querySelector("section"));
  });

  it("pastes beside what is typed already, and never in its place", async () => {
    const reads = vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ readText: async () => "https://example.com/menu" } as Clipboard);
    try {
      const p = phone(() => ({ ok: true }), { snapshot: snapshot({ apps: [AGENT] }) }), box = p.root.querySelector("textarea") as HTMLTextAreaElement;
      await p.type("Read this ");
      box.setSelectionRange(10, 10);
      await p.press("Paste clipboard");
      expect(box.value).toBe("Read this https://example.com/menu");
      await p.type("");
      await p.press("Paste clipboard");
      expect(box.value).toBe("https://example.com/menu");
    } finally { reads.mockRestore(); }
  });

  it("says so when no text came, and how else to paste when the window never answers", async () => {
    let answer: (v: string) => void = () => {};
    const reads = vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ readText: () => new Promise<string>((done) => { answer = done; }) } as Clipboard);
    vi.useFakeTimers();
    try {
      const p = phone(() => ({ ok: true }), { snapshot: snapshot({ apps: [AGENT] }) }), said = () => p.root.textContent ?? "";
      act(() => { p.button("Paste clipboard")?.click(); });
      await act(async () => { answer(""); await vi.advanceTimersByTimeAsync(0); });
      expect(said()).toContain("No text came. Paste from your clipboard into the message field.");
      act(() => { p.button("Paste clipboard")?.click(); });
      expect(said()).not.toContain("No text came.");
      await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
      expect(said()).toContain("Paste from your clipboard into the message field.");
      // A phone that was still asking the person: the words come after all.
      await act(async () => { answer("Late words"); await vi.advanceTimersByTimeAsync(0); });
      expect(p.root.querySelector("textarea")?.value).toBe("Late words");
      expect(said()).not.toContain("Paste from your clipboard into the message field.");
    } finally { vi.useRealTimers(); reads.mockRestore(); }
  });

  it("fills the one the words read like, in a row that never moves, and starts from where the last one went", async () => {
    const p = phone(() => ({ ok: true, output: {} }));
    const row = () => [...p.root.querySelectorAll(".keep-to .tb-btn")].map((b) => `${b.textContent}${b.classList.contains("on") ? "*" : ""}`);
    await p.type("Door code");
    expect(row()).toEqual(["Note", "Task", "Event", "Ask*"]);
    await p.type("Lunch tomorrow 1pm");
    expect(row()).toEqual(["Note", "Task", "Event*", "Ask"]);
    await p.press("Task");
    await p.type("Door code");
    expect(row()).toEqual(["Note", "Task*", "Event", "Ask"]);
  });

  it("asks for an event's time on the phone, then adds it", async () => {
    const p = phone(() => ({ ok: true, output: { created: true, start: "2099-12-29T09:30" } }));
    await p.type("Dentist");
    await p.press("Event");
    expect(p.send).not.toHaveBeenCalled();
    const time = p.root.querySelector<HTMLInputElement>("input[type=time]")!;
    expect(p.button("Add the event")!.disabled).toBe(true);
    await act(() => { time.value = "09:30"; time.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { p.root.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)); });
    expect(p.send).toHaveBeenCalledWith(expect.objectContaining({ action: "schedule.event.create.v1", input: expect.objectContaining({ title: "Dentist", time: "09:30" }) }), "keep:event");
    expect(p.root.querySelector("form")).toBeNull();
    expect(p.said()).toContain("Added to Schedule for");
  });

  it("keeps the words when it did not go, and says that a yes is waited for when it is", async () => {
    let r: RemoteCommandResult = { ok: false, error: { code: "x", message: "The desktop workspace changed" } };
    const p = phone(() => r);
    await p.type("Door code");
    await p.press("Note");
    expect(p.said()).toBe("The desktop workspace changed. Your words are still here.");
    expect(p.root.querySelector("textarea")?.value).toBe("Door code");
    r = { ok: true, status: "pending" } as RemoteCommandResult;
    await p.press("Note");
    expect(p.said()).toBe("It waits for your yes, under Needs you.");
  });

  it("still asks the Agent, and on the computer itself stays the box it was", async () => {
    const p = phone(() => ({ ok: true, output: {} }));
    await p.type("What is due this week?");
    await p.press("Ask");
    expect(p.send).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.ask.v1", input: { prompt: "What is due this week?" } }), "remote-prompt");
    const here = phone(() => ({ ok: true }), { via: "mini" });
    await here.type("Door code");
    expect(here.button("Note")).toBeUndefined();
    expect(here.button("Send")).toBeTruthy();
  });
});
