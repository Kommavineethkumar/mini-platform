// @vitest-environment happy-dom
// One family of durations across the chat, the panel and the inspector: "under 1s", "9s", "1m 05s", "1h 02m", the Agents
// list's own words (`tookWords`, `elapsedWords`), for ended times and for live clocks alike. A precise form stays for
// trace and timing tables. Also a sub-task row's title cut on a word.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Step } from "../src/core/types";
import { elapsedWords, tookWords } from "../src/ui/agents/family";
import { dur, preciseDur } from "../src/ui/common";
import { subTaskTitle } from "../src/ui/parts";
import { LiveDur, clockWords } from "../src/ui/run/RunClock";

describe("dur: how long something took, in the Agents list's words", () => {
  const cases: [number, string][] = [
    [0, "under 1s"], [999, "under 1s"], [1000, "1s"], [9_500, "9s"], [59_000, "59s"], [59_999, "59s"],
    [60_000, "1m 00s"], [65_000, "1m 05s"], [3_599_000, "59m 59s"], [3_600_000, "1h 00m"], [3_720_000, "1h 02m"],
  ];
  it.each(cases)("%i ms reads %s", (ms, words) => {
    expect(dur(ms)).toBe(words);
    // The same function as the Agents list's: never a second formatter.
    expect(dur(ms)).toBe(tookWords(ms));
  });
  it("says nothing for a length that is not one", () => {
    expect(dur(-1)).toBe("");
    expect(dur(Number.NaN)).toBe("");
    expect(dur(Number.POSITIVE_INFINITY)).toBe("");
  });
  it("preciseDur keeps the tenth of a second, for traces and timing tables", () => {
    expect(preciseDur(340)).toBe("340 ms");
    expect(preciseDur(9_500)).toBe("9.5 s");
    expect(preciseDur(13_000)).toBe("13 s");
    expect(preciseDur(123_000)).toBe("2 min 3 s");
    expect(preciseDur(-1)).toBe("");
  });
});

describe("live clocks tick in the same words", () => {
  it("clockWords: whole seconds floored while it counts; 'under 1s' only once ended", () => {
    expect(clockWords(0)).toBe("0s");
    expect(clockWords(999)).toBe("0s");
    expect(clockWords(9_999)).toBe("9s");
    expect(clockWords(65_000)).toBe("1m 05s");
    expect(clockWords(3_600_000)).toBe("1h 00m");
    expect(clockWords(Number.NaN)).toBe("0s");
    expect(clockWords(400, true)).toBe("under 1s");
    expect(clockWords(9_400, true)).toBe("9s");
    expect(clockWords(65_000)).toBe(elapsedWords(65_000));
  });

  let root: HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers();
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
    vi.useRealTimers();
  });

  it("LiveDur counts up as '9s', '1m 05s', never '0:09'", async () => {
    vi.setSystemTime(100_000);
    await act(() => render(<LiveDur from={100_000} live label="Elapsed time" />, root));
    const timer = root.querySelector('[role="timer"]');
    expect(timer?.textContent).toBe("0s");
    expect(timer?.getAttribute("aria-label")).toBe("Elapsed time");
    await act(() => { vi.advanceTimersByTime(9_000); });
    expect(timer?.textContent).toBe("9s");
    await act(() => { vi.advanceTimersByTime(56_000); });
    expect(timer?.textContent).toBe("1m 05s");
  });

  it("an ended LiveDur stands still in the ended words", async () => {
    await act(() => render(<LiveDur from={1000} to={1400} live={false} />, root));
    expect(root.textContent).toBe("under 1s");
    await act(() => render(<LiveDur from={1000} to={10_000} live />, root));
    expect(root.textContent).toBe("9s");
  });

  it("two clocks from one start, mounted at different moments, tick together", async () => {
    vi.setSystemTime(10_250);
    const a = document.createElement("div");
    const b = document.createElement("div");
    root.append(a, b);
    await act(() => render(<LiveDur from={9_500} live />, a));
    await act(() => { vi.advanceTimersByTime(400); });
    await act(() => render(<LiveDur from={9_500} live />, b));
    for (const step of [500, 700, 900, 1000]) {
      await act(() => { vi.advanceTimersByTime(step); });
      expect(a.textContent).toBe(b.textContent);
    }
    render(null, a);
    render(null, b);
  });
});

describe("a sub-task row's title", () => {
  const base = (o: Partial<Step>): Pick<Step, "title" | "input" | "subRunId" | "virtual"> => ({ title: "", subRunId: "s1", virtual: "delegate", ...o });
  const task = "List every note and say which ones are still open. Report the titles of the open ones.";
  it("cuts the task the engine cut mid-word back to a whole word, with an ellipsis", () => {
    const title = `Explore · ${task.slice(0, 70)}`;
    expect(title.endsWith("titles o")).toBe(true);
    expect(subTaskTitle(base({ title, input: { task } }))).toBe("Explore · List every note and say which ones are still open. Report the titles…");
  });
  it("an engine cut on a space keeps every word", () => {
    const title = `Explore · ${task.slice(0, 66)}`;
    expect(subTaskTitle(base({ title, input: { task } }))).toBe("Explore · List every note and say which ones are still open. Report the…");
  });
  it("leaves a whole task, a step that hands nothing off, and a title it cannot match as they are", () => {
    expect(subTaskTitle(base({ title: "Explore · Count notes", input: { task: "Count notes" } }))).toBe("Explore · Count notes");
    expect(subTaskTitle({ title: "Read a fil", input: { task: "Read a file" } })).toBe("Read a fil");
    expect(subTaskTitle(base({ title: "Subtask for Atlas", input: { task } }))).toBe("Subtask for Atlas");
    expect(subTaskTitle(base({ title: "Explore · Lis", input: {} }))).toBe("Explore · Lis");
  });
  it("reads a task with line breaks the way the engine flattened it", () => {
    const multi = "Find the notes\nthat mention plumbing and summarise each of them in one line for me please";
    const flat = multi.replace(/\s+/g, " ");
    expect(subTaskTitle(base({ title: `Worker · ${flat.slice(0, 70)}`, input: { task: multi } }))).toBe("Worker · Find the notes that mention plumbing and summarise each of them in one…");
  });
});
