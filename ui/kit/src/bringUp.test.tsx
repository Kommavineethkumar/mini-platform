// @vitest-environment happy-dom
// "Bring up in a meeting…": what is asked and sent, one press adding one line, Undo after the control is gone, and every way
// Schedule or Notes can be missing or say no.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBringUp, type BringUpHost, type BringUpThing } from "./bringUp";
import { askAgain } from "./oneAsk";
import { BRING_UP, BRING_UP_UNDO, NEXT_MEETINGS, SHARE_POINT, SHARE_POINT_UNDO, bringUpInput, canBringUp, canShare, readBroughtUp, readComing, readShared, readTakenBack, whenSaid } from "./bringUpModel";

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
    collab: undefined as BringUpHost["collab"],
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

describe("for everyone in the meeting", () => {
  const team = { ...review, sees: "Asha, Ben and Priya" };
  const UNDOES = { name: "toast.action", args: { action: "Undo" } };
  const checked = () => [...document.querySelectorAll('.mini-menu [aria-current="true"]')].map((b) => b.textContent);
  beforeEach(() => {
    list = { actions: [...LIST.actions, { id: SHARE_POINT }, { id: SHARE_POINT_UNDO }] };
    answers[NEXT_MEETINGS] = { status: "ok", output: { meetings: [team, dentist] } };
    answers[SHARE_POINT] = { status: "ok", output: { added: true, id: "p~1~u1", version: 7 } };
    answers[SHARE_POINT_UNDO] = { status: "ok", output: { removed: true } };
  });

  it("opens on the person's own notes, also after the shared list was chosen, and one press on a meeting still adds there", async () => {
    await show();
    await press("Bring up in a meeting…");
    expect(checked()).toEqual(["Only my notes"]);
    expect(document.activeElement?.textContent).toContain("Design review");
    expect(menu()?.textContent).toContain("Only you see it.");
    await press("Everyone in the meeting");
    expect(checked()).toEqual(["Everyone in the meeting"]);
    await press("Design review");
    await press("Bring up in a meeting…");
    expect(checked()).toEqual(["Only my notes"]);
    await press("Design review");
    expect([asked(SHARE_POINT).length, asked(BRING_UP).length]).toEqual([1, 1]);
  });

  it("says who will see it before the press, offers only meetings with such a list, and sends the words and the meeting alone", async () => {
    let done = (_: unknown) => {};
    answers[SHARE_POINT] = () => new Promise((r) => { done = r; });
    await show();
    await press("Bring up in a meeting…"); await press("Everyone in the meeting");
    expect(menu()?.textContent).toMatch(/Design review.*Asha, Ben and Priya will see it.*It goes under What to talk about, with your name\. Anyone who can open this schedule can see it\.$/);
    expect(menu()?.textContent).not.toContain("Dentist");
    expect(asked(SHARE_POINT)).toEqual([]);
    const row = button("Design review");
    await act(async () => { row?.click(); row?.click(); }); await calm();
    expect(menu()?.textContent).toBe("Adding it for everyone in Design review…");
    expect(asked(SHARE_POINT)).toEqual([{ key: "ev1@2026-12-03", series: "ev1", start: at(3, 15), text: "Write the launch post", expectedWorkspace: "ws1" }]);
    await act(async () => { done({ status: "ok", output: { added: true, id: "p~1~u1", version: 7 } }); }); await calm();
    expect(menu()).toBeNull();
    expect(asked(BRING_UP)).toEqual([]);
    expect(m.ui.toast.mock.calls).toEqual([["Added for everyone in Design review, today 3:00 PM", "Undo"]]);
    await tell("command", UNDOES); await tell("command", UNDOES);
    expect(asked(SHARE_POINT_UNDO)).toEqual([{ id: "p~1~u1", version: 7, expectedWorkspace: "ws1" }]);
    expect(asked(BRING_UP_UNDO)).toEqual([]);
    expect(m.ui.toast).toHaveBeenLastCalledWith("Taken off the list");
  });

  it("offers somebody who may only look their own notes alone: the shared list is the team's", async () => {
    m.collab = { teamScope: () => ({ capabilities: { canWrite: false } }) };
    await show();
    await press("Bring up in a meeting…");
    expect(button("Everyone in the meeting")).toBeUndefined();
  });

  it("a double click on the choice shares nothing, wherever its second press lands", async () => {
    await show();
    await press("Bring up in a meeting…"); await press("Everyone in the meeting");
    await act(async () => { button("Design review")?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 })); }); await calm();
    expect(asked(SHARE_POINT)).toEqual([]);
    expect(menu()).toBeTruthy();
  });

  it("is not offered by a Schedule from before it, or where no coming meeting has a list the person may add to", async () => {
    answers[NEXT_MEETINGS] = { status: "ok", output: { meetings: [review, dentist] } };
    await show();
    await press("Bring up in a meeting…");
    expect(button("Everyone in the meeting")).toBeUndefined();
    act(() => render(null, root));
    askAgain(m);
    answers[NEXT_MEETINGS] = { status: "ok", output: { meetings: [team] } };
    list = LIST;
    await show();
    await press("Bring up in a meeting…");
    expect(button("Everyone in the meeting")).toBeUndefined();
    expect(canShare(LIST)).toBe(false);
  });

  it("passes on why it was not added, and that it waits while offline", async () => {
    answers[SHARE_POINT] = { status: "ok", output: { added: false, message: "That meeting is over, so nothing was added. Choose a later one." } };
    await show();
    await press("Bring up in a meeting…"); await press("Everyone in the meeting"); await press("Design review");
    expect(m.ui.toastError).toHaveBeenCalledWith("That meeting is over, so nothing was added. Choose a later one.");
    expect(m.ui.toast).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
    expect(readShared({ status: "ok", output: { added: true, waits: true, id: "p", message: "You are offline." } }, "x")).toEqual({ said: "You are offline.", undo: { id: "p" } });
    expect(readShared({ status: "ok", output: { added: false, id: "p" } }, "Design review, now")).toEqual({ said: "Already on the list for Design review, now" });
    expect(readShared({ status: "pending" }, "x")).toEqual({ said: "It waits for your approval in Mini." });
    expect(readShared({ status: "error", error: { code: "denied_by_rule", message: "rule 7" } }, "x")).toEqual({ failed: "Your settings do not let this app add to a meeting's shared list." });
    for (const odd of [null, { status: "ok" }, { status: "ok", output: { added: "yes", id: 4 } }, new Error("no")]) expect(readShared(odd, "x")).toEqual({ failed: "That was not added. Try again." });
    expect(readTakenBack(null, true)).toBe("Could not undo that. Open the meeting in Schedule instead.");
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
