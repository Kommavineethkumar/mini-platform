// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { writtenWhen } from "../src/core/stream/days";
import { backlinks } from "../src/core/stream/echoes";
import type { StreamEntry } from "../src/core/stream/entries";
import { Backlinks } from "../src/ui/stream/Echoes";
import type { StreamTools } from "../src/ui/stream/Stream";

it("distinguishes reachable Stream backlinks to different notes in the same minute", async () => {
  const minute = new Date(2000, 0, 1, 10, 30).getTime();
  const now = minute + 120_000;
  const entry = (id: string, body: string, at: number): StreamEntry => ({
    id, body, createdAt: at, updatedAt: at, tags: [], links: [], pinned: false,
  });
  const earlier = entry("n_earlier", "Fictional morning plan", minute - 1_000);
  const first = entry("n_first", "Blue chair sketch", minute + 1_000);
  const second = entry("n_second", "Green lamp sketch", minute + 2_000);
  const reach = new Map([earlier, first, second].map((note) => [note.id, note]));
  const when = writtenWhen(first.createdAt, now);
  expect(writtenWhen(second.createdAt, now)).toBe(when);

  const responses = [
    { noteId: second.id, botId: "fictional-bot", botName: "Fictional companion", text: "A reference to [[n_earlier]].", at: minute + 22_000 },
    { noteId: first.id, botId: "fictional-bot", botName: "Fictional companion", text: "A reference to [[n_earlier]].", at: minute + 21_000 },
  ];
  const links = backlinks(responses, reach).get(earlier.id) ?? [];
  expect(links.map((link) => link.fromNoteId)).toEqual([first.id, second.id]);

  const host = document.createElement("div");
  document.body.append(host);
  const forbidden = vi.fn((): never => { throw new Error("Passive projected labels must not navigate or fetch"); });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(forbidden);
  const tools: StreamTools = { now, dueNow: now, entries: reach, reach, jump: forbidden };
  try {
    await act(() => render(<Backlinks list={links} tools={tools} />, host));
    const rows = [...host.querySelectorAll(".st-backlink")];
    const buttons = rows.flatMap((row) => [...row.querySelectorAll("button")]);
    expect(rows).toHaveLength(2);
    expect(buttons.map((button) => button.textContent)).toEqual(["Go there", "Go there"]);
    for (const row of rows) {
      expect(row.textContent).toContain("Fictional companion brought this up again");
      expect(row.textContent).toContain(when);
    }
    const names = buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent ?? "");
    expect(forbidden).not.toHaveBeenCalled();
    expect(new Set(names).size, "Same-minute controls name two distinct reachable destinations").toBe(2);
    expect(names).toEqual([`Go there: what you wrote ${when}, 1 of 2`, `Go there: what you wrote ${when}, 2 of 2`]);
    expect(host.textContent).not.toContain(first.body);
    expect(host.textContent).not.toContain(second.body);
    await act(() => render(<Backlinks list={links.slice(0, 1)} tools={tools} />, host));
    expect(host.querySelector("button")?.getAttribute("aria-label")).toBe(`Go there: what you wrote ${when}`);
    expect(forbidden).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, host));
    host.remove();
    fetch.mockRestore();
  }
});
