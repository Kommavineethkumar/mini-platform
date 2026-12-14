// @vitest-environment happy-dom
// Replay (labs, app setting `labsReplay`): "Scrub the steps", one timeline of every tool step of the chat across turns.
// Moving it picks a step (the turn scrubber follows), the world view reads the world right after it, and a step that
// left Mini is flagged on the track and named in the line under it before anything is pressed. It only reads.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { laterThan, timelineIndex, timelineLine, timelineValueText } from "../src/core/replay-timeline";
import { worldAt, worldSteps, type DiskRead, type WorldCut } from "../src/core/replay-world";
import type { Conversation, ConvItem, FileSnapshot, Run, Step } from "../src/core/types";
import { ReplayWorld } from "../src/ui/ReplayWorld";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const user = (id: string, text: string): ConvItem => ({ kind: "user", id, text, at: 1 });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1, endedAt: 2, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: id, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const snap = (path: string, before: string | undefined, after: string | undefined, at: number): FileSnapshot => ({
  action: "editor.write.v1", app: "dev.mini.editor", path, existed: before !== undefined,
  ...(before !== undefined ? { beforeContent: before } : {}), ...(after !== undefined ? { afterContent: after } : {}), at,
});
const write = (id: string, path: string) => tool(id, "editor.write.v1", { title: `Edit ${path}`, risk: "write_local", input: { path } });
const store = () => ({ get: async () => undefined, set: async () => { throw new Error("the timeline wrote to the store"); } });

