// @vitest-environment happy-dom
// "Bring up in a meeting…": what is asked and sent, one press adding one line, Undo after the control is gone, and every way
// Schedule or Notes can be missing or say no.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBringUp, type BringUpHost, type BringUpThing } from "./bringUp";
import { AGENDA_ADD, AGENDA_UNDO, BRING_UP, BRING_UP_UNDO, NEXT_MEETINGS, bringUpInput, canBringUp, everyoneSees, readBroughtUp, readComing, readPutOn, readTakenBack, whenSaid } from "./bringUpModel";

const NOW = new Date(2026, 11, 3, 9, 30).getTime();
const at = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
const review = { key: "ev1@2026-12-03", series: "ev1", title: "Design review", start: at(3, 15), end: at(3, 16), others: true };
const dentist = { key: "me:ev2", title: "Dentist", start: at(4, 9), end: at(4, 10) };
const thing: BringUpThing = { text: "Write the launch post", from: { app: "dev.mini.teamboard", label: "Board", params: { task: "t1" } } };
const LIST = { actions: [NEXT_MEETINGS, BRING_UP, BRING_UP_UNDO].map((id) => ({ id })) };

let list: unknown, answers: Record<string, unknown>;
const heard: Record<string, ((v: never) => void)[]> = {};
function host() {
  return {
    cap: vi.fn(async () => list),
    invoke: vi.fn(async (action: string, _input: unknown) => { const a = answers[action]; if (a instanceof Error) throw a; return typeof a === "function" ? await a() : a; }),
    on: (name: string, fn: (v: never) => void) => { heard[name] = [...(heard[name] ?? []), fn]; return () => { heard[name] = (heard[name] ?? []).filter((f) => f !== fn); }; },
    context: { account: "a", workspace: "ws1" } as { account?: string; workspace?: string },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  } satisfies BringUpHost;
}
let m: ReturnType<typeof host>;
const root = document.createElement("div");
document.body.append(root);
function Thing() {
  const b = useBringUp(m);
  return <>{b.can && <button type="button" onClick={() => b.ask(thing, { x: 10, y: 10 })}>Bring up in a meeting…</button>}{b.menu}</>;
}
const calm = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async () => { await act(async () => render(<Thing />, root)); await calm(); };
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`no ${text}: ${document.body.textContent}`); await act(async () => { b.click(); }); await calm(); };
const menu = () => document.querySelector(".mini-menu");
const asked = (action: string) => m.invoke.mock.calls.filter(([a]) => a === action).map(([, i]) => i);
const tell = async (name: string, v: unknown) => { await act(async () => { for (const f of heard[name] ?? []) f(v as never); }); await calm(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
  for (const k of Object.keys(heard)) delete heard[k];
  list = LIST;
  answers = { [NEXT_MEETINGS]: { status: "ok", output: { meetings: [review, dentist] } }, [BRING_UP]: { status: "ok", output: { id: "b_1", added: true, waiting: true } }, [BRING_UP_UNDO]: { status: "ok", output: { removed: true } } };
  m = host();
});
afterEach(() => { act(() => render(null, root)); vi.useRealTimers(); });

