// @vitest-environment happy-dom
// The row under an answer that is a list of things to do or one moment (ui/AnswerNext.tsx): when it shows, and what each press opens.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, Run } from "../src/core/types";
import { AnswerNext } from "../src/ui/AnswerNext";

const LIST = "## Next steps\n\n1. Ask Priya to confirm the dates\n2. Send the signed copy\n3. Pay the deposit by Friday";
const MOMENT = "Your dentist appointment is on 29 December at 15:00.";
const BOTH = [{ id: "teamboard.task.create.v1" }, { id: "schedule.event.create.v1" }];
const chat = { id: "conv_1", title: "Flat", items: [{ kind: "user", id: "m1", text: "What is left?", at: 1 }, { kind: "run", id: "i1", runId: "r1", at: 1 }] } as Conversation;
const run = (over: Partial<Run> = {}) => ({ id: "r1", status: "done", steps: [], sources: [], origin: "ui", ...over }) as unknown as Run;

let root: HTMLElement;
const openView = vi.fn(), send = vi.fn(async (_: unknown) => ({ ok: true }));
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 15, 0)); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.useRealTimers(); vi.clearAllMocks(); });
const show = (reply: string, r = run(), actions: { id: string }[] | undefined = BOTH) => act(() => render(
  <AnswerNext c={{ state: { actions, conv: chat }, mini: { ui: { openView }, intents: { send } } } as never} run={r} reply={reply} chat={chat} itemId="i1" sources={[]} />, root));
const buttons = () => [...root.querySelectorAll("button")];
const press = (words: string) => act(async () => { buttons().find((b) => b.textContent === words)?.click(); });
const back = { view: "main", params: { conversationId: "conv_1", seamItem: "i1", seam: true } };

describe("under an answer", () => {
  it("offers its things to do to Board, as a list to check, or the whole answer to any app", async () => {
    await show(LIST);
    expect(buttons().map((b) => b.textContent)).toEqual(["Make 3 tasks", "Send to…"]);
    await press("Make 3 tasks");
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.teamboard", view: "main", slot: "pane", params: { intent: "share.text", from: "dev.mini.agent", data: {
      text: "- [ ] Ask Priya to confirm the dates\n- [ ] Send the signed copy\n- [ ] Pay the deposit by Friday", title: "Next steps", back } } });
    await press("Send to…");
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ intent: "share.text", choose: true, data: { text: LIST, title: "Next steps", back } }));
  });
  it("offers its moment to Schedule, and says which", async () => {
    await show(MOMENT);
    expect(buttons().map((b) => b.textContent)).toEqual(["Add to Schedule"]);
    expect(root.querySelector(".muted")?.textContent).toContain("29");
    await press("Add to Schedule");
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.schedule", view: "main", slot: "pane", params: { intent: "create.event", from: "dev.mini.agent", data: {
      title: "Dentist appointment", start: "2026-12-29T15:00", notes: MOMENT, back } } });
  });
  it("shows nothing for any other answer, without the app, for a run that made them itself, or one that stopped", async () => {
    await show("Yes, that works.");
    expect(root.innerHTML).toBe("");
    await show(LIST, run(), [{ id: "notes.create.v1" }]);
    expect(root.innerHTML).toBe("");
    await show(LIST, run(), []); // not listed yet
    expect(root.innerHTML).toBe("");
    await show(LIST, run({ steps: [{ id: "s", action: "teamboard.task.create.v1", status: "ok" }] as never }));
    expect(root.innerHTML).toBe("");
    await show(MOMENT, run({ steps: [{ id: "s", action: "schedule.event.create.v1", status: "ok" }] as never }));
    expect(root.innerHTML).toBe("");
    await show(LIST, run({ status: "stopped" }));
    expect(root.innerHTML).toBe("");
    // An ask that was turned down made nothing.
    await show(LIST, run({ steps: [{ id: "s", action: "teamboard.task.create.v1", status: "denied" }] as never }));
    expect(buttons()).toHaveLength(2);
  });
});
