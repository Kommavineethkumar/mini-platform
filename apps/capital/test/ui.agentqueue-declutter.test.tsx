// @vitest-environment happy-dom
// Agent queue: one primary, statuses in plain words, and "Hand to Agent" only where it still applies.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, intents: { send: vi.fn() } } }));
import { AgentQueueView } from "../src/AgentQueueView";
import type { Row } from "../src/core";

const host = document.body.appendChild(document.createElement("div"));
const view = (tasks: Row[]) => <AgentQueueView tasks={tasks} act={async () => true} onError={vi.fn()} />;
const row = () => host.querySelector("article");

afterEach(() => { render(null, host); });

describe("Capital Agent queue, decluttered", () => {
  it("shows a queued task in words, with Hand to Agent", async () => {
    await act(() => render(view([{ id: "t1", title: "Sort mail", status: "queued" }]), host));
    expect(row()?.querySelector("p")?.textContent).toBe("Waiting");
    expect(row()?.querySelector("button")?.textContent).toBe("Hand to Agent");
  });

  it("shows the status message after the status only when there is one", async () => {
    await act(() => render(view([{ id: "t1", title: "Sort mail", status: "needs_input", statusMessage: "Which folder?" }]), host));
    expect(row()?.querySelector("p")?.textContent).toBe("Needs input · Which folder?");
  });

  it("drops Hand to Agent from a finished task and leaves no trailing dot", async () => {
    await act(() => render(view([{ id: "t1", title: "Sort mail", status: "completed" }, { id: "t2", title: "Old", status: "cancelled" }]), host));
    const rows = [...host.querySelectorAll("article")];
    expect(rows.map(r => r.querySelector("p")?.textContent)).toEqual(["Completed", "Cancelled"]);
    // Only the ⋯ menu is left on it, with the way back.
    expect(rows.map(r => [...r.querySelectorAll("button")].map(b => b.getAttribute("aria-label")))).toEqual([["More for Sort mail"], ["More for Old"]]);
  });

  it("changes the title and the instructions of a task in its own place", async () => {
    const asked: [string, object][] = [], type = (el: HTMLInputElement | HTMLTextAreaElement | null, v: string) => act(() => { if (!el) throw new Error("No field"); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => render(<AgentQueueView tasks={[{ id: "t1", title: "Sort mail", instructions: "By sender", status: "inbox" }]} act={async (a, i) => { asked.push([a, i]); return true; }} onError={vi.fn()} />, host));
    await act(() => host.querySelector<HTMLButtonElement>('[aria-label="More for Sort mail"]')?.click());
    await act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent === "Edit")?.click());
    expect(row()?.querySelector("textarea")?.value).toBe("By sender");
    await type(row()?.querySelector("textarea") ?? null, "By sender, newest first");
    await act(async () => { row()?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(asked).toEqual([["task.update", { id: "t1", instructions: "By sender, newest first" }]]);
    expect(row()?.querySelector("form")).toBeNull();
  });

  it("makes Queue task the primary", async () => {
    await act(() => render(view([]), host));
    const queue = [...host.querySelectorAll("button")].find(b => b.textContent === "Queue task");
    expect(queue?.classList.contains("primary")).toBe(true);
  });
});
