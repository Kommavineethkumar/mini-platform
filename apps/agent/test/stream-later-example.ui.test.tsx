// @vitest-environment happy-dom
// Fictional reply projection only: no companion, model, Notes, or reminder store.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { replyFrom } from "../src/core/stream/companions";
import { LaterSuggestion, type LaterApi } from "../src/ui/stream/Later";

const at = new Date(2026, 11, 9, 10).getTime(); // Wednesday, in the fixture's local time.
const monday = new Date(2026, 11, 14, 9).getTime();
const fixture = { noteId: "fictional-note", botId: "fictional-bot", botName: "Fictional companion", runId: "fictional-reply", at };
const ticks = String.fromCharCode(96).repeat(3);
const example = "Follow up: tomorrow";

it.each([
  { languageFence: ticks + "text", close: ticks },
  { languageFence: "~~~~text", close: "~~~~" },
  { languageFence: ticks + "text", close: undefined },
])("keeps a literal marker in $languageFence without suggesting a reminder", async ({ languageFence, close }) => {
  const code = [languageFence, example, ...(close ? [close] : [])].join("\n");
  const reply = replyFrom("Here's a fictional example.\n\n" + code, fixture);
  const forbid = vi.fn(async () => { throw new Error("Passive display must not write"); });
  const api: LaterApi = { list: [], set: forbid, clear: forbid, refresh: forbid };
  const noFetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw new Error("Passive display must not fetch"); });
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(<LaterSuggestion {...fixture} followUpAt={reply?.followUpAt} now={at} dueNow={at} api={api} />, root));
    expect(root.querySelector("button")).toBeNull();
    expect(reply?.text).toBe(code);
    expect(reply).not.toHaveProperty("followUpAt");
    expect(forbid).not.toHaveBeenCalled();
    expect(noFetch).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    noFetch.mockRestore();
  }
});

it.each(["before", "after"] as const)("keeps a real reminder %s the code example", async (where) => {
  const root = document.body.appendChild(document.createElement("div"));
  const code = [ticks + "text", example, "", "", "Fictional draft key", ticks].join("\n");
  const prose = "**Follow-up:** next week";
  const body = where === "before" ? prose + "\n\n" + code : code + "\n\n" + prose;
  const reply = replyFrom("Fictional plan.\n\n" + body, fixture);
  const forbid = vi.fn(async () => { throw new Error("Passive display must not write"); });
  const api: LaterApi = { list: [], set: forbid, clear: forbid, refresh: forbid };
  try {
    expect(reply?.followUpAt).toBe(monday);
    expect(reply?.text).toBe(code);
    await act(() => render(<LaterSuggestion {...fixture} followUpAt={reply?.followUpAt} now={at} dueNow={at} api={api} />, root));
    expect(root.querySelector("button")?.textContent).toContain("Bring it back then");
    expect(forbid).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
