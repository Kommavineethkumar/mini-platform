// @vitest-environment happy-dom
// The Journal's promise that drafts dissolve at midnight holds on the device itself: drafts from before today are removed from
// storage when the app starts, whether or not the lab is on and however long the app was closed.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { JournalEntry } from "./journal";

const entry = (id: string, at: number, extra: Partial<JournalEntry> = {}): JournalEntry => ({ id, at, until: at, kind: "open", panes: [{ app: "dev.mini.notes", view: "main", appName: "Notes", title: "Plan" }], sig: id, sentence: "You opened Notes", state: "draft", ...extra });
const stored = (key: string) => (JSON.parse(localStorage.getItem(key) ?? '{"entries":[]}').entries as { id: string }[]).map((e) => e.id);

beforeEach(() => { localStorage.clear(); vi.resetModules(); vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] }); });
afterEach(() => { vi.useRealTimers(); });
// Each test imports the store graph afresh (resetModules), which can take over vitest's 5s default when the machine is busy.
// Nothing here reads the real clock (Date and the timers are faked); only the import time was racy.
const SLOW_IMPORT_MS = 30_000;

it("removes drafts from before midnight from storage on start, with the lab off, and leaves kept lines and today's drafts", async () => {
  const now = new Date(2026, 11, 4, 8, 0).getTime();
  const midnight = new Date(2026, 11, 4).getTime();
  vi.setSystemTime(now);
  const { journalKey } = await import("./journalStore");
  const key = journalKey((await import("./store")).activeWorkspaceId.peek());
  vi.resetModules();
  localStorage.setItem(key, JSON.stringify({ v: 1, entries: [
    entry("yesterday", midnight - 3_600_000),
    entry("kept", midnight - 3_600_000, { state: "kept", keptAt: midnight - 3_600_000, keepFor: 7 }),
    entry("today", midnight + 3_600_000),
  ], quiet: [] }));
  const { journal, SAVE_DELAY } = await import("./journalStore");
  const labs = await import("./labs");
  expect(labs.labJournal.peek()).toBe(false);
  expect(journal.peek().entries.map((e) => e.id).sort()).toEqual(["kept", "today"]);
  expect(stored(key).sort()).toEqual(["kept", "today", "yesterday"]); // not yet written back
  vi.advanceTimersByTime(SAVE_DELAY + 1);
  expect(stored(key).sort()).toEqual(["kept", "today"]);
}, SLOW_IMPORT_MS);

it("writes nothing on start when nothing has dissolved", async () => {
  const now = new Date(2026, 11, 4, 8, 0).getTime();
  vi.setSystemTime(now);
  const { journalKey } = await import("./journalStore");
  const key = journalKey((await import("./store")).activeWorkspaceId.peek());
  vi.resetModules();
  const raw = JSON.stringify({ v: 1, entries: [entry("today", now - 3_600_000)], quiet: [] });
  localStorage.setItem(key, raw);
  const set = vi.spyOn(Storage.prototype, "setItem");
  const { SAVE_DELAY } = await import("./journalStore");
  vi.advanceTimersByTime(SAVE_DELAY + 1);
  expect(set).not.toHaveBeenCalledWith(key, expect.anything());
  expect(localStorage.getItem(key)).toBe(raw);
  set.mockRestore();
}, SLOW_IMPORT_MS);
