// @vitest-environment happy-dom
// Passive display only: no Notes worker, companion startup, request, or persistence.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackForYou, LaterButton, LaterLine, type LaterApi } from "../src/ui/stream/Later";
import { StreamView, type StreamViewMini } from "../src/ui/stream/Stream";

const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
function need<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("Expected Stream display element");
  return value;
}
function stub(settings: Record<string, unknown>, invoke: (action: string) => unknown) {
  const calls: { action: string }[] = [];
  const mini = {
    settings,
    context: { workspace: "local-display-fixture" },
    on: () => () => {},
    invoke: vi.fn(async (action: string) => {
      calls.push({ action });
      return invoke(action);
    }),
    request: vi.fn(async () => { throw new Error("Unexpected request from passive Stream display"); }),
  } as unknown as StreamViewMini;
  return { mini, calls };
}

describe("Stream passive due status", () => {
  it("moves a returning entry out of its wait state together in the same minute", async () => {
    const noteId = "local-timed-note";
    const text = "Synthetic returning entry";
    const minute = at(9, 15);
    const due = minute + 30_000;
    const items = [{ noteId, at: due, setAt: due - 3 * 60 * 60_000 }];
    let time = minute + 29_000;
    const clock = () => time;
    const { mini, calls } = stub({ labsStream: true }, (action) => {
      if (action !== "notes.list.v1") throw new Error(`Unexpected Stream action: ${action}`);
      return { status: "ok", output: { notes: [{ id: noteId, text, pinned: false, createdAt: at(9, 10), updatedAt: at(9, 10) }] }, invocation: "local" };
    });
    const refuse = async () => { throw new Error("Unexpected write or reload from passive Stream display"); };
    const later: LaterApi = { list: items, set: vi.fn(refuse), clear: vi.fn(refuse), refresh: vi.fn(refuse) };
    const fetchSpy = vi.fn(async () => { throw new Error("Unexpected network from passive Stream display"); });
    vi.stubGlobal("fetch", fetchSpy);
    const redraw = () => act(() => {
      render(<StreamView mini={mini} now={clock}
        renderEntryTools={(entry, tools) => <LaterButton entry={entry} item={items[0]} clock={clock} dueNow={tools.dueNow} api={later} />}
        renderReplies={(_entry, tools) => <LaterLine item={need(items[0])} now={tools.now} dueNow={tools.dueNow} api={later} />}
        renderEnd={(tools) => <BackForYou api={later} tools={tools} clock={clock} />} />, root);
    });
    const entry = () => need(root.querySelector<HTMLElement>(`#st-e-${noteId}`));
    const status = () => ({
      buttonIsWaiting: need(entry().querySelector(".st-later-btn button")).getAttribute("aria-pressed"),
      lineSaysWaiting: entry().querySelector(".st-later-line")?.textContent?.includes("Comes back") ?? false,
      shownBack: [...root.querySelectorAll(".st-back-text")].map((elem) => elem.textContent),
    });
    try {
      await redraw();
      await settle();
      const originalEntry = entry();
      const beforeDue = status();

      time = minute + 31_000;
      await redraw();
      expect(entry()).toBe(originalEntry);
      const afterDue = status();

      time = minute + 60_000;
      await redraw();
      expect(entry()).toBe(originalEntry);
      const nextMinute = status();

      expect(calls.map(({ action }) => action)).toEqual(["notes.list.v1"]);
      expect(mini.request).not.toHaveBeenCalled();
      expect(later.set).not.toHaveBeenCalled();
      expect(later.clear).not.toHaveBeenCalled();
      expect(later.refresh).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(beforeDue).toEqual({ buttonIsWaiting: "true", lineSaysWaiting: true, shownBack: [] });
      const returned = { buttonIsWaiting: "false", lineSaysWaiting: false, shownBack: [text] };
      expect(nextMinute).toEqual(returned);
      expect(afterDue).toEqual(returned);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
