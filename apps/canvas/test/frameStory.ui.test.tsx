// @vitest-environment happy-dom
// The story so far in Where this frame went (Trail, Labs; src/FrameWhereMark.tsx, MadeMark.tsx, frameWhere.ts `frameStory`): under the
// rows, "How it got here" opens the story of the frame (the review, the app, the talk, who is in it now), newest first, each step with
// its time where this device recorded one and the same Open as its row. Collapsed by default; Up and Down reach its toggle and steps.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRef, render } from "preact";
import { act } from "preact/test-utils";
import { keepTrailStoryOpen } from "@mini/kit";
import type { WorkTalk } from "@mini/sdk";
import { MadeMarks, type ShownMark } from "../src/MadeMark";
import type { ShapeId } from "../src/model";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const KEY = "abcdefgh12345678";
const NOW = 1_900_000_000_000;
const MIN = 60_000;
const mark = (o: Partial<ShownMark> = {}): ShownMark => ({
  frame: "f:1" as ShapeId, app: "Tally", at: NOW - 30 * MIN, project: "p1",
  talked: { key: KEY, sent: [] }, talkAt: NOW - 5 * MIN, review: { title: "Sign-up idea", key: "sk3tchK3yABCDEFG" }, ...o,
});

describe("the story so far under Where this frame went", () => {
  const root = document.createElement("div");
  document.body.append(root);
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); document.documentElement.lang = "en"; localStorage.clear(); keepTrailStoryOpen("frame", false); });
  afterEach(() => { vi.useRealTimers(); render(null, root); for (const n of document.querySelectorAll('[role="dialog"]')) n.remove(); });
  const tick = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const show = async (marks: ShownMark[], ask: () => Promise<WorkTalk> = async () => ({ state: "started", cards: 5, done: 3 })) => {
    const s = { open: vi.fn(), openReview: vi.fn(), openTalk: vi.fn(), ask: vi.fn(ask) };
    await act(async () => {
      render(<MadeMarks marks={marks} layer={createRef()} place={() => {}} open={s.open} askTalk={s.ask} openReview={s.openReview} openTalk={s.openTalk}
        askLive={async () => 3} />, root);
    });
    await act(async () => { must(root.querySelector<HTMLButtonElement>("button.made-mark"), "mark").click(); });
    await tick();
    return s;
  };
  const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Where this frame went"]'), "panel");
  const toggle = () => must(panel().querySelector<HTMLButtonElement>(".mini-trail-story-toggle"), "toggle");
  const steps = () => [...panel().querySelectorAll<HTMLElement>(".mini-trail-story-step")];
  const key = (k: string) => act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });

  it("is one quiet, collapsed section at the bottom of the panel, adding no button to the board", async () => {
    await show([mark()]);
    expect(root.querySelectorAll(".made-pins button")).toHaveLength(1);
    expect(toggle().textContent).toBe("How it got here");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(steps()).toHaveLength(0);
  });

  it("opens to the frame's story, newest first: who is in the talk now, the talk, the app, the review", async () => {
    await show([mark()]);
    await act(async () => { toggle().click(); });
    expect(steps().map((s) => [s.dataset.app, s.querySelector(".mini-trail-story-text")?.textContent])).toEqual([
      ["creative", "Live in Creative · 3 here"],
      ["creative", "Differences sent to Creative to talk over"],
      ["builder", "App made in Builder · Tally"],
      ["creative", "Sketch sent to Creative for review"],
    ]);
    // Times only where recorded: the talk this device sent, the board's made mark; the review sent elsewhere has none.
    expect(steps().map((s) => s.querySelector("time")?.textContent ?? null)).toEqual([null, "5 minutes ago", "30 minutes ago", null]);
    // The hand-offs between apps show on the line.
    expect(steps().map((s) => s.hasAttribute("data-handoff"))).toEqual([false, true, true, false]);
    expect(steps()[0]?.getAttribute("aria-current")).toBe("step");
  });

  it("opens each step's place through the row's own action", async () => {
    const s = await show([mark()]);
    await act(async () => { toggle().click(); });
    const opens = steps().map((st) => st.querySelector<HTMLButtonElement>(".mini-trail-story-act"));
    expect(opens.map((b) => b?.getAttribute("aria-label"))).toEqual([
      "Open the talk about the differences in Creative", "Open the talk about the differences in Creative", "Open Tally in Builder", "Open the review in Creative",
    ]);
    await act(async () => { opens[2]?.click(); });
    expect(s.open).toHaveBeenCalledWith("p1");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("every step has its moment: the sketch sent to Builder sits before the app, dated, with no action of its own", async () => {
    await show([mark({ sentAt: NOW - 45 * MIN, reviewAt: NOW - 60 * MIN })]);
    await act(async () => { toggle().click(); });
    expect(steps().map((s) => [s.dataset.app, s.querySelector(".mini-trail-story-text")?.textContent, s.querySelector("time")?.textContent ?? null])).toEqual([
      ["creative", "Live in Creative · 3 here", null],
      ["creative", "Differences sent to Creative to talk over", "5 minutes ago"],
      ["builder", "App made in Builder · Tally", "30 minutes ago"],
      ["builder", "Sketch sent to Builder", "45 minutes ago"],
      ["creative", "Sketch sent to Creative for review", "1 hour ago"],
    ]);
    const sent = must(steps()[3], "sent step");
    expect(sent.querySelector(".mini-trail-story-act")).toBeNull();
    // Within Builder the line is quiet; from the review in Creative to it, a hand-off.
    expect(steps().map((s) => s.hasAttribute("data-handoff"))).toEqual([false, true, false, true, false]);
    expect(sent.querySelector("time")?.getAttribute("dateTime")).toBe(new Date(NOW - 45 * MIN).toISOString());
    // A step without an action is not a stop for the keys: Down from the app's Open goes on to the review's.
    must(steps()[2]?.querySelector<HTMLButtonElement>(".mini-trail-story-act"), "app open").focus();
    key("ArrowDown");
    expect(document.activeElement).toBe(steps()[4]?.querySelector(".mini-trail-story-act"));
  });

  it("says Creative has not confirmed the talk while it has not answered, in the kit's words", async () => {
    await show([mark({ review: undefined })], () => new Promise(() => {}));
    await act(async () => { toggle().click(); });
    const talk = must(steps().find((s) => s.textContent?.includes("Differences sent")), "talk step");
    expect(talk.querySelector(".mini-trail-story-meta")?.textContent).toBe("Creative review not confirmed · 5 minutes ago");
  });

  it("joins the panel's Up and Down: from the last row's action to the toggle, then the steps", async () => {
    await show([mark()]);
    const rowActs = [...panel().querySelectorAll<HTMLButtonElement>(".mini-trail-where-act")];
    rowActs.at(-1)?.focus();
    key("ArrowDown");
    expect(document.activeElement).toBe(toggle());
    await act(async () => { toggle().click(); });
    key("ArrowDown");
    expect(document.activeElement).toBe(steps()[0]?.querySelector(".mini-trail-story-act"));
  });
});
