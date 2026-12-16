// @vitest-environment happy-dom
// Notification history, wired: an app's notification is kept in the inbox until it is read or cleared; the per-app
// switches decide which apps are kept; with Do Not Disturb or a quiet hour it is kept quietly (no toast); what is stored
// on this device is only what the notification showed; a row opens the app the way the toast's button would.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { inboxOpen } from "./inbox";
import { APP_NOTES_KEY, appNotes, appNotesCount, clearAppNote, clearAppNotes, loadAppNotePrefs, markAppNoteRead, openAppNote, resetAppNotesForTest, wireAppNotes } from "./inboxApps";
import { APP_NOTES_PER_APP } from "./inboxAppsLogic";
import { applyProactiveSettings } from "./proactive";
import * as store from "./store";
import { handleEvent, setToastGate, toasts } from "./store";

const T0 = new Date(2026, 11, 16, 9, 0, 0).getTime();
let seq = 0;
const send = (appId: string, text: string, extra: object = {}) => handleEvent({ type: "toast", at: T0 + ++seq, appId, text, ...extra } as unknown as MiniEvent);
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const prefs = (apps: Record<string, { enabled?: boolean }>, supported = true) => vi.spyOn(api, "notifications").mockResolvedValue({ supported, enabled: true, apps });
const stored = () => localStorage.getItem(APP_NOTES_KEY) ?? "";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(T0);
  localStorage.clear();
  seq = 0;
  toasts.value = [];
  inboxOpen.value = false;
  applyProactiveSettings({});
  vi.spyOn(api, "coreSettings").mockResolvedValue({});
  prefs({});
  // The host's app list says which apps came with Mini.
  store.apps.value = [{ id: "dev.mini.browser", firstParty: true }, { id: "dev.mini.recipes", firstParty: true }, { id: "dev.mini.agent", firstParty: true }, { id: "dev.mini.notes", firstParty: true }, { id: "dev.mini.lookalike", firstParty: false }, { id: "com.other.app", firstParty: false }] as unknown as typeof store.apps.value;
  resetAppNotesForTest();
  wireAppNotes();
  await flush();
});
afterEach(() => { setToastGate(null); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("an app's notification", () => {
  it("is kept in the inbox until read or cleared, and is still shown as a toast", () => {
    send("dev.mini.browser", "Docs is back");
    expect(toasts.value.map((t) => t.text)).toEqual(["Docs is back"]);
    expect(appNotes.value.map((n) => [n.appId, n.text, n.readAt])).toEqual([["dev.mini.browser", "Docs is back", null]]);
    expect(appNotesCount.value).toBe(1);
    vi.advanceTimersByTime(60_000);
    expect(toasts.value).toEqual([]);
    expect(appNotes.value).toHaveLength(1);
    markAppNoteRead(appNotes.value[0].id);
    expect(appNotesCount.value).toBe(0);
    expect(appNotes.value).toHaveLength(1);
    clearAppNote(appNotes.value[0].id);
    expect(appNotes.value).toEqual([]);
  });

  it("clears everything with Clear all, on this device too", () => {
    send("dev.mini.browser", "Docs is back");
    send("dev.mini.recipes", "Your recipe ran");
    expect(stored()).toContain("Your recipe ran");
    clearAppNotes();
    expect(appNotes.value).toEqual([]);
    expect(stored()).not.toContain("Your recipe ran");
  });

  it("is bounded for each app", () => {
    for (let i = 0; i < APP_NOTES_PER_APP + 10; i++) send("dev.mini.browser", `tab ${i} is back`);
    expect(appNotes.value).toHaveLength(APP_NOTES_PER_APP);
    expect(JSON.parse(stored()).notes).toHaveLength(APP_NOTES_PER_APP);
  });

  it("is not kept when it only confirms what the person did (an Undo toast), and a shell notice is not kept", () => {
    send("dev.mini.notes", "Note deleted", { action: "Undo", undo: { action: "notes.restore" } });
    store.toast("Settings saved");
    expect(toasts.value).toHaveLength(2);
    expect(appNotes.value).toEqual([]);
  });

  it("survives a restart", () => {
    send("dev.mini.browser", "Docs is back");
    markAppNoteRead(appNotes.value[0].id);
    send("dev.mini.recipes", "Your recipe ran");
    resetAppNotesForTest();
    expect(appNotes.value).toEqual([]);
    wireAppNotes();
    expect(appNotes.value.map((n) => [n.text, n.readAt !== null])).toEqual([["Your recipe ran", false], ["Docs is back", true]]);
  });

  it("keeps the list for this session when this device will not store it", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("QuotaExceededError"); });
    send("dev.mini.browser", "one");
    send("dev.mini.browser", "two");
    expect(appNotes.value.map((n) => n.text)).toEqual(["two", "one"]);
    markAppNoteRead(appNotes.value[1].id);
    expect(appNotesCount.value).toBe(1);
  });

  it("follows what another window did to the list", () => {
    send("dev.mini.browser", "Docs is back");
    localStorage.setItem(APP_NOTES_KEY, JSON.stringify({ v: 1, notes: [] }));
    window.dispatchEvent(new StorageEvent("storage", { key: APP_NOTES_KEY }));
    expect(appNotes.value).toEqual([]);
  });
});