describe("the menu", () => {
  it("is not offered, and asks nothing, without Schedule or Notes or with older ones", async () => {
    for (const l of [null, "x", { actions: [] }, { actions: LIST.actions.slice(1) }, { actions: LIST.actions.slice(0, 2) }]) expect(canBringUp(l)).toBe(false);
    list = { actions: LIST.actions.slice(0, 2) };
    await show();
    expect(root.textContent).toBe("");
    expect(m.invoke).not.toHaveBeenCalled();
    // Installed since: offered once the person is back.
    list = LIST;
    await tell("visibility", true);
    expect(button("Bring up in a meeting…")).toBeTruthy();
  });
  it("asks Schedule only when it is opened, says who sees it, and adds once on one press", async () => {
    await show();
    expect(m.invoke).not.toHaveBeenCalled();
    await press("Bring up in a meeting…");
    expect(asked(NEXT_MEETINGS)).toEqual([{}]);
    expect(menu()?.textContent).toMatch(/Design review.*today 3:00 PM.*Dentist.*tomorrow 9:00 AM.*Only you see it\./);
    expect(document.activeElement?.textContent).toContain("Design review");
    expect(asked(BRING_UP)).toEqual([]);
    const row = button("Design review");
    await act(async () => { row?.click(); row?.click(); });
    await calm();
    expect(asked(BRING_UP)).toEqual([{ ...{ key: "ev1@2026-12-03", series: "ev1", title: "Design review", start: at(3, 15), end: at(3, 16) }, ...thing, expectedWorkspace: "ws1" }]);
    expect(menu()).toBeNull();
    expect(m.ui.toast.mock.calls).toEqual([["Added to Design review, today 3:00 PM", "Undo"]]);
  });
  it("Undo on the message works once, also when what it was pressed on is closed", async () => {
    await show();
    await press("Bring up in a meeting…"); await press("Dentist");
    act(() => render(null, root));
    await tell("command", { name: "toast.action", args: { action: "Open" } });
    expect(asked(BRING_UP_UNDO)).toEqual([]);
    await tell("command", { name: "toast.action", args: { action: "Undo" } });
    await tell("command", { name: "toast.action", args: { action: "Undo" } });
    expect(asked(BRING_UP_UNDO)).toEqual([{ id: "b_1", expectedWorkspace: "ws1" }]);
    expect(m.ui.toast).toHaveBeenLastCalledWith("Taken off the list");
  });
  it("adds nothing once the person is in another workspace", async () => {
    await show();
    await press("Bring up in a meeting…");
    m.context = { account: "a", workspace: "ws2" };
    await press("Design review");
    expect(asked(BRING_UP)).toEqual([]);
    expect(m.ui.toastError).toHaveBeenCalledWith("You are in another workspace now, so nothing was added.");
  });
  it("says it calmly when Schedule does not answer, and when no meeting is coming", async () => {
    answers[NEXT_MEETINGS] = new Error("locked");
    await show();
    await press("Bring up in a meeting…");
    expect(menu()?.textContent).toContain("Schedule did not answer.");
    answers[NEXT_MEETINGS] = { status: "ok", output: { meetings: [] } };
    await press("Try again");
    expect(menu()?.textContent).toContain("You have no meetings in the next four weeks.");
    await press("Open Schedule");
    expect(m.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main" });
    expect(menu()).toBeNull();
  });
  it("passes on why Notes did not add it", async () => {
    answers[BRING_UP] = { status: "error", error: { code: "worker_error", message: "You marked these notes as read only for agents and apps, so nothing was changed." } };
    await show();
    await press("Bring up in a meeting…"); await press("Design review");
    expect(m.ui.toastError).toHaveBeenCalledWith("You marked these notes as read only for agents and apps, so nothing was changed.");
    expect(m.ui.toast).not.toHaveBeenCalled();
  });
});

describe("the shared agenda instead", () => {
  const team = { ...review, shared: true };
  beforeEach(() => {
    list = { actions: [...LIST.actions, { id: AGENDA_ADD }, { id: AGENDA_UNDO }] };
    answers[NEXT_MEETINGS] = { status: "ok", output: { meetings: [team, dentist] } };
    answers[AGENDA_ADD] = { status: "ok", output: { added: true, id: "pt_1" } };
    answers[AGENDA_UNDO] = { status: "ok", output: { removed: true } };
  });
  it("is offered only where a meeting has one, and by a Schedule that can", async () => {
    await show();
    answers[NEXT_MEETINGS] = { status: "ok", output: { meetings: [review, dentist] } };
    await press("Bring up in a meeting…");
    expect(button("shared agenda")).toBeUndefined();
    act(() => render(null, root));
    list = LIST; answers[NEXT_MEETINGS] = { status: "ok", output: { meetings: [team] } };
    await show(); await press("Bring up in a meeting…");
    expect(button("shared agenda")).toBeUndefined();
  });
  it("says who will read which words, lists only those meetings, and sends once", async () => {
    await show(); await press("Bring up in a meeting…");
    expect(menu()?.textContent).toContain("Only you see it.");
    await press("Put it on the shared agenda instead");
    expect(menu()?.textContent).toMatch(/^Put on the agenda of.*Design review.*Everyone who can open the meeting sees “Write the launch post” with your name\./);
    expect(menu()?.textContent).not.toMatch(/Dentist|Only you/);
    expect(document.activeElement?.textContent).toContain("Design review");
    expect(asked(AGENDA_ADD)).toEqual([]);
    await press("Design review");
    expect(asked(AGENDA_ADD)).toEqual([{ key: "ev1@2026-12-03", text: "Write the launch post", task: "t1", expectedWorkspace: "ws1" }]);
    expect(asked(BRING_UP)).toEqual([]);
    expect(m.ui.toast).toHaveBeenLastCalledWith("On the agenda of Design review, today 3:00 PM", "Undo");
    await tell("command", { name: "toast.action", args: { action: "Undo" } });
    expect(asked(AGENDA_UNDO)).toEqual([{ id: "pt_1", text: "Write the launch post", expectedWorkspace: "ws1" }]);
    expect(asked(BRING_UP_UNDO)).toEqual([]);
    expect(m.ui.toast).toHaveBeenLastCalledWith("Taken off the agenda");
  });
  it("goes back to the person's own notes, and starts there each time", async () => {
    await show(); await press("Bring up in a meeting…"); await press("Put it on the shared agenda instead");
    await press("Keep it in your own notes instead");
    expect(menu()?.textContent).toMatch(/Dentist.*Only you see it\./);
    await press("Put it on the shared agenda instead");
    await press("Bring up in a meeting…");
    expect(menu()?.textContent).toContain("Only you see it.");
    await press("Dentist");
    expect(asked(BRING_UP)).toHaveLength(1);
    expect(asked(AGENDA_ADD)).toEqual([]);
  });
  it("puts the keyboard on the first meeting, not on the row above the one that was pressed", async () => {
    answers[NEXT_MEETINGS] = { status: "ok", output: { meetings: [team, { ...team, key: "ev9", title: "Weekly" }] } };
    await show(); await press("Bring up in a meeting…");
    for (const words of ["Put it on the shared agenda instead", "Keep it in your own notes instead"]) {
      act(() => button(words)!.focus());
      // Not in act(), which runs every effect at once: in a window the menu's own care for a row that left has its turn first.
      button(words)!.click();
      await new Promise((r) => setTimeout(r, 80));
      expect(document.activeElement?.textContent).toContain("Design review");
    }
  });
  it("words for what it came to", () => {
    expect(readPutOn({ status: "ok", output: { added: false, there: true } }, "Design review, now")).toEqual({ said: "Already on the agenda of Design review, now" });
    expect(readPutOn({ status: "ok", output: { added: false, message: "That meeting is over." } }, "x")).toEqual({ failed: "That meeting is over." });
    expect(readPutOn({ status: "error", error: { code: "denied_by_rule" } }, "x")).toEqual({ failed: "Your settings do not let this app add to an agenda." });
    expect(readPutOn(null, "x")).toEqual({ failed: "That was not added. Try again." });
    expect(readTakenBack({ status: "ok", output: { removed: false, message: "That point is no longer on the agenda." } }, true)).toBe("That point is no longer on the agenda.");
    expect(readTakenBack(null, true)).toBe("Could not undo that. Open the meeting in Schedule instead.");
    expect(everyoneSees(`${"a".repeat(90)}`)).toContain(`“${"a".repeat(79)}…”`);
  });
});

describe("the answers, checked", () => {
  it("meetings that are odd, over, or too many are left out", () => {
    expect(readComing({ meetings: [null, { ...review, key: "" }, { ...review, end: NOW - 1, start: 1 }, { ...review, start: "3 PM" }, { ...dentist, title: "  A\n b " }, { ...dentist, title: 4 }] }, NOW)?.map((x) => x.title)).toEqual(["A b", "An event"]);
    expect(readComing({ meetings: Array.from({ length: 9 }, () => review) }, NOW)).toHaveLength(5);
    for (const bad of [null, {}, { meetings: "x" }]) expect(readComing(bad, NOW)).toBeNull();
  });
  it("sends nothing Schedule did not need to say", () => {
    expect(Object.keys(bringUpInput({ ...review }, thing, undefined))).toEqual(["key", "series", "title", "start", "end", "text", "from"]);
  });
  it("words for when", () => {
    expect([NOW - 1, at(3, 15), at(4, 9), at(8, 14), at(18, 14)].map((start) => whenSaid({ start }, NOW, "en-US"))).toEqual(["now", "today 3:00 PM", "tomorrow 9:00 AM", "Tue 2:00 PM", "Fri, Dec 18, 2:00 PM"]);
  });
  it("words for what a press came to", () => {
    expect(readBroughtUp({ status: "ok", output: { id: "b_1", added: false } }, "Design review, now")).toEqual({ said: "Already on the list for Design review, now" });
    expect(readBroughtUp({ status: "pending" }, "x")).toEqual({ said: "It waits for your approval in Mini." });
    expect(readBroughtUp({ status: "error", error: { code: "denied_by_rule", message: "rule 7" } }, "x")).toEqual({ failed: "Your settings do not let this app add to your notes." });
    expect(readBroughtUp(null, "x")).toEqual({ failed: "That was not added. Try again." });
    expect(readTakenBack({ status: "ok", output: { removed: false, message: "The line was changed in the notes since, so it stays there." } })).toMatch(/stays there/);
    expect(readTakenBack({ status: "ok", output: {} })).toMatch(/Could not undo/);
  });
});
