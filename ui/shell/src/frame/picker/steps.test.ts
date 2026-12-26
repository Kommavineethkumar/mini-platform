// The words and the hand-over of a command with several steps, and how one is edited. Pure.
import { describe, expect, it } from "vitest";
import type { LauncherOwnCommand } from "@mini/types/launcherSettings";
import { fillInput, ownCommandRows, ownHasInput, ownSentence } from "./rows";
import { readStepJob, stoppedWords, type StepJob } from "./steps";

const ADD = { id: "books.add.v1", appId: "dev.t.books", appName: "Books", title: "Add", sideEffect: "local" } as never;
const START: Extract<LauncherOwnCommand, { do: "steps" }> = { id: "start", title: "Start my day", icon: "calendar", do: "steps", steps: [
  { do: "run", action: "books.add.v1", input: { title: "Dune" } },
  { do: "link", url: "https://a.example/?q={input}" },
  { do: "ask", prompt: "Plan {input}\nand more" },
] };

describe("a command of several steps", () => {
  it("says how many there are, and each one whole on a line of its own", () => {
    expect(ownCommandRows([START])[0].sub).toBe("3 steps");
    expect(ownCommandRows([{ ...START, madeBy: { kind: "agent", name: "Agent" } }])[0].sub).toBe("Made by Agent · 3 steps");
    expect(ownSentence(START, [ADD])).toBe('It does 3 things, one after another:\n1. It runs “Add” in Books with {"title":"Dune"}.\n2. It opens https://a.example/?q={input}\n3. It asks the agent: “Plan {input}\nand more”');
  });

  it("takes one text for every step that uses it, escaped in an address", () => {
    expect(ownHasInput(START)).toBe(true);
    expect(ownHasInput({ do: "steps", steps: START.steps.slice(0, 1) })).toBe(false);
    expect(fillInput(START, "a&b").steps.slice(1)).toEqual([{ do: "link", url: "https://a.example/?q=a%26b" }, { do: "ask", prompt: "Plan a&b\nand more" }]);
  });
});

describe("what a command of several steps says when it stops", () => {
  const job = (n: number): StepJob => ({ title: "Start", steps: Array.from({ length: n }, () => ({ do: "link", url: "https://a.example" })) });
  it.each([
    [2, 0, "“Start” stopped at step 1 of 2, X: no. Step 2 was not started."],
    [3, 1, "“Start” stopped at step 2 of 3, X: no. Step 1 is done. Step 3 was not started."],
    [5, 2, "“Start” stopped at step 3 of 5, X: no. Steps 1 and 2 are done. Steps 4 and 5 were not started."],
    [8, 4, "“Start” stopped at step 5 of 8, X: no. Steps 1 to 4 are done. Steps 6 to 8 were not started."],
    [2, 1, "“Start” stopped at step 2 of 2, X: no. Step 1 is done."],
  ])("of %i, after %i", (n, at, says) => { expect(stoppedWords(job(n), at, "X", "no.")).toBe(says); });
});

describe("the hand-over from the floating launcher", () => {
  it("takes only what is a list of steps, and never reads a yes that was not given", () => {
    const run = { do: "run", action: "a.b", appId: "dev.t.books", input: {} };
    expect(readStepJob({ kind: "steps", title: "T", steps: [run, { ...run, asked: "yes" }] })?.steps.map((s) => s.do === "run" && s.asked)).toEqual([false, false]);
    expect(readStepJob({ title: "T", steps: [run, { ...run, asked: true }] })?.steps[1]).toMatchObject({ asked: true });
    for (const bad of [{ title: "T" }, { title: 1, steps: [run, run] }, { title: "T", steps: [run] }, { title: "T", steps: [run, { do: "run", action: "a.b" }] }, { title: "T", steps: [run, { do: "link", url: "javascript:1" }] }]) expect(readStepJob(bad)).toBeNull();
  });
});
