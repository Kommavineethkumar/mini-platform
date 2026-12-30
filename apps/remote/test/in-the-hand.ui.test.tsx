// @vitest-environment happy-dom
// Remote in the hand: nothing typed is lost to a slip, an action that reads says what it read, and what is said stays long enough.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerOf } from "../src/answer";
import { schemaFields } from "../src/model";
import type { RemoteActionSchema } from "../src/protocol";
import { ActionSheet } from "../src/ui/ActionSheet";
import { ActionsList } from "../src/ui/Deck";
import { Kept, KeptWords } from "../src/ui/kept";
import { Mobile } from "../src/ui/Mobile";
import { PairEntry } from "../src/ui/PairEntry";
import { SetTimer } from "../src/ui/RunningNow";
import { noticeMs, type RemoteCtl, type SheetRequest } from "../src/ui/state";
import { snapshot } from "./fixtures";

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const button = (words: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words || b.getAttribute("aria-label") === words)!;
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });

describe("the form of an action", () => {
  const action: RemoteActionSchema = { id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", input: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } } as never;
  const req: SheetRequest = { appId: "dev.mini.notes", actionId: action.id, title: action.title, action, key: "act:x" };
  const setup = (run = vi.fn(async () => ({ ok: true }))) => ({ source: {}, setSheet: vi.fn(), sheetAgain: vi.fn(), run }) as unknown as RemoteCtl;
  const open = (ctl: RemoteCtl) => act(() => render(<ActionSheet ctl={ctl} req={req} />, root));
  const shut = () => act(() => render(null, root));
  const field = () => root.querySelector<HTMLInputElement>("input[type=text], textarea")!;

  it("closed by a slip, it has its words back, with a way to start over", () => {
    const ctl = setup();
    open(ctl);
    expect(root.textContent).not.toContain("What you typed is back.");
    type(field(), "Ask Ben for");
    shut();
    open(ctl);
    expect(field().value).toBe("Ask Ben for");
    expect(root.querySelector(".sheet-back")?.textContent).toContain("What you typed is back.");
    act(() => button("Start over").click());
    expect(field().value).toBe("");
    shut();
    open(ctl);
    expect([field().value, root.querySelector(".sheet-back")]).toEqual(["", null]);
  });

  it("Cancel and a run that was sent leave nothing behind, and another Remote has none of it", async () => {
    const ctl = setup();
    open(ctl); type(field(), "One"); act(() => button("Cancel").click()); shut();
    open(ctl); expect(field().value).toBe("");
    type(field(), "Two");
    await act(async () => { root.querySelector("form")!.requestSubmit(); });
    shut();
    open(ctl); expect(field().value).toBe("");
    type(field(), "Three"); shut();
    open(setup()); expect(field().value).toBe("");
  });
});

it("a form does not ask a person for what only a program can know, unless the action needs it", () => {
  const properties = { text: { type: "string" }, expectedWorkspace: { type: "string" }, expectedMark: { type: "string" }, expectedOutput: { type: "string" } };
  expect(schemaFields({ type: "object", properties }).map((f) => f.key)).toEqual(["text", "expectedOutput"]);
  expect(schemaFields({ type: "object", properties, required: ["expectedMark"] }).map((f) => f.key)).toEqual(["expectedMark", "text", "expectedOutput"]);
});

it("a form leaves out what Mini fills in by itself", () => {
  const properties = {
    text: { type: "string", description: "What the note says." }, kinFrom: { type: "string", description: "Kin: the Browser tab the capture came from." }, kinPage: { type: "string", description: "Kin: the page it showed." },
    asked: { type: "string", description: "Mini fills this in. Leave it out." }, chat: { type: "string", description: "Filled in by Mini with the chat this task runs in. Leave it out." },
    zone: { type: "string", description: "If you leave it out, Mini uses the zone of this computer." },
  };
  expect(schemaFields({ type: "object", properties }).map((f) => f.key)).toEqual(["text", "zone"]);
  expect(schemaFields({ type: "object", properties, required: ["asked"] }).map((f) => f.key)).toEqual(["asked", "text", "zone"]);
});

describe("an action that reads", () => {
  it("is put into lines: its own words, or the names of what it lists, never an id", () => {
    expect(answerOf({ ok: true, count: 0, text: "Mini is within your limits.\n\nNothing to do." })).toEqual({ lines: ["Mini is within your limits.", "Nothing to do."], more: 0 });
    expect(answerOf({ notes: [{ id: "n1", title: "Groceries" }, { id: "n2", text: "Call Ben\nabout the file" }] })).toEqual({ lines: ["Groceries", "Call Ben"], more: 0 });
    expect(answerOf({ items: Array.from({ length: 11 }, (_, i) => ({ name: `No ${i}` })) })).toMatchObject({ more: 3 });
    expect(answerOf({ tasks: [] })).toEqual({ lines: ["Nothing there."], more: 0 });
    for (const nothing of [undefined, null, {}, { ok: true }, { ids: [{ id: "a" }] }]) expect(answerOf(nothing)).toBeNull();
  });

  const list = async (via: string, output: unknown) => {
    const read = { id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "worker", input: { type: "object", properties: {} } };
    const others = Array.from({ length: 8 }, (_, i) => ({ id: `a${i}`, title: `Add ${i}`, sideEffect: "local", handler: "ui", input: { type: "object", properties: {} } }));
    const all = [read, ...others];
    const ctl = { via, target: { app: { id: "n", name: "Notes", actions: all, widgets: [] } }, layout: { all }, feedback: {}, isPinned: () => false, haptic() {}, run: vi.fn(async () => ({ ok: true, output })) } as unknown as RemoteCtl;
    await act(() => render(<ActionsList ctl={ctl} />, root));
  };

  it("says under itself what it gave back, until it is closed or something else is run", async () => {
    await list("mini", { notes: [{ title: "Groceries" }, { title: "Plan" }] });
    await act(async () => { button("Run List notes").click(); });
    expect([...root.querySelectorAll(".act-answer li")].map((x) => x.textContent)).toEqual(["Groceries", "Plan"]);
    expect(root.querySelector(".act-row.answered strong")?.textContent).toBe("List notes");
    expect([...root.querySelectorAll('[role="status"]')].map((x) => x.textContent)).toContain("Groceries. Plan");
    await act(async () => { button("Close").click(); });
    expect(root.querySelector(".act-answer")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Run List notes");
    await act(async () => { button("Run List notes").click(); });
    await act(async () => { button("Run Add 1").click(); });
    expect(root.querySelector(".act-answer")).toBeNull();
  });

  it("is found by its name before others that only mention the word", async () => {
    const all = [["Copy a note", "For a list that is used again"], ["Tidy the list", ""], ["List notes", "Pinned first"]].map(([title, description], i) => ({ id: `x${i}`, title, description, sideEffect: "local", handler: "ui", input: {} }));
    const ctl = { via: "mini", target: { app: { id: "n", name: "Notes", actions: all, widgets: [] } }, layout: { all: [...all, ...Array.from({ length: 6 }, (_, i) => ({ ...all[1], id: `y${i}`, title: `Other ${i}` }))] }, feedback: {}, isPinned: () => false, haptic() {} } as unknown as RemoteCtl;
    await act(() => render(<ActionsList ctl={ctl} />, root));
    await type(root.querySelector("input")!, "list");
    expect([...root.querySelectorAll(".act-row strong")].map((x) => x.textContent)).toEqual(["List notes", "Tidy the list", "Copy a note"]);
  });

  it("on a phone the search goes to the top of the screen while it is used, and stays there with few results", async () => {
    const to = vi.fn();
    HTMLElement.prototype.scrollIntoView = to;
    const box = () => root.querySelector<HTMLElement>(".actions")!;
    await list("direct", {});
    const f = () => root.querySelector<HTMLInputElement>("input")!;
    await act(() => { f().dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expect(to).toHaveBeenCalledWith({ block: "start" });
    expect(box().dataset.finding).toBe("");
    await type(f(), "list");
    await act(() => { f().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    expect(box().dataset.finding).toBe("");
    await type(f(), "");
    expect(box().dataset.finding).toBeUndefined();
    act(() => render(null, root));
    to.mockClear();
    await list("mini", {});
    await act(() => { f().dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expect([to.mock.calls.length, box().dataset.finding]).toEqual([0, undefined]);
  });
});

it("what a timer is for stays while another tab is on show, and goes once the timer is set", async () => {
  const words = new KeptWords(), snap = snapshot();
  const ctl = { snapshot: snap, settings: { showTopbarActivities: true }, feedback: {}, haptic() {}, say: vi.fn(), send: vi.fn(async () => ({ ok: true })) } as unknown as RemoteCtl;
  const draw = () => act(() => render(<Kept.Provider value={words}><SetTimer ctl={ctl} onClose={() => {}} /></Kept.Provider>, root));
  const what = () => root.querySelector<HTMLInputElement>('input[aria-label="What it is for"]')!;
  draw(); type(what(), "Pasta"); act(() => render(null, root));
  draw(); expect(what().value).toBe("Pasta");
  await act(async () => { button("10 min").click(); });
  expect(ctl.say).toHaveBeenCalled();
  await act(async () => {});
  expect(what().value).toBe("");
});

it("the bell on the phone says what it did, and goes back when the computer did not take it", async () => {
  const snap = snapshot();
  let ok = true, shown = snap;
  const ctl = {
    via: "direct", source: { send: async () => ({ ok: true }) }, conn: "live", visible: false, settings: { showTopbarActivities: true }, feedback: {}, pins: {}, layout: { topbar: [], pinned: [], quick: [], readers: [], inputs: [], everyday: [], all: [] },
    target: { app: null, following: true, source: "host" }, haptic() {}, isPinned: () => false, say: vi.fn(), patchSnapshot: (f: (s: typeof snap) => typeof snap) => { shown = f(shown); }, send: vi.fn(async () => ({ ok })), get snapshot() { return shown; },
  } as unknown as RemoteCtl;
  await act(() => render(<Mobile ctl={ctl} />, root));
  const was = snap.shell.dnd.enabled;
  await act(async () => { button("Do Not Disturb").click(); });
  expect(ctl.say).toHaveBeenCalledWith(`Do Not Disturb is ${was ? "off" : "on"}`, "ok");
  expect(shown.shell.dnd.enabled).toBe(!was);
  ok = false; shown = snap;
  await act(async () => { button("Do Not Disturb").click(); });
  expect(shown.shell.dnd.enabled).toBe(was);
  expect(ctl.say).toHaveBeenCalledTimes(1);
});

it("sharing that stopped is news, not a wrong code: the boxes are red only for a code that was typed and refused", async () => {
  const pair = vi.fn(async () => { throw Object.assign(new Error("That code is not right."), { status: 400 }); });
  await act(() => render(<PairEntry source={{ pair } as never} error="Sharing was stopped on your computer. Start it again there, then enter the new code." />, root));
  expect(root.querySelector(".field-err")).toBeNull();
  expect(root.querySelector(".pair-news")?.textContent).toMatch(/^Sharing was stopped/);
  expect(root.querySelector('[aria-invalid="true"]')).toBeNull();
  const boxes = () => root.querySelectorAll<HTMLInputElement>("input");
  await act(async () => { const b = boxes()[0]!; b.value = "K7QX29MF"; b.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(pair).toHaveBeenCalled());
  await act(async () => {});
  expect(root.querySelector(".field-err")?.textContent).toBe("That code is not right.");
  expect(root.querySelector('[aria-invalid="true"]')).not.toBeNull();
});

it("a notice stays long enough to be read, and longer when something went wrong", () => {
  expect(noticeMs("Allowed once", "ok")).toBe(3500);
  expect(noticeMs("That did not work.", "err")).toBe(6000);
  expect(noticeMs("x".repeat(120), "info")).toBe(8400);
  expect(noticeMs("x".repeat(900), "err")).toBe(10_000);
});
