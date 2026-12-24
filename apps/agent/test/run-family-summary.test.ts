import { describe, expect, it } from "vitest";
import type { FanoutChild, Step } from "../src/core/types";
import { changesLine, runChanges } from "../src/ui/run/summary";
import { exploreCounts, familySummary, isExplore, stepFamily } from "../src/ui/run/model";
import { headFamilies } from "../src/ui/parts";
import type { Run } from "../src/core/types";

const tool = (id: string, extra: Partial<Step> = {}): Step => ({ id, kind: "tool", name: "files.read.v1", status: "done", ...extra }) as Step;
const child = (id: string): FanoutChild => ({ id, subRunId: `r_${id}`, task: `task ${id}`, status: "done", startedAt: 0 }) as FanoutChild;

describe("familySummary", () => {
  it("counts one call that fans out to sub-agents as that many sub-tasks", () => {
    expect(familySummary([tool("p", { name: "agent.delegate.parallel.v1", virtualKind: "fanout", children: [child("t1"), child("t2")] } as Partial<Step>)])).toBe("2 sub-tasks");
    expect(familySummary([tool("d", { virtual: "delegate" } as Partial<Step>)])).toBe("1 sub-task");
  });
});

// Clicking and typing on a page act on it; they are not pages looked at. The folded block's head and the footer under the
// reply then name the same thing the same way.
const page = (id: string, action: string, extra: Partial<Step> = {}): Step => ({ id, kind: "tool", action, status: "ok", risk: "read", startedAt: 0, ...extra }) as Step;

describe("page actions are not pages looked at", () => {
  it.each(["click", "type", "press", "fill", "fill_form", "select"])("files browser.%s.v1 as an action on a page", (verb) => {
    const st = page("a", `browser.${verb}.v1`, { risk: "write_external" });
    expect(stepFamily(st)).toBe("page");
    expect(isExplore(st)).toBe(false);
  });

  it.each(["open", "navigate", "snapshot", "read", "screenshot", "scroll", "wait_for"])("keeps browser.%s.v1 as a look at a page", (verb) => {
    const st = page("a", `browser.${verb}.v1`);
    expect(stepFamily(st)).toBe("read");
    expect(isExplore(st)).toBe(true);
  });

  const steps = [
    page("o", "browser.navigate.v1"), page("r", "browser.read.v1"),
    ...["c1", "c2", "c3", "c4"].map((id) => page(id, "browser.click.v1", { risk: "write_external" })),
    page("t", "browser.type.v1", { risk: "write_external" }), page("p", "browser.press.v1", { risk: "write_external" }),
  ];

  it("counts looks and actions apart", () => {
    expect(exploreCounts(steps.filter((s) => stepFamily(s) === "read"))).toBe("2 pages");
    expect(familySummary(steps)).toBe("2 reads, 6 actions on pages");
    expect(familySummary([page("c", "browser.click.v1")])).toBe("1 action on a page");
  });

  it("words the folded block's head as a phrase that agrees with the footer", () => {
    expect(headFamilies(steps)).toBe("Looked at 2 pages · 6 actions on pages");
    expect(headFamilies(steps.slice(0, 2))).toBe("Looked at 2 pages");
    expect(headFamilies([page("n", "browser.navigate.v1")])).toBe("Looked at 1 page");
    // A page that did not open was not looked at.
    const missed = { ...page("m", "browser.navigate.v1"), status: "error" as const };
    expect(headFamilies([missed])).toBe("1 page not opened");
    expect(headFamilies([page("n", "browser.navigate.v1"), missed])).toBe("Looked at 1 page · 1 page not opened");
    const run = { status: "done", startedAt: 0, endedAt: 1, steps, files: [], children: [] } as unknown as Run;
    expect(changesLine(runChanges(run))).toBe("6 actions on pages");
  });
});

describe("exploreCounts names what was read", () => {
  const read = (id: string, action: string, input?: unknown): Step => ({ id, kind: "tool", action, title: action, status: "ok", startedAt: 1, endedAt: 2, input });
  it("calls a note a note and a file a file", () => {
    expect(exploreCounts([read("a", "notes.get.v1"), read("b", "notes.get.v1")])).toBe("2 notes");
    expect(exploreCounts([read("a", "files.read.v1"), read("b", "notes.get.v1"), read("c", "editor.open.v1")])).toBe("2 files, 1 note");
    expect(exploreCounts([read("a", "mcpish.read.v1", { path: "a.txt" })])).toBe("1 file");
  });
  it("never calls anything else a file", () => {
    expect(exploreCounts([read("a", "notes.get.v1"), read("b", "notes.todos.open.v1")])).toBe("1 note, 1 other read");
    expect(exploreCounts([read("a", "notes.todos.open.v1"), read("b", "mail.read.v1")])).toBe("2 reads");
  });
});

describe("exploreCounts for recall tools", () => {
  const rd = (id: string, action: string): Step => ({ id, kind: "tool", name: action, action, title: action, status: "ok", startedAt: 0 }) as Step;
  it("says a page is opening until it is there, and only then that it was looked at", () => {
    const page = (status: Step["status"]): Step => ({ id: `p-${status}`, kind: "tool", title: "Open a page", status, startedAt: 1, action: "browser.navigate.v1", input: { url: "https://example.org/a" } }) as Step;
    expect(headFamilies([page("running")])).toBe("1 page opening");
    expect(headFamilies([page("ok")])).toBe("Looked at 1 page");
    expect(headFamilies([page("ok"), page("running")])).toBe("Looked at 1 page · 1 page opening");
  });

  it("calls a read of an earlier chat a chat, not a file", () => {
    expect(exploreCounts([rd("a", "agent.conversations.read.v1")])).toBe("1 chat");
    expect(exploreCounts([rd("a", "agent.conversations.search.v1"), rd("b", "agent.conversations.read.v1"), rd("c", "agent.conversations.read.v1")])).toBe("2 chats, 1 search");
  });
});

it("counts a change that was not allowed as not done, never as an edit", () => {
  const edit = (id: string, status: string) => ({ id, kind: "tool", action: "notes.create.v1", title: "Create a note", status, risk: "write_local", startedAt: 0 }) as unknown as Step;
  expect(headFamilies([edit("a", "denied")])).toBe("1 not done");
  expect(headFamilies([edit("a", "ok"), edit("b", "denied")])).toBe("1 edit · 1 not done");
});
