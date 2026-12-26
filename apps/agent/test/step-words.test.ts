// What a step says to a person: no field or tool names, no counts of nothing, addresses without their scheme
// (core/prompt.ts `summarize` and `stepTitle`, core/virtual-names.ts `toolNameWords`, core/failureWords.ts).
import { describe, expect, it } from "vitest";
import { plainFailure } from "../src/core/failureWords";
import { stepTitle, summarize } from "../src/core/prompt";
import { unresolvedNotice, unresolvedSteps } from "../src/core/unresolved";
import type { Step } from "../src/core/types";
import { virtualActionId } from "../src/core/gate";
import { VIRTUAL_TOOLS } from "../src/core/virtual";
import { stepTitleWords, toolNameWords } from "../src/core/virtual-names";

describe("a step's line", () => {
  it("never counts a page's missing dialogs, and says no for none", () => {
    expect(summarize({ ok: true, tabId: "t1", prompts: [] })).toBe("Done");
    expect(summarize({ prompts: [{}] })).toBe("1 prompt");
    expect(summarize({ notes: [] })).toBe("No notes");
    expect(summarize({ skipped: [], ids: ["a"] })).toBe("1 id");
    expect(summarize({ added: 1, skipped: [] })).toBe("Done");
    expect(summarize([])).toBe("No items");
  });
  it("reads a field's name as words, and never lists names", () => {
    expect(summarize({ closedIds: ["a", "b"] })).toBe("2 closed ids");
    expect(summarize({ ok: true, tabId: "t1" })).toBe("Done");
  });
  it("names a page by its site and path", () => {
    const t = (url: string) => stepTitle({ title: "Open a page", id: "browser.navigate.v1" }, "browser.navigate.v1", { url });
    expect(t("http://harbour.test:8099/quay")).toBe("Open a page · harbour.test:8099/quay");
    expect(t("https://www.example.com/")).toBe("Open a page · example.com");
    expect(stepTitle({ title: "Run a command", id: "terminal.run.v1" }, "terminal.run.v1", { sessionId: "s_1", command: "ls -la" })).toBe("Run a command · ls -la");
    expect(t("file:///tmp/a")).toBe("Open a page · file:///tmp/a");
  });
});

describe("a tool's name", () => {
  it("is words for every tool of the loop's own", () => {
    for (const name of VIRTUAL_TOOLS) expect(toolNameWords(name), name).toMatch(/^[A-Z][a-z -]+$/);
    expect(toolNameWords("activate_tools")).toBe("Look up more tools");
  });
  it("is words for a made-up one too", () => {
    expect(toolNameWords("notes__create__v1")).toBe("Notes create");
    expect(toolNameWords("constructor")).toBe("constructor");
  });
  it("titles a step an older run recorded with the bare name, and leaves any other title", () => {
    expect(stepTitleWords({ kind: "tool", title: "todo" })).toBe("Update the checklist");
    expect(stepTitleWords({ kind: "tool", title: "Update the checklist" })).toBe("Update the checklist");
    expect(stepTitleWords({ kind: "tool", action: "notes.search.v1", title: "todo" })).toBe("todo");
  });
});

describe("what did not happen", () => {
  const step = (action: string, title: string, id: string): Step => ({ id, kind: "tool", action, title, status: "denied", input: { id }, startedAt: 0 });
  it("leaves out the loop's own upkeep and says a repeated one once", () => {
    const steps = [step(virtualActionId("activate_tools"), "Look up more tools", "1"), step(virtualActionId("todo"), "Update the checklist", "2")];
    expect(unresolvedSteps(steps, () => false)).toEqual([]);
    expect(unresolvedNotice(["Send mail (denied)", "Send mail (denied)"])).toBe("This was not done: Send mail (not allowed), 2 times. If the answer says otherwise, go by this.");
  });
  it("says a known failure in plain words and keeps any other", () => {
    expect(plainFailure('This view does not handle "browser.navigate.v1".')).toBe("The app was not ready for this. It may still have been opening.");
    expect(plainFailure("terminal.run.v1 needs sessionId")).toBe("The agent asked for this without everything it needs.");
    for (const raw of ["notes.search.open.v1 does not take query.", "notes.search.open.v1 expects an object as input.", "limit must be a number."]) {
      expect(plainFailure(raw), raw).toBe("The agent asked for this in a way the app does not understand.");
    }
    expect(plainFailure("No installed app provides notes.serach.v1 here.")).toBe("No app here can do this.");
    expect(plainFailure("terminal.run.v1 took longer than 30 s.")).toBe("This took too long.");
    expect(plainFailure("Tool arguments were truncated or were not valid JSON. Retry with concise valid JSON, or split large writes into smaller calls.")).toBe("What the agent asked for did not come through whole.");
    expect(plainFailure("This card does not take a typed answer.")).toBe("This card does not take a typed answer.");
    expect(plainFailure("The printer needs paper")).toBe("The printer needs paper");
    expect(plainFailure("The disk is full.")).toBe("The disk is full.");
  });
});
