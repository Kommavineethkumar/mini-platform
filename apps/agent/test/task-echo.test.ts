import { describe, expect, it } from "vitest";
import { echoesOwnTask, hasOwnToolWork } from "../src/core/task-echo";

const own = "Search through all available files to find the user's passport number. Look in all folders and files for any document that might contain passport information. Report back the passport number if found, or explain what you searched.";

describe("echoesOwnTask", () => {
  it("sees a reworded copy of the sub-agent's own task", () => {
    expect(echoesOwnTask(own, "Search through all available files in the workspace to find any document that might contain passport information. Look in all folders and files. Report the passport number if found.")).toBe(true);
    expect(echoesOwnTask(own, own)).toBe(true);
  });

  it("lets a narrower part of the task through", () => {
    expect(echoesOwnTask(own, "Read reports/daily-2024-06-01.txt and list every number in it.")).toBe(false);
    expect(echoesOwnTask(own, "Find the passport number in notes.")).toBe(false);
  });

  it("lets an unrelated task through", () => {
    expect(echoesOwnTask(own, "Summarise the open pull requests of the billing repository and list their reviewers.")).toBe(false);
  });

  it("does not judge tasks too short to compare", () => {
    expect(echoesOwnTask("Find it", "Find it")).toBe(false);
    expect(echoesOwnTask("", "Search every folder for the passport number")).toBe(false);
  });
});

describe("hasOwnToolWork", () => {
  it("counts a finished app call, whether it worked or failed", () => {
    expect(hasOwnToolWork([{ kind: "tool", status: "ok" }])).toBe(true);
    expect(hasOwnToolWork([{ kind: "tool", status: "error" }])).toBe(true);
  });
  it("does not count the loop's own tools, refused calls or model steps", () => {
    expect(hasOwnToolWork([])).toBe(false);
    expect(hasOwnToolWork([
      { kind: "tool", virtual: "delegate", status: "ok" },
      { kind: "tool", status: "denied" },
      { kind: "model", status: "ok" },
    ])).toBe(false);
  });
});
