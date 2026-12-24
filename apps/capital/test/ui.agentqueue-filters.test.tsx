// @vitest-environment happy-dom
// Agent queue: status chips with counts, and a plain empty line for a filter with nothing in it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, intents: { send: vi.fn() } } }));
import { AgentQueueView } from "../src/AgentQueueView";
import { filterCounts, queueGroup } from "../src/agentQueueFilters";
import type { Row } from "../src/core";

const host = document.body.appendChild(document.createElement("div"));
const view = (tasks: Row[]) => <AgentQueueView tasks={tasks} act={async () => true} onError={vi.fn()} />;
const chips = () => [...host.querySelectorAll<HTMLButtonElement>(".aq-chips button")];
const chip = (label: string) => chips().find(b => b.firstChild?.textContent === label);
const titles = () => [...host.querySelectorAll("article strong")].map(s => s.textContent);
const tasks: Row[] = [
  { id: "a", title: "Sort mail", status: "queued" },
  { id: "b", title: "Draft notes", status: "inbox" },
  { id: "c", title: "Old", status: "completed" },
];

afterEach(() => { render(null, host); });

describe("Capital Agent queue filters", () => {
  it("groups statuses plainly", () => {
    expect(queueGroup("inbox")).toBe("waiting");
    expect(queueGroup("cancelled")).toBe("done");
    expect(filterCounts(tasks)).toEqual({ all: 3, waiting: 2, running: 0, needs_input: 0, done: 1 });
  });

  it("shows chips with counts only for groups that hold tasks, All pressed first", async () => {
    await act(() => render(view(tasks), host));
    expect(chips().map(b => b.textContent)).toEqual(["All3", "Waiting2", "Done1"]);
    expect(chip("All")?.getAttribute("aria-pressed")).toBe("true");
    expect(chips().every(b => b.type === "button")).toBe(true);
  });

  it("filters the list by the pressed chip", async () => {
    await act(() => render(view(tasks), host));
    await act(() => chip("Done")?.click());
    expect(titles()).toEqual(["Old"]);
    expect(chip("Done")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("says so when the chosen filter empties, and offers all", async () => {
    await act(() => render(view(tasks), host));
    await act(() => chip("Done")?.click());
    await act(() => render(view(tasks.filter(t => t.status !== "completed")), host));
    expect(titles()).toEqual([]);
    expect(host.querySelector(".aq-empty")?.textContent).toContain("Nothing is done yet.");
    await act(() => host.querySelector<HTMLButtonElement>(".aq-all")?.click());
    expect(titles()).toEqual(["Sort mail", "Draft notes"]);
  });

  it("puts what is over under what is still to do, in the filters' own words", async () => {
    await act(() => render(view([...tasks].reverse()), host));
    expect(titles()).toEqual(["Draft notes", "Sort mail", "Old"]);
    expect([...host.querySelectorAll("article p")].map(p => p.textContent)).toEqual(["Waiting", "Waiting", "Completed"]);
  });

  it("draws no chips while every task is in one group, and says what to do with none", async () => {
    await act(() => render(view(tasks.slice(0, 2)), host));
    expect(host.querySelector(".aq-chips")).toBeNull();
    await act(() => render(view([]), host));
    expect(host.textContent).toContain("No tasks yet. Write one down here");
  });

  it("draws no chips with no tasks", async () => {
    await act(() => render(view([]), host));
    expect(host.querySelector(".aq-chips")).toBeNull();
  });
});
