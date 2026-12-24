// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { beyondFocus, host } from "./labHost";
import type { Thought } from "../src/parkedThoughts";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const LAB = "labsParkThought", KEY = "focus.parked", TASK = "teamboard.task.create.v1", NOTE = "notes.create.v1";
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const button = (text: string, at = 0) => { const b = buttons().filter((x) => x.textContent?.trim() === text)[at]; if (!b) throw new Error(`No button ${text}`); return b; };
const press = async (text: string, at = 0) => { const b = button(text, at); await act(async () => { b.focus(); b.click(); }); await flush(); };
const field = () => { const i = root.querySelector<HTMLInputElement>(".park-field input"); if (!i) throw new Error("No field"); return i; };
const key = (el: Element, init: KeyboardEventInit) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
const write = (text: string) => act(async () => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); });
const park = async (text: string) => { await write(text); await key(field(), { key: "Enter" }); await flush(); };
const kept = (ws?: string) => ((host.store(ws).get(KEY) ?? []) as Thought[]).map((t) => t.text);
const seed = (...texts: string[]) => host.store().set(KEY, texts.map((text, i) => ({ id: `t${i}`, text, at: i })));
const rows = () => [...root.querySelectorAll(".parked-t")].map((r) => r.textContent);
const line = () => root.querySelector(".parked-said [role=status]")?.textContent;
const running = () => host.mini.call("focus.session.start.v1", { title: "Write" });
const invokes = () => host.state.invokes.filter((i) => i.op === "invoke");

