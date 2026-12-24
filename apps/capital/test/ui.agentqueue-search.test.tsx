// @vitest-environment happy-dom
// Agent queue: a title search that works with the chips, and each task's age in plain words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, intents: { send: vi.fn() } } }));
import { AgentQueueView } from "../src/AgentQueueView";
import { matchesTitle, timeAgo } from "../src/agentQueueFilters";
import type { Row } from "../src/core";

const host = document.body.appendChild(document.createElement("div"));
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const tasks: Row[] = [
  { id: "a", title: "Sort mail", status: "queued", updatedAt: ago(5 * 60_000) },
  { id: "b", title: "Draft mail reply", status: "completed", updatedAt: ago(3 * 3_600_000) },
  { id: "c", title: "Old notes", status: "inbox" },
];
const titles = () => [...host.querySelectorAll("article strong")].map(s => s.textContent);
const input = () => host.querySelector<HTMLInputElement>('input[type="search"]') as HTMLInputElement;
const type = async (value: string) => { await act(() => { input().value = value; input().dispatchEvent(new Event("input", { bubbles: true })); }); };

afterEach(() => { render(null, host); });

describe("Capital Agent queue search", () => {
  it("words time plainly", () => {
    const now = Date.parse("2026-01-10T12:00:00Z");
    expect(timeAgo("2026-01-10T11:59:30Z", now)).toBe("just now");
    expect(timeAgo("2026-01-10T11:48:00Z", now)).toBe("12 min ago");
    expect(timeAgo("2026-01-10T09:00:00Z", now)).toBe("3 h ago");
    expect(timeAgo("2026-01-08T12:00:00Z", now)).toBe("2 days ago");
    expect(timeAgo(undefined, now)).toBe("");
    expect(matchesTitle(tasks[1], "MAIL draft")).toBe(true);
  });

  it("narrows by title with the chips, counts, and clears on Escape", async () => {
    await act(() => render(<AgentQueueView tasks={tasks} act={async () => true} onError={vi.fn()} />, host));
    expect(host.querySelector(".aq-count")?.textContent).toBe("3 tasks");
    expect(host.textContent).toContain("5 min ago");
    await type("mail");
    expect(titles()).toEqual(["Sort mail", "Draft mail reply"]);
    expect(host.querySelector(".aq-count")?.textContent).toBe("2 of 3 tasks shown");
    const done = [...host.querySelectorAll<HTMLButtonElement>(".aq-chips button")].find(b => b.firstChild?.textContent === "Done");
    await act(() => done?.click());
    expect(titles()).toEqual(["Draft mail reply"]);
    await act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(input().value).toBe("");
    (document.activeElement as HTMLElement | null)?.blur?.();
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true })); });
    expect(document.activeElement).toBe(input());
  });
});
