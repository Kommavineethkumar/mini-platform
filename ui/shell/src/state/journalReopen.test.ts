// @vitest-environment happy-dom
// Journal › Reopen into a room that still exists: the room comes back as it is now, and the announcement says so when it
// differs from what the entry recorded (it never claims the past arrangement came back).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ViewItem } from "./layout";
import { politeText } from "./announce";
import { __resetJournalForTests, flushJournal, journal, journalKey, keepJournalEntry, reopenEntry } from "./journalStore";
import { __resetRoomsForTests, leaveRoom, saveAsRoom } from "./roomsStore";
import { apps, focusedId, layout, winW } from "./store";

const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app("notes", "Notes"), app("term", "Terminal"), app("ed", "Editor")];
  layout.value = { mode: 2, items: [v("e", "ed"), v("n", "notes")] };
  focusedId.value = "e";
  __resetRoomsForTests(""); __resetJournalForTests("");
});
afterEach(() => { __resetRoomsForTests(""); __resetJournalForTests(""); });

function entryFor(roomId: string, roomName: string, panes: [string, string][]) {
  journal.value = { ...journal.value, entries: [{ id: "j1", at: Date.UTC(2026, 11, 9, 9, 22), until: Date.UTC(2026, 11, 9, 9, 24), kind: "room", roomId, roomName, sig: "s", sentence: "x", state: "draft", panes: panes.map(([app, appName]) => ({ app, view: "main", appName, title: "" })) }] } as never;
}

it("an entry kept here stays kept when another window saves its own entries a moment later", () => {
  const key = journalKey(""), stored = () => JSON.parse(localStorage.getItem(key) ?? "null") as { entries: { id: string; state: string }[] };
  entryFor("rm_gone0001", "Writing", [["ed", "Editor"]]);
  keepJournalEntry("j1");
  flushJournal();
  const there = stored();
  journal.value = { ...journal.value, entries: journal.value.entries.flatMap((e) => [{ ...e, id: "j3", state: "draft" as const, keptAt: undefined }, e]) };
  keepJournalEntry("j3");
  localStorage.setItem(key, JSON.stringify({ ...there, entries: [{ ...there.entries[0], id: "j4" }, ...there.entries] }));
  window.dispatchEvent(new StorageEvent("storage", { key }));
  flushJournal();
  expect(stored().entries.map((e) => `${e.id} ${e.state}`).sort()).toEqual(["j1 kept", "j3 kept", "j4 kept"]);
});

describe("Journal › Reopen into a room", () => {
  it("says nothing more when the room still shows what the entry saw", async () => {
    const room = saveAsRoom({ name: "Writing" })!;
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    entryFor(room.id, "Writing", [["ed", "Editor"], ["notes", "Notes"]]);
    expect(reopenEntry("j1")).toBe(true);
    await flush();
    expect(politeText.value).toBe("Reopened Writing");
  });

  it("says the room is shown as it is now when it changed since the entry", async () => {
    const room = saveAsRoom({ name: "Writing" })!;
    leaveRoom();
    entryFor(room.id, "Writing", [["term", "Terminal"], ["notes", "Notes"]]);
    expect(reopenEntry("j1")).toBe(true);
    await flush();
    expect(politeText.value).toMatch(/^Reopened Writing, as it is now\. It has changed since /);
    expect(politeText.value).not.toContain("as it was");
  });
});