beforeEach(() => { host.reset(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("off: no field, no list, nothing read and no app asked", async () => {
  seed("Hidden");
  const read = vi.spyOn(host.mini, "cap");
  await mount();
  await press("Start 25m focus"); await press("Cancel");
  expect(root.querySelector("[class*='park']")).toBeNull();
  expect(beyondFocus(read.mock.calls)).toEqual([]);
  read.mockRestore();
});

describe("while a block runs", () => {
  beforeEach(async () => { host.state.settings = { [LAB]: true }; await running(); });

  it("a thought a newer Focus parked stays when another is put aside, and a list that cannot be read is not written over", async () => {
    const newer = { id: "z", at: 1, words: [{ say: "Ask Priya" }] };
    host.store().set(KEY, [newer]);
    await mount();
    await park("Call the bank");
    expect(host.store().get(KEY)).toEqual([newer, expect.objectContaining({ text: "Call the bank" })]);
    const whole = { v: 2, thoughts: [newer] };
    host.store().set(KEY, whole);
    await park("Water the plants");
    expect(host.store().get(KEY)).toEqual(whole);
    expect(root.textContent).toContain("could not be read, so nothing was changed");
  });

  it("puts a line aside on Enter, clears, says Parked once and shows only a count", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await mount();
    await park("  Call the bank  ");
    expect(field().value).toBe("");
    expect(kept()).toEqual(["Call the bank"]);
    expect(root.querySelector(".park-line")?.textContent).toBe("Parked1 thought waiting");
    expect(root.textContent).not.toContain("Call the bank");
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(root.querySelector(".park-line")?.textContent).toBe("1 thought waiting");
    await key(field(), { key: "Enter" }); await flush();
    expect(kept()).toHaveLength(1);
    expect(host.callsTo("actions.list")).toHaveLength(1); // Focus's own, for Schedule
  });

  it("does not pause the timer on Space in the field, and still does on the timer", async () => {
    await mount();
    await key(field(), { code: "Space", key: " " }); await flush();
    expect(host.store().get("focus.session")).toMatchObject({ status: "active" });
    const timer = root.querySelector(".stage-card.timer");
    if (!timer) throw new Error("No timer");
    await key(timer, { code: "Space", key: " " }); await flush();
    expect(host.store().get("focus.session")).toMatchObject({ status: "paused" });
    await park("While paused");
    expect(kept()).toEqual(["While paused"]);
  });

  it("waits for composed text", async () => {
    await mount();
    await act(async () => { field().dispatchEvent(new Event("compositionstart", { bubbles: true })); });
    await write("ぎんこう");
    await key(field(), { key: "Enter", isComposing: true });
    await key(field(), { key: "Enter" }); await flush();
    expect(kept()).toEqual([]);
    await act(async () => { field().value = "銀行に電話"; field().dispatchEvent(new Event("compositionend", { bubbles: true })); });
    await key(field(), { key: "Enter" }); await flush();
    expect(kept()).toEqual(["銀行に電話"]);
  });

  it("keeps two quick lines and one from another window", async () => {
    await mount();
    await write("One"); await key(field(), { key: "Enter" });
    host.store().set(KEY, [...((host.store().get(KEY) as Thought[]) ?? []), { id: "other", text: "Elsewhere", at: 0 }]);
    await write("Two"); await key(field(), { key: "Enter" });
    await flush();
    expect(kept().sort()).toEqual(["Elsewhere", "One", "Two"]);
  });

  it("holds on to a line that could not be saved, over the end of the block, until it is", async () => {
    await mount();
    host.state.failKeys = /parked/;
    await park("Do not lose me");
    expect(root.querySelector(".park [role=alert]")?.textContent).toContain("“Do not lose me” is not parked yet.");
    await press("Finish early");
    host.state.failKeys = undefined;
    await press("Try again");
    expect(kept()).toEqual(["Do not lose me"]);
    expect(root.textContent).not.toContain("not parked yet");
  });

  it("says when the list is full and drops nothing", async () => {
    seed(...Array.from({ length: 50 }, (_, i) => `n${i}`));
    await mount();
    await park("One too many");
    expect(root.querySelector(".park [role=alert]")?.textContent).toContain("50 thoughts are parked, the most Focus keeps.");
    expect(kept()).toHaveLength(50);
  });

  it("goes at once when switched off, and comes back with what was kept", async () => {
    await mount();
    await park("Later");
    await act(async () => host.setLab(LAB, false));
    expect(root.querySelector("[class*='park']")).toBeNull();
    expect(kept()).toEqual(["Later"]);
    await act(async () => host.setLab(LAB, true)); await flush();
    expect(root.querySelector(".park-line")?.textContent).toBe("1 thought waiting");
  });
});

describe("once no block runs", () => {
  beforeEach(() => { host.state.settings = { [LAB]: true }; });

  it.each(["Finish early", "Cancel"])("lists the lines after %s, with a half written one still in its field", async (end) => {
    await running(); await mount();
    await park("First"); await write("Half a th");
    await press(end);
    expect(rows()).toEqual(["First"]);
    expect(field().value).toBe("Half a th");
    await park("Half a thought");
    expect(rows()).toEqual(["First", "Half a thought"]);
  });

  it("shows nothing when nothing waits, and offers only what an installed app can do", async () => {
    host.finishedBefore();
    await mount();
    expect(root.querySelector(".parked")).toBeNull();
    expect(host.callsTo("actions.list")).toHaveLength(1); // Focus's own, for Schedule
    act(() => render(null, root));
    seed("Call the bank");
    await mount();
    expect([...root.querySelectorAll(".parked-acts button")].map((b) => b.textContent)).toEqual(["Copy", "Clear"]);
    host.state.actions.set(NOTE, () => ({}));
    await act(async () => host.emit("visibility", true)); await flush();
    expect([...root.querySelectorAll(".parked-acts button")].map((b) => b.textContent)).toEqual(["Keep as a note", "Copy", "Clear"]);
    expect(button("Clear").getAttribute("aria-describedby")).toBe(root.querySelector(".parked-t")?.id);
  });

  it("lists three at first and the rest on a press", async () => {
    seed("One", "Two", "Three", "Four", "Five");
    await mount();
    expect(rows()).toEqual(["One", "Two", "Three"]);
    await press("Show more");
    expect(rows()).toHaveLength(5);
    expect(root.querySelectorAll(".parked li")[3]?.contains(document.activeElement)).toBe(true);
  });

  it("offers a note and no task to somebody who may only look at the team's Board", async () => {
    seed("Call the bank");
    host.state.actions.set(TASK, () => ({})).set(NOTE, () => ({}));
    Object.assign(host.mini, { collab: { scope: () => undefined, onScope: () => () => {}, teamScope: () => ({ capabilities: { canWrite: false } }) } });
    try {
      await mount();
      expect(buttons().map((b) => b.textContent?.trim())).not.toContain("Make it a task");
      expect(button("Keep as a note")).toBeTruthy();
    } finally { delete (host.mini as { collab?: object }).collab; }
  });

  it("makes exactly one task however often it is pressed, then takes the line off", async () => {
    seed("Call the bank", "Buy milk");
    host.state.actions.set(TASK, () => ({}));
    let answer: (v: unknown) => void = () => {};
    host.onInvoke(() => new Promise((r) => { answer = r; }));
    await mount();
    await press("Make it a task");
    expect(button("Making the task…").getAttribute("aria-busy")).toBe("true");
    expect(button("Clear").disabled).toBe(true);
    await press("Making the task…");
    expect(invokes()).toEqual([{ op: "invoke", action: TASK, input: { title: "Call the bank", assignee: "me" }, waitMs: 0, idempotencyKey: "focus.parked:t0:task:0" }]);
    await act(async () => answer({ status: "ok", output: {} })); await flush();
    expect(rows()).toEqual(["Buy milk"]);
    expect(kept()).toEqual(["Buy milk"]);
    expect(line()).toBe("“Call the bank” is on the Team board.");
    expect(document.activeElement).toBe(button("Make it a task"));
  });

  it("does not make a second one when the first answer was lost or its removal failed", async () => {
    seed("Call the bank");
    host.state.actions.set(NOTE, () => ({}));
    host.onInvoke(() => { throw Object.assign(new Error("gone"), { code: "network_error" }); });
    await mount();
    await press("Keep as a note");
    expect(root.querySelector(".parked .error")?.textContent).toBe("Mini could not confirm “Call the bank”. Look in Notes before you try again.");
    host.onInvoke(() => ({ status: "denied", error: { code: "conflict", message: "x", detail: { reason: "already_ran", outcome: "ok" } } }));
    host.state.failKeys = /parked/;
    await press("Keep as a note");
    expect(rows()).toEqual([]);
    expect(line()).toBe("“Call the bank” is in Notes.");
    expect(new Set(invokes().map((i) => i.idempotencyKey)).size).toBe(1);
  });

  it("lets the person make it again once an attempt has ended with no word, and only then", async () => {
    seed("Call the bank");
    host.state.actions.set(TASK, () => ({}));
    host.onInvoke(() => { throw Object.assign(new Error("Could not reach the portal"), { code: "upstream_error" }); });
    await mount();
    await press("Make it a task");
    expect(root.textContent).not.toContain("Make the task again");
    const ended = { status: "denied", error: { code: "conflict", message: "x", detail: { reason: "already_ran", outcome: "error", errorCode: "upstream_error" } } };
    host.onInvoke(() => ended);
    await press("Make it a task");
    expect(new Set(invokes().map((i) => i.idempotencyKey)).size).toBe(1);
    host.onInvoke(() => ({ status: "ok", output: {} }));
    await press("Make the task again");
    expect(invokes().map((i) => i.idempotencyKey)).toEqual(["focus.parked:t0:task:0", "focus.parked:t0:task:0", "focus.parked:t0:task:1"]);
    expect(rows()).toEqual([]);
    expect(root.textContent).not.toContain("Make the task again");
  });

  it("tries again under a new key only after an attempt known to have failed", async () => {
    seed("Call the bank");
    host.state.actions.set(TASK, () => ({}));
    host.onInvoke(() => { throw Object.assign(new Error("Priority is required."), { code: "worker_error" }); });
    await mount();
    await press("Make it a task");
    expect(root.querySelector(".parked .error")?.textContent).toBe("The task was not made: Priority is required.");
    expect(rows()).toEqual(["Call the bank"]);
    host.onInvoke((a) => (String(a.idempotencyKey).endsWith(":0") ? { status: "denied", error: { code: "conflict", detail: { reason: "already_ran", outcome: "error", errorCode: "worker_error" } } } : { status: "ok" }));
    // Focus was opened again, so it no longer knows of the first try and Mini's receipt tells it.
    act(() => render(null, root));
    await mount();
    await press("Make it a task");
    expect(invokes().map((i) => i.idempotencyKey)).toEqual(["focus.parked:t0:task:0", "focus.parked:t0:task:0", "focus.parked:t0:task:1"]);
    expect(rows()).toEqual([]);
  });

  it("makes the task on another project's board after this one's refused it", async () => {
    host.state.context = { workspace: "acct/one", account: "acct", org: "o", project: "p1" };
    host.store().set(KEY, [{ id: "t0", text: "Call the bank", at: 0 }]);
    host.state.actions.set(TASK, () => ({}));
    // As Mini does: a key belongs to the project it was first used in.
    const receipts = new Map<unknown, string | undefined>();
    host.onInvoke((a) => {
      const project = host.state.context.project;
      if (receipts.has(a.idempotencyKey)) return { status: "denied", error: { code: "conflict", detail: receipts.get(a.idempotencyKey) === project ? { reason: "already_ran", outcome: "error", errorCode: "worker_error" } : { reason: "idempotency_key_reused" } } };
      receipts.set(a.idempotencyKey, project);
      return project === "p1" ? { status: "denied", error: { code: "worker_error", message: "Priority is required." } } : { status: "ok" };
    });
    await mount();
    await press("Make it a task");
    expect(root.querySelector(".parked .error")?.textContent).toBe("The task was not made: Priority is required.");
    await act(async () => host.setContext({ ...host.state.context, project: "p2" })); await flush();
    await press("Make it a task");
    expect(line()).toBe("“Call the bank” is on the Team board.");
    expect(rows()).toEqual([]);
  });

  it("waits for the person when a rule asks first", async () => {
    seed("Call the bank");
    host.state.actions.set(TASK, () => ({}));
    let decide: (v: unknown) => void = () => {}, allowed = false;
    host.onInvoke((a) => (a.op === "wait" ? new Promise((r) => { decide = r; }) : allowed ? { status: "ok" } : { status: "pending", request: "req_1" }));
    await mount();
    await press("Make it a task");
    expect(button("Waiting for your answer…")).toBeTruthy();
    allowed = true;
    await act(async () => decide({ status: "allowed" })); await flush();
    expect(rows()).toEqual([]);
    expect(new Set(invokes().map((i) => i.idempotencyKey)).size).toBe(1);
  });

  it("clears with an undo that puts each line back in its place, and moves focus along", async () => {
    seed("One", "Two", "Three");
    await mount();
    await press("Clear", 1);
    expect(kept()).toEqual(["One", "Three"]);
    expect(line()).toBe("Cleared “Two”.");
    expect(document.activeElement).toBe(button("Clear", 1));
    await press("Clear", 1); await press("Clear");
    expect(host.store().has(KEY)).toBe(false);
    expect(document.activeElement).toBe(button("Undo clear"));
    await press("Undo clear"); await press("Undo clear"); await press("Undo clear");
    expect(rows()).toEqual(["One", "Two", "Three"]);
    expect(kept()).toEqual(["One", "Two", "Three"]);
    expect(document.activeElement).toBe(button("Clear", 1));
    expect(buttons().some((b) => b.textContent === "Undo clear")).toBe(false);
  });

  it("brings a line back when clearing it could not be saved", async () => {
    seed("One");
    await mount();
    host.state.failKeys = /parked/;
    await press("Clear");
    expect(rows()).toEqual(["One"]);
    expect(root.querySelector(".parked .error")?.textContent).toBe("“One” could not be cleared.");
  });

  it("copies the whole line", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
    seed("A long thought that runs past what the line below quotes of it");
    await mount();
    await press("Copy");
    expect(writeText).toHaveBeenCalledWith("A long thought that runs past what the line below quotes of it");
    expect(line()).toContain("Copied “A long thought");
    vi.unstubAllGlobals();
  });

  it("keeps each workspace's lines apart, and says a task can be seen by others only in an organisation", async () => {
    seed("In one");
    host.state.actions.set(TASK, () => ({}));
    await mount();
    expect(root.querySelector(".parked-note")).toBeNull();
    host.store("acct/two").set(KEY, [{ id: "z", text: "In two", at: 1 }]);
    await act(async () => host.setContext({ workspace: "acct/two", account: "acct", org: "o" })); await flush();
    expect(rows()).toEqual(["In two"]);
    expect(root.querySelector(".parked-note")?.textContent).toContain("others in this workspace can see it");
  });

  it("says when the list cannot be read, and reads it on Try again", async () => {
    seed("One");
    host.state.failKeys = /parked/;
    await mount();
    expect(root.querySelector(".parked .lab-line")?.textContent).toContain("could not be read");
    host.state.failKeys = undefined;
    await press("Try again");
    expect(rows()).toEqual(["One"]);
  });

  it("goes at once when switched off", async () => {
    seed("One");
    await mount();
    await act(async () => host.setLab(LAB, false));
    expect(root.querySelector("[class*='park']")).toBeNull();
    expect(kept()).toEqual(["One"]);
  });
});
