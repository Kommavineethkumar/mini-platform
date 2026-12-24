// What the topbar and sidebar say about a running agent: the current step, never "N of <step budget>".
import { describe, expect, it } from "vitest";
import { endedText } from "../src/platform/common";
import { createUiPlatform, islandText } from "../src/platform/ui";
import type { Run } from "../src/core/types";

const run = (steps: { kind: "tool" | "model"; title: string; status: string }[]) => ({ id: "r1", title: "Book a table", steps }) as unknown as Run;

describe("islandText", () => {
  it("names the step that is running instead of a count against the step budget", () => {
    expect(islandText("Book a table · 3 of 25", [run([{ kind: "tool", title: "Open example.com", status: "ok" }, { kind: "tool", title: "Click “Reserve”", status: "running" }])])).toBe("Book a table · Click “Reserve”");
  });
  it("says the run is deciding the next step between tool calls, and working before the first one", () => {
    expect(islandText("Book a table · 1 of 25", [run([{ kind: "tool", title: "Open example.com", status: "ok" }, { kind: "model", title: "m", status: "running" }])])).toBe("Book a table · deciding the next step");
    expect(islandText("Book a table · 0 of 25", [run([])])).toBe("Book a table · working");
    expect(islandText("Book a table · 0 of 25", [])).toBe("Book a table · working");
  });
  it("leaves every other line alone", () => {
    for (const t of ["Book a table · starting", "Book a table · waiting for you", "Allow notes.create.v1?", "Book a table · done"]) expect(islandText(t, [run([])])).toBe(t);
  });
});

describe("the line a run ends with", () => {
  const second = { id: "r2", conversationId: "c1", title: "What is still open?", steps: [] } as unknown as Run;
  it("names the chat while it is on screen, so the shell knows it for the chat in front", () => {
    const seen = (r: Run) => (r.conversationId === "c1" ? "Spring launch" : undefined);
    for (const how of ["done", "failed", "stopped"]) expect(endedText(`What is still open? · ${how}`, [second], seen)).toBe(`Spring launch · ${how}`);
    expect(endedText("What is still open? · done", [second], () => undefined)).toBe("What is still open? · done");
    expect(endedText("What is still open? · working", [second], seen)).toBe("What is still open? · working");
    expect(endedText("Another run · done", [second], seen)).toBe("Another run · done");
  });
  it("is what the view gives the shell", () => {
    const said: string[] = [];
    const platform = createUiPlatform({
      mini: { context: { workspace: "w" }, ui: { island: (_s: string, text: string) => said.push(text) } } as never, token: "", hostUrl: "",
      onEvent: () => {}, onBudget: async () => "stop", chatOnScreen: () => "Spring launch",
    });
    platform.emit({ type: "run", run: second });
    platform.emit({ type: "island", state: "done", text: "What is still open? · done" });
    expect(said).toEqual(["Spring launch · done"]);
  });
});