// Turn 1 reads a page and makes b.ts; turn 2 rewrites a.ts and sends a mail; turn 3 rewrites a.ts, makes a note whose
// app named its way back, and adds a calendar event with no kept copy.
const runs: Record<string, Run> = {
  r1: run("r1", [tool("m", "model.x", { kind: "model", title: "Thinking" }), tool("p", "browser.read.v1", { title: "Read the invoice page", risk: "read" }), write("w1", "src/b.ts")]),
  r2: run("r2", [write("w1", "src/a.ts"), tool("s1", "mail.send.v1", { title: "Send mail to Dana", risk: "send_publish" })]),
  r3: run("r3", [
    write("w1", "src/a.ts"),
    tool("n1", "notes.create.v1", { title: "Make “Plan”", risk: "write_local", output: { id: "n_plan", undo: { action: "notes.delete.v1", input: { id: "n_plan" } } } }),
    tool("c1", "calendar.add.v1", { title: "Add Pay Northwind on Friday", risk: "write_local" }),
  ]),
};
const conv = (): Conversation => ({
  id: "conv_1", title: "Doc", createdAt: 1, updatedAt: 5, history: [], lastStatus: "done",
  items: [user("m1", "Start the doc"), runItem("i1", "r1"), user("m2", "Rewrite it"), runItem("i2", "r2"), user("m3", "Tidy up"), runItem("i3", "r3")],
  checkpoints: [
    { id: "cp_1", runId: "r1", label: "1", itemCount: 1, historyLength: 0, createdAt: 1, files: [snap("src/b.ts", undefined, "b1", 5)] },
    { id: "cp_2", runId: "r2", label: "2", itemCount: 3, historyLength: 0, createdAt: 2, files: [snap("src/a.ts", "v1", "v2", 10)] },
    { id: "cp_3", runId: "r3", label: "3", itemCount: 5, historyLength: 0, createdAt: 3, files: [snap("src/a.ts", "v2", "v3", 20)] },
  ],
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const settle = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const slider = () => must(root.querySelector<HTMLElement>('.ag-replay-steps-scrub [role="slider"]'), "step slider");
const line = () => root.querySelector(".ag-replay-steps-scrub [role=status]")?.textContent ?? "";

describe("Replay: one timeline of the chat's steps", () => {
  const steps = worldSteps(conv(), runs);

  it("places a cut on the timeline: a picked step, or the end of the turn", () => {
    expect(steps.map((s) => s.id)).toEqual(["r1:p", "r1:w1", "r2:w1", "r2:s1", "r3:w1", "r3:n1", "r3:c1"]);
    expect(timelineIndex(steps, { turn: 1 })).toBe(1);
    expect(timelineIndex(steps, { turn: 2 })).toBe(3);
    expect(timelineIndex(steps, { turn: 3, step: "r3:w1" })).toBe(4);
    expect(timelineIndex(steps, { turn: 3, step: "gone" })).toBe(-1);
    expect(timelineIndex([{ id: "r9:a", turn: 2 }], { turn: 1 })).toBe(-1);
  });

  it("sorts what comes later by what a rewind can do with it", () => {
    const l = laterThan(steps, 1);
    expect([l.files, l.apps, l.stay, l.outside.map((s) => s.id)]).toEqual([2, 1, 1, ["r2:s1"]]);
    expect(laterThan(steps, 3).outside).toEqual([]);
    expect(laterThan(steps, -1).files).toBe(3);
  });

  it("flags the step that left Mini before anything is pressed, in plain words", () => {
    expect(timelineLine(steps, 1)).toBe("After step 2 of 7, in turn 1. 2 later steps changed files that can go back; 1 later step can be taken back through its app; 1 later step kept no copy, so it stays. “Send mail to Dana” can't be taken back: it left Mini.");
    expect(timelineLine(steps, 4)).toBe("After step 5 of 7, in turn 3. 1 later step can be taken back through its app; 1 later step kept no copy, so it stays.");
    expect(timelineLine(steps, 6)).toBe("This is the last step. Move back to see what a rewind to an earlier step would take back.");
    expect(timelineLine([], -1)).toBe("This chat has no tool steps yet.");
    const two = [...steps.slice(0, 4), { ...must(steps[3]), id: "r2:s2", title: "Publish the post" }];
    expect(timelineLine(two, 2)).toBe("After step 3 of 5, in turn 2. “Send mail to Dana” can't be taken back: it left Mini, and so did 1 more step.");
    expect(timelineLine(steps.slice(0, 2), 0)).toBe("After step 1 of 2, in turn 1. 1 later step changed files that can go back.");
    expect(timelineLine([must(steps[0]), { ...must(steps[0]), id: "r1:q" }], 0)).toBe("After step 1 of 2, in turn 1. Nothing after it changed anything a rewind takes back.");
  });

  it("names each point for screen readers with its mark", () => {
    expect(timelineValueText(steps, 3)).toBe("Step 4 of 7, turn 2: “Send mail to Dana”, can't be taken back");
    expect(timelineValueText(steps, 5)).toBe("Step 6 of 7, turn 3: “Make “Plan””, its app can take it back");
    expect(timelineValueText(steps, 0)).toBe("Step 1 of 7, turn 1: “Read the invoice page”, read only");
    expect(timelineValueText(steps, -1)).toBe("Before step 1 of 7");
  });

  it("arrows along the steps across turns: the world view reads each step and the turn follows, writing nothing", async () => {
    const c = conv();
    const calls: WorldCut[] = [];
    const turns: number[] = [];
    const src = { replayWorld: (cv: Conversation, cut: WorldCut) => { calls.push(cut); return worldAt(store(), cv, runs, cut); } };
    let turn = 1;
    const draw = () => render(<ReplayWorld c={src} conv={c} runs={runs} turn={turn} allSteps={steps} onTurn={(t) => { turns.push(t); turn = t; void draw(); }} />, root);
    await act(() => draw());
    await settle();
    // At the end of turn 1: step 2 of 7, with the mail later flagged.
    expect(slider().getAttribute("aria-valuenow")).toBe("2");
    expect(slider().getAttribute("aria-valuetext")).toBe("Step 2 of 7, turn 1: “Edit src/b.ts”, can be taken back");
    expect(line()).toContain("“Send mail to Dana” can't be taken back: it left Mini.");
    // The flag sits on the mail's tick only, and the legend says what it means.
    expect([...root.querySelectorAll(".ag-replay-steps-flag")].map((t) => (t as HTMLElement).dataset.step)).toEqual(["r2:s1"]);
    expect(root.querySelector(".ag-replay-steps-scrub")?.textContent).toContain("marks a step that can't be taken back. Rewind leaves it as it is.");

    // One step on lands in turn 2: the turn scrubber is asked to follow and the world is read after that step.
    await key(slider(), "ArrowRight");
    await settle();
    expect(turns).toEqual([2]);
    expect(calls.at(-1)).toEqual({ turn: 2, step: "r2:w1" });
    expect(slider().getAttribute("aria-valuenow")).toBe("3");
    expect(root.querySelector("#ag-replay-world-h")?.textContent).toBe("The world after “Edit src/a.ts” in turn 2");
    // The picked step offers the existing rewinds, which still ask first; nothing ran.
    await key(slider(), "ArrowRight");
    await settle();
    expect(slider().getAttribute("aria-valuetext")).toBe("Step 4 of 7, turn 2: “Send mail to Dana”, can't be taken back");
    expect(line()).not.toContain("Send mail to Dana” can't");
    // Within a turn the turn does not move; End goes to the last step, Home to the first.
    await key(slider(), "End");
    await settle();
    expect(turns).toEqual([2, 3]);
    expect(calls.at(-1)).toEqual({ turn: 3, step: "r3:c1" });
    expect(line()).toBe("This is the last step. Move back to see what a rewind to an earlier step would take back.");
    await key(slider(), "Home");
    await settle();
    expect(turns).toEqual([2, 3, 1]);
    expect(calls.at(-1)).toEqual({ turn: 1, step: "r1:p" });
    await key(slider(), "ArrowLeft");
    await settle();
    expect(turns).toEqual([2, 3, 1]);
    expect(calls.filter((x) => x.step === "r1:p")).toHaveLength(1);
  });

  it("scrubs with one pointer until that gesture loses capture", async () => {
    const c = conv();
    const cuts: WorldCut[] = [];
    const src = { replayWorld: (cv: Conversation, cut: WorldCut) => { cuts.push(cut); return worldAt(store(), cv, runs, cut); } };
    let turn = 1;
    const draw = () => render(<ReplayWorld c={src} conv={c} runs={runs} turn={turn} allSteps={steps} onTurn={(t) => { turn = t; draw(); }} />, root);
    await act(draw);
    await settle();
    const track = slider();
    vi.spyOn(track, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 60, 10));
    const capture = vi.fn();
    Object.defineProperty(track, "setPointerCapture", { value: capture });
    const point = async (type: string, pointerId: number, clientX: number) => {
      await act(() => { track.dispatchEvent(new PointerEvent(type, { pointerId, clientX, button: 0, pointerType: "touch" })); });
      await settle();
    };

    await point("pointerdown", 1, 20);
    expect(cuts.at(-1)).toMatchObject({ step: "r2:w1" });
    const beforeSecond = cuts.length;
    await point("pointerdown", 2, 50);
    await point("pointermove", 2, 60);
    await point("pointerup", 2, 60);
    expect(cuts).toHaveLength(beforeSecond);
    expect(capture.mock.calls).toEqual([[1]]);

    await point("pointermove", 1, 40);
    expect(cuts.at(-1)).toMatchObject({ step: "r3:w1" });
    await point("lostpointercapture", 1, 40);
    const afterLoss = cuts.length;
    await point("pointermove", 1, 60);
    expect(cuts).toHaveLength(afterLoss);

    await point("pointerdown", 3, 60);
    expect(cuts.at(-1)).toMatchObject({ step: "r3:c1" });
    expect(capture.mock.calls).toEqual([[1], [3]]);
  });

  it("follows the turn scrubber: a new turn puts the timeline at its last step", async () => {
    const c = conv();
    const src = { replayWorld: (cv: Conversation, cut: WorldCut) => worldAt(store(), cv, runs, cut) };
    await act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={3} allSteps={steps} />, root));
    expect(slider().getAttribute("aria-valuenow")).toBe("7");
    await act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={2} allSteps={steps} />, root));
    expect(slider().getAttribute("aria-valuenow")).toBe("4");
  });

  it("is not shown without the chat's steps, or when there are none", async () => {
    const c = conv();
    const src = { replayWorld: (cv: Conversation, cut: WorldCut) => worldAt(store(), cv, runs, cut) };
    await act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={3} />, root));
    expect(root.querySelector(".ag-replay-steps-scrub")).toBeNull();
    await act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={3} allSteps={[]} />, root));
    expect(root.querySelector(".ag-replay-steps-scrub")).toBeNull();
  });
});

