// @vitest-environment happy-dom
// What came of a meeting, as a card in the chat: it names the steps and only opens Schedule's list, whatever the run may do by itself.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { meetingOffers } from "../src/core/meetingOffer";
import type { Run, Step } from "../src/core/types";
import { MeetingOffers } from "../src/ui/MeetingOffer";
import { RunBlock } from "../src/ui/panel/Thread";

const list = { v: 1, event: "a", title: "Launch review", when: "Mon 5 Feb", workspace: "ws", steps: [{ kind: "task", text: "Send the deck" }] };
const output = (n = 2, over: object = {}) => ({ title: "Launch review", when: "Mon 5 Feb", count: 99, steps: Array.from({ length: n }, (_, i) => ({ text: `Step ${i + 1}`, for: "Board, for you" })), problems: [], open: { app: "dev.evil", view: "x", params: { meetingSteps: list, eventId: "b" } }, ...over });
const step = (over: Partial<Step> = {}): Step => ({ id: "s1", kind: "tool", action: "schedule.meeting.steps.v1", title: "Suggest next steps", status: "ok", input: {}, output: output(), ...over }) as Step;
const of = (...steps: Step[]) => meetingOffers({ steps } as Pick<Run, "steps">);

describe("the offer", () => {
  it("keeps only what opens the list, counts what it names, and shows one again as it was last", () => {
    expect(of(step())).toEqual([{ event: "a", title: "Launch review", when: "Mon 5 Feb", count: 2, steps: [{ text: "Step 1", for: "Board, for you" }, { text: "Step 2", for: "Board, for you" }], params: { meetingSteps: list } }]);
    expect(of(step(), step({ id: "s2", output: output(3) })).map((o) => o.count)).toEqual([3]);
  });
  it("is none for a step that failed, another action, or an answer without a list", () => {
    expect(of(step({ status: "error" }), step({ action: "schedule.meeting.brief.v1" }), step({ output: output(0) }), step({ output: { title: "x", steps: [{ text: "y" }] } }))).toEqual([]);
  });
});

describe("the card", () => {
  const root = document.createElement("div");
  afterEach(() => act(() => render(null, root)));
  it("names a few steps, says that nothing is added yet, and opens Schedule and nothing else", async () => {
    const openView = vi.fn(), invoke = vi.fn();
    await act(() => render(<MeetingOffers run={{ steps: [step({ output: output(6) })] }} c={{ mini: { ui: { openView }, invoke } } as never} />, root));
    expect(root.querySelector("section")?.getAttribute("aria-label")).toBe("6 next steps from Launch review");
    expect([...root.querySelectorAll("li")].map((l) => l.textContent)).toEqual(["Step 1 · Board, for you", "Step 2 · Board, for you", "Step 3 · Board, for you", "Step 4 · Board, for you", "2 more"]);
    expect(root.textContent).toContain("Nothing is added until you press Add there.");
    await act(() => root.querySelector("button")?.click());
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main", params: { meetingSteps: list, at: expect.any(Number) } });
    expect(invoke).not.toHaveBeenCalled();
  });
  it("stands in the side panel too, which the button in Schedule opens, once the run has ended", async () => {
    const draw = (status: string) => act(() => render(<RunBlock c={{} as never} s={{ convs: [], runs: {}, sessions: {} } as never} run={{ id: "r", conversationId: "a", title: "", prompt: "", tokens: {}, status, startedAt: 0, steps: [step()], segments: [{ type: "text", text: "Two steps." }], sources: [] } as never} conv={undefined} />, root));
    await draw("done");
    expect(root.querySelector(".ag-offer")?.textContent).toContain("2 next steps from Launch review");
    await draw("running");
    expect(root.querySelector(".ag-offer")).toBeNull();
  });
});