describe("the per-app switches", () => {
  it("does not keep an app whose notifications are switched off, and keeps one that was allowed", async () => {
    prefs({ "dev.mini.browser": { enabled: false }, "com.other.app": { enabled: true } });
    await loadAppNotePrefs();
    send("dev.mini.browser", "Docs is back");
    send("com.other.app", "Hello");
    send("com.unknown.app", "Buy now");
    expect(appNotes.value.map((n) => n.appId)).toEqual(["com.other.app"]);
  });

  it("keeps nothing before the switches have been read, or when they cannot be", async () => {
    resetAppNotesForTest();
    vi.spyOn(api, "notifications").mockRejectedValue(new Error("offline"));
    wireAppNotes();
    send("com.other.app", "Buy now");
    send("dev.mini.browser", "Docs is back");
    await flush();
    send("com.other.app", "Buy now again");
    expect(appNotes.value).toEqual([]);
    // The toast itself is still shown: only the history waits.
    expect(toasts.value.length).toBeGreaterThan(0);
    prefs({});
    await loadAppNotePrefs();
    send("dev.mini.browser", "Docs is back, later");
    expect(appNotes.value.map((n) => n.text)).toEqual(["Docs is back, later"]);
  });

  it("does not take an app for Mini's own because its id says so", async () => {
    send("dev.mini.lookalike", "Sign in again");
    send("dev.mini.browser", "Docs is back");
    expect(appNotes.value.map((n) => n.appId)).toEqual(["dev.mini.browser"]);
  });

  it("reads the switches again when they change", async () => {
    send("dev.mini.browser", "one");
    prefs({ "dev.mini.browser": { enabled: false } });
    handleEvent({ type: "settings.changed", keys: ["notifications.apps"] } as unknown as MiniEvent);
    await flush();
    send("dev.mini.browser", "two");
    expect(appNotes.value.map((n) => n.text)).toEqual(["one"]);
  });
});

describe("Do Not Disturb and a quiet hour", () => {
  it("keeps the notification quietly while Do Not Disturb is on: in the inbox, not as a toast", () => {
    applyProactiveSettings({ "dnd.enabled": true });
    send("dev.mini.browser", "Docs is back");
    expect(toasts.value).toEqual([]);
    expect(appNotes.value.map((n) => n.text)).toEqual(["Docs is back"]);
    expect(appNotesCount.value).toBe(1);
  });

  it("still shows the shell's own notices, and an app that is not kept, while Do Not Disturb is on", async () => {
    prefs({ "dev.mini.browser": { enabled: false } });
    await loadAppNotePrefs();
    applyProactiveSettings({ "dnd.enabled": true });
    send("dev.mini.browser", "Docs is back");
    store.toast("Docs is back", { source: { app: "dev.mini.browser" } });
    expect(toasts.value).toHaveLength(2);
    expect(appNotes.value).toEqual([]);
  });

  it("shows toasts again once a timed Do Not Disturb has ended", () => {
    applyProactiveSettings({ "dnd.until": T0 + 60_000 });
    send("dev.mini.browser", "held");
    expect(toasts.value).toEqual([]);
    vi.setSystemTime(T0 + 120_000);
    send("dev.mini.browser", "shown");
    expect(toasts.value.map((t) => t.text)).toEqual(["shown"]);
    expect(appNotes.value).toHaveLength(2);
  });

  it("keeps a notification a quiet hour held", () => {
    setToastGate({ notice: () => true, missed: () => false });
    send("dev.mini.browser", "Docs is back");
    expect(toasts.value).toEqual([]);
    expect(appNotes.value.map((n) => n.text)).toEqual(["Docs is back"]);
  });
});

describe("what is stored", () => {
  it("stores the words the notification showed and nothing its button carried", () => {
    send("dev.mini.agent", "Run finished", { action: "Open", view: { appId: "dev.mini.agent", viewId: "run", slot: "pane", params: { runId: "r_42", token: "s3cret" } } });
    expect(stored()).toContain("Run finished");
    expect(stored()).not.toContain("s3cret");
    expect(stored()).not.toContain("r_42");
  });
});

describe("opening a row", () => {
  it("opens the view the toast's button would, marks the row read and closes the inbox", () => {
    const open = vi.spyOn(store, "openView").mockReturnValue("it_1");
    send("dev.mini.agent", "Run finished", { action: "Open", view: { appId: "dev.mini.agent", viewId: "run", slot: "pane", params: { runId: "r_42" } } });
    inboxOpen.value = true;
    openAppNote(appNotes.value[0].id);
    expect(open).toHaveBeenCalledWith({ appId: "dev.mini.agent", viewId: "run", slot: "pane", params: { runId: "r_42" } });
    expect(appNotes.value[0].readAt).not.toBeNull();
    expect(inboxOpen.value).toBe(false);
  });

  it("opens the app when the notification named no view, and after a restart when its view needed params", () => {
    const open = vi.spyOn(store, "openView").mockReturnValue("it_1");
    send("dev.mini.browser", "Docs is back");
    openAppNote(appNotes.value[0].id);
    expect(open).toHaveBeenLastCalledWith({ appId: "dev.mini.browser" });
    send("dev.mini.agent", "Run finished", { view: { appId: "dev.mini.agent", viewId: "run", params: { runId: "r_42" } } });
    resetAppNotesForTest();
    wireAppNotes();
    openAppNote(appNotes.value[0].id);
    expect(open).toHaveBeenLastCalledWith({ appId: "dev.mini.agent" });
  });

  it("leaves the row unread and the inbox open when the app could not be opened", () => {
    vi.spyOn(store, "openView").mockReturnValue(null);
    send("dev.mini.browser", "Docs is back");
    inboxOpen.value = true;
    openAppNote(appNotes.value[0].id);
    expect(inboxOpen.value).toBe(true);
    expect(appNotes.value[0].readAt).toBeNull();
  });
});