it("does not carry a disk comparison into another chat with the same file label", async () => {
  const first = conv();
  const second = { ...conv(), id: "replacement-chat" };
  const src = {
    replayWorld: (cv: Conversation, cut: WorldCut) => worldAt(store(), cv, runs, cut),
    replayReadNow: async (_cv: Conversation, label: string) => ({
      label, state: "changed" as const, at: 1, summary: "Disk check from the old chat.",
    }),
  };
  const button = (text: string) => must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text), text);
  const draw = (c: Conversation) => act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={2} />, root));
  await draw(first);
  await settle();
  await act(async () => { button("Read the file now").click(); });
  expect(root.textContent).toContain("Disk check from the old chat.");
  await draw(second);
  await settle();
  expect(root.textContent).not.toContain("Disk check from the old chat.");
  expect(button("Read the file now").disabled).toBe(false);
});

it.each(["visible", "pending"] as const)("does not carry a %s disk comparison over a newer snapshot in the same chat", async phase => {
  const first = conv();
  const newer = { ...first, checkpoints: first.checkpoints?.map((cp) => cp.id === "cp_3"
    ? { ...cp, files: [snap("src/a.ts", "v2", "newer checkpoint", 21)] } : cp) };
  let finish!: (value: DiskRead) => void;
  const held = new Promise<DiskRead>(resolve => { finish = resolve; });
  const old: DiskRead = { label: "src/a.ts", state: "changed", at: 1, summary: "Compared to the earlier checkpoint." };
  const current: DiskRead = { label: "src/a.ts", state: "same", at: 2, summary: "Compared to the newer checkpoint." };
  const read = vi.fn(async (cv: Conversation) => cv === first ? phase === "pending" ? held : old : current);
  const src = { replayWorld: (cv: Conversation, cut: WorldCut) => worldAt(store(), cv, runs, cut), replayReadNow: read };
  const draw = (c: Conversation) => act(() => render(<ReplayWorld c={src} conv={c} runs={runs} turn={2} />, root));
  const file = () => [...root.querySelectorAll(".ag-replay-world-file")].find(el => el.querySelector(".p")?.textContent === "src/a.ts");
  const readButton = () => file()?.querySelector<HTMLButtonElement>(".ag-replay-world-disk button");
  await draw(first);
  await vi.waitFor(() => expect(readButton()?.textContent?.trim()).toBe("Read the file now"));
  await act(() => readButton()?.click());
  expect(read).toHaveBeenCalledExactlyOnceWith(first, "src/a.ts", expect.any(Map));
  if (phase === "visible") await vi.waitFor(() => expect(file()?.textContent).toContain(old.summary));
  else expect(readButton()?.disabled).toBe(true);

  try {
    await draw(newer);
    expect(file()?.textContent).not.toContain(old.summary);
    expect(readButton()?.textContent?.trim()).toBe("Read the file now");
    expect(readButton()?.disabled).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    const button = must(readButton(), "fresh disk check");
    await act(() => { button.click(); button.click(); });
    await vi.waitFor(() => expect(file()?.textContent).toContain(current.summary));
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith(newer, "src/a.ts", expect.any(Map));
  } finally { await act(async () => { finish(old); await held; }); }
  expect(file()?.textContent).toContain(current.summary);
  expect(file()?.textContent).not.toContain(old.summary);
});

