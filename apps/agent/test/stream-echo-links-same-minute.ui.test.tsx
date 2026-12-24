// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { writtenWhen } from "../src/core/stream/days";
import { excerpt } from "../src/core/stream/echoes";
import type { StreamEntry } from "../src/core/stream/entries";
import { EchoLinks } from "../src/ui/stream/Echoes";
import type { StreamTools } from "../src/ui/stream/Stream";

it("names same-minute Echoes to matching excerpts separately, counting only Room-reachable notes", async () => {
  const minute = new Date(2000, 0, 1, 10, 30).getTime();
  const now = minute + 120_000;
  const entry = (id: string, body: string, offset: number): StreamEntry => ({
    id, body, createdAt: minute + offset, updatedAt: minute + offset, tags: [], links: [], pinned: false,
  });
  const prefix = "A fictional planning note begins with the same long first line in all the duplicated drafts. ";
  const first = entry("n_first", prefix + "Cloud sketch", 1_000);
  const second = entry("n_second", prefix + "Water sketch", 2_000);
  const walled = entry("n_walled", prefix + "Unreachable sketch", 3_000);
  const other = entry("n_other", "Fictional lamp sketch", 4_000);
  const entries = new Map([first, second, walled, other].map(note => [note.id, note]));
  const reach = new Map([first, second, other].map(note => [note.id, note]));
  const when = writtenWhen(first.createdAt, now);
  expect(writtenWhen(second.createdAt, now)).toBe(when);
  expect(excerpt(second.body)).toBe(excerpt(first.body));
  expect(excerpt(walled.body)).toBe(excerpt(first.body));
  const label = `Go to what you wrote ${when}: ${excerpt(first.body)}`;
  const root = document.body.appendChild(document.createElement("div"));
  const jump = vi.fn<(noteId: string) => void>();
  const noFetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw new Error("Stream projection may not fetch"); });
  const tools: StreamTools = { now, dueNow: now, entries, reach, jump };
  const show = (current: StreamTools) => act(() => {
    render(<EchoLinks text="Earlier: [[n_walled]], [[n_first]], [[n_second]], and [[n_other]]." noteId="n_current" tools={current} />, root);
  });
  try {
    await show(tools);
    expect(jump).not.toHaveBeenCalled();
    const buttons = [...root.querySelectorAll("button")];
    expect(buttons.map(button => button.getAttribute("aria-label"))).toEqual([
      label + ", 1 of 2", label + ", 2 of 2", `Go to what you wrote ${when}: ${other.body}`,
    ]);
    expect(buttons.map(button => button.querySelector(".st-echo-text")?.textContent)).toEqual([
      excerpt(first.body), excerpt(second.body), other.body,
    ]);
    expect(root.innerHTML).not.toMatch(/n_(?:first|second|walled)|Unreachable sketch|Cloud sketch|Water sketch/);
    await act(() => { for (const button of buttons) button.click(); });
    expect(jump.mock.calls).toEqual([[first.id], [second.id], [other.id]]);
    await show({ ...tools, reach: new Map([[first.id, first], [other.id, other]]) });
    expect(root.querySelector("button")?.getAttribute("aria-label")).toBe(label);
    expect(jump).toHaveBeenCalledTimes(3);
    expect(noFetch).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    noFetch.mockRestore();
  }
});