it("keeps a prior disk comparison labelled as last confirmed until a fresh read succeeds", async () => {
  const current = conv();
  let fail!: (reason: Error) => void;
  const held = new Promise<DiskRead>((_, reject) => { fail = reject; });
  const earlier: DiskRead = { label: "src/a.ts", state: "changed", at: 1, summary: "Earlier disk comparison." };
  const next: DiskRead = { label: "src/a.ts", state: "same", at: 2, summary: "New disk comparison." };
  const read = vi.fn().mockResolvedValueOnce(earlier).mockReturnValueOnce(held).mockResolvedValueOnce(next);
  const src = { replayWorld: (cv: Conversation, cut: WorldCut) => worldAt(store(), cv, runs, cut), replayReadNow: read };
  const file = () => [...root.querySelectorAll(".ag-replay-world-file")].find(el => el.querySelector(".p")?.textContent === "src/a.ts");
  const button = () => file()?.querySelector<HTMLButtonElement>(".ag-replay-world-disk button");
  await act(() => render(<ReplayWorld c={src} conv={current} runs={runs} turn={2} />, root));
  await vi.waitFor(() => expect(button()?.textContent?.trim()).toBe("Read the file now"));
  try {
    await act(() => button()?.click());
    await vi.waitFor(() => expect(file()?.textContent).toContain(earlier.summary));
    await act(() => { button()?.click(); button()?.click(); });
    expect(read).toHaveBeenCalledTimes(2);
    expect(file()?.textContent).toContain("Last confirmed comparison: Earlier disk comparison.");
    expect(button()?.disabled).toBe(true);
    await act(async () => { fail(new Error("Fixture disk read unavailable")); await held.catch(() => undefined); });
    expect(file()?.textContent).not.toContain(earlier.summary);
    expect(file()?.textContent).toContain("Fixture disk read unavailable");
    await act(() => button()?.click());
    await vi.waitFor(() => expect(file()?.textContent).toContain(next.summary));
    expect(file()?.textContent).not.toContain("Last confirmed comparison:");
    expect(file()?.textContent).not.toContain(earlier.summary);
    expect(read).toHaveBeenCalledTimes(3);
  } finally { fail(new Error("Fixture finished")); await held.catch(() => undefined); }
});
