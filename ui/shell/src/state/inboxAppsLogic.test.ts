import { describe, expect, it } from "vitest";
import {
  APP_NOTES_MAX, APP_NOTES_PER_APP, APP_NOTE_TEXT_MAX, addNote, appGroups, appNotesUnread, clearNote, keepsFrom, markNoteRead, noteOf, noteTarget,
  parseNotes, serializeNotes, type AppNote, type KeepPrefs,
} from "./inboxAppsLogic";

const toastEv = (appId: string, text: string, at: number, extra: object = {}) => ({ type: "toast", at, appId, text, ...extra });
const note = (appId: string, text: string, at: number, extra: object = {}): AppNote => {
  const n = noteOf(toastEv(appId, text, at, extra), at);
  if (!n) throw new Error("not a notification");
  return n;
};
const fill = (appId: string, n: number, from = 0): AppNote[] => {
  let all: AppNote[] = [];
  for (let i = 0; i < n; i++) all = addNote(all, note(appId, `line ${i}`, from + i));
  return all;
};

describe("which toasts are notifications", () => {
  it("keeps an app's notify/toast event with what it showed: the app, the words, the time and the tone", () => {
    expect(noteOf(toastEv("dev.mini.browser", "Docs is back", 1000, { tone: "error" }), 5)).toMatchObject({ appId: "dev.mini.browser", text: "Docs is back", at: 1000, readAt: null, tone: "error" });
    expect(noteOf({ type: "toast", appId: "dev.mini.browser", text: "No time on it" }, 77)?.at).toBe(77);
  });
  it("leaves out a toast with no app, no words, or an Undo button (a confirmation of what the person just did)", () => {
    expect(noteOf({ type: "toast", text: "Saved", at: 1 }, 1)).toBeNull();
    expect(noteOf(toastEv("dev.mini.notes", "   ", 1), 1)).toBeNull();
    expect(noteOf(toastEv("dev.mini.notes", "Note deleted", 1, { action: "Undo", undo: { action: "notes.restore", input: { id: "n1" } } }), 1)).toBeNull();
    expect(noteOf(toastEv("dev.mini.notes", "Note deleted", 1, { action: " undo " }), 1)).toBeNull();
    expect(noteOf({ type: "island", appId: "dev.mini.notes", text: "Syncing", at: 1 }, 1)).toBeNull();
  });
  it("cuts very long words and gives the same event the same id in every window", () => {
    const long = note("a.b", "x".repeat(5000), 1);
    expect(long.text.length).toBe(APP_NOTE_TEXT_MAX);
    expect(note("a.b", "Hello", 9).id).toBe(note("a.b", "Hello", 9).id);
    expect(note("a.b", "Hello", 9).id).not.toBe(note("a.b", "Hullo", 9).id);
  });
  it("remembers where the toast's button would open, and only one of the app's own views", () => {
    const n = note("dev.mini.agent", "Run finished", 1, { action: "Open", view: { appId: "dev.mini.agent", viewId: "run", slot: "pane", params: { runId: "r1" } } });
    expect(noteTarget(n)).toEqual({ appId: "dev.mini.agent", viewId: "run", slot: "pane", params: { runId: "r1" } });
    expect(noteTarget(note("dev.mini.browser", "Docs is back", 1))).toEqual({ appId: "dev.mini.browser" });
    const other = note("a.b", "Look", 1, { view: { appId: "dev.mini.vault", viewId: "main" } });
    expect(noteTarget(other)).toEqual({ appId: "a.b" });
  });
});

describe("the per-app switches", () => {
  const prefs = (apps: KeepPrefs["apps"], supported = true): KeepPrefs => ({ supported, apps });
  it("follows the person's choice for an app, in both directions", () => {
    expect(keepsFrom(prefs({ "dev.mini.browser": { enabled: false } }), "dev.mini.browser", true)).toBe(false);
    expect(keepsFrom(prefs({ "com.other.app": { enabled: true } }), "com.other.app", false)).toBe(true);
  });
  it("with no choice: an app that came with Mini is kept, another app only once it is allowed (the host's rule)", () => {
    expect(keepsFrom(prefs({}), "dev.mini.browser", true)).toBe(true);
    expect(keepsFrom(prefs({}), "com.other.app", false)).toBe(false);
  });
  it("takes what came with Mini from the host, never from the app's id", () => {
    // A sideloaded app that names itself in Mini's namespace is not Mini's own.
    expect(keepsFrom(prefs({}), "dev.mini.lookalike", false)).toBe(false);
    expect(keepsFrom(prefs({}), "com.partner.bundled", true)).toBe(true);
  });
  it("keeps nothing until the switches have been read, or when they could not be", () => {
    expect(keepsFrom(null, "com.other.app", false)).toBe(false);
    expect(keepsFrom(null, "dev.mini.browser", true)).toBe(false);
  });
  it("keeps every app where the switches do not exist (a Mini without a window), unless the person said no", () => {
    expect(keepsFrom(prefs({}, false), "com.other.app", false)).toBe(true);
    expect(keepsFrom(prefs({ "com.other.app": { enabled: false } }, false), "com.other.app", false)).toBe(false);
  });
});

describe("the kept list", () => {
  it("is newest first and counts what is unread", () => {
    const all = addNote(addNote([], note("a.b", "first", 1)), note("c.d", "second", 2));
    expect(all.map((n) => n.text)).toEqual(["second", "first"]);
    expect(appNotesUnread(all)).toBe(2);
    expect(appNotesUnread(markNoteRead(all, all[0].id, 9))).toBe(1);
  });
  it("is bounded per app: the oldest of that app go first, another app's are untouched", () => {
    const one = addNote([], note("c.d", "keep me", 0));
    let all = one;
    for (let i = 0; i < APP_NOTES_PER_APP + 5; i++) all = addNote(all, note("a.b", `line ${i}`, 10 + i));
    expect(all.filter((n) => n.appId === "a.b")).toHaveLength(APP_NOTES_PER_APP);
    expect(all.some((n) => n.text === "line 0")).toBe(false);
    expect(all.some((n) => n.text === `line ${APP_NOTES_PER_APP + 4}`)).toBe(true);
    expect(all.some((n) => n.text === "keep me")).toBe(true);
  });
  it("is bounded in all, however many apps send", () => {
    let all: AppNote[] = [];
    for (let a = 0; a < 12; a++) for (const n of fill(`app.n${a}`, APP_NOTES_PER_APP, a * 1000)) all = addNote(all, n);
    expect(all).toHaveLength(APP_NOTES_MAX);
    expect(all[0].appId).toBe("app.n11");
  });
  it("does not add the same event twice, and an app repeating one unread line keeps one row at its newest time", () => {
    const n = note("a.b", "Sync failed", 5);
    expect(addNote(addNote([], n), n)).toHaveLength(1);
    const again = addNote(addNote([], n), note("a.b", "Sync failed", 50));
    expect(again).toHaveLength(1);
    expect(again[0].at).toBe(50);
    const afterRead = addNote(markNoteRead(addNote([], n), n.id, 6), note("a.b", "Sync failed", 60));
    expect(afterRead).toHaveLength(2);
  });
  it("clears one row, and marks read only what was unread", () => {
    const all = fill("a.b", 3);
    expect(clearNote(all, all[1].id).map((n) => n.text)).toEqual(["line 2", "line 0"]);
    const read = markNoteRead(all, all[0].id, 100);
    expect(markNoteRead(read, all[0].id, 200)[0].readAt).toBe(100);
  });
});

describe("what is stored", () => {
  it("stores only what the notification showed: never the view's params, the button or an undo", () => {
    const n = note("dev.mini.agent", "Run finished", 1, { action: "Open", view: { appId: "dev.mini.agent", viewId: "run", slot: "pane", params: { runId: "r1", token: "s3cret" } } });
    const stored = serializeNotes([n]);
    const text = JSON.stringify(stored);
    expect(text).not.toContain("s3cret");
    expect(text).not.toContain("runId");
    expect(Object.keys(stored.notes[0]).sort()).toEqual(["appId", "at", "bare", "id", "readAt", "text"]);
  });
  it("after a restart a row whose view needed params opens the app itself, and one that did not opens its view", () => {
    const withParams = note("dev.mini.agent", "Run finished", 1, { view: { appId: "dev.mini.agent", viewId: "run", params: { runId: "r1" } } });
    const plain = note("dev.mini.schedule", "Standup in 5 minutes", 2, { view: { appId: "dev.mini.schedule", viewId: "day" } });
    const back = parseNotes(JSON.parse(JSON.stringify(serializeNotes([plain, withParams]))));
    expect(back.map(noteTarget)).toEqual([{ appId: "dev.mini.schedule", viewId: "day" }, { appId: "dev.mini.agent" }]);
    expect(back.map((n) => n.text)).toEqual(["Standup in 5 minutes", "Run finished"]);
  });
  it("reads damaged or foreign storage as nothing, and never more than the caps", () => {
    expect(parseNotes(null)).toEqual([]);
    expect(parseNotes("nope")).toEqual([]);
    expect(parseNotes({ v: 2, notes: [{}] })).toEqual([]);
    expect(parseNotes({ v: 1, notes: [{ id: "x", appId: "a.b", text: "ok", at: 1, readAt: null }, { id: 3 }, null, { id: "y", appId: "a.b", text: "", at: 1, readAt: null }] })).toHaveLength(1);
    const many = Array.from({ length: 5000 }, (_, i) => ({ id: `i${i}`, appId: `app.n${i % 50}`, text: "t".repeat(9000), at: i, readAt: null }));
    const read = parseNotes({ v: 1, notes: many });
    expect(read).toHaveLength(APP_NOTES_MAX);
    expect(read[0].text.length).toBe(APP_NOTE_TEXT_MAX);
  });
});

describe("the rows", () => {
  const name = (id: string) => (id === "dev.mini.browser" ? "Browser" : null);
  it("groups unread under New and the rest under Earlier, words each row with the app's name, never its id as a label when it has one", () => {
    let all = addNote([], note("dev.mini.browser", "Docs is back", 1000));
    all = addNote(all, note("dev.mini.browser", "2 snoozed tabs are back", 2000));
    all = markNoteRead(all, all[1].id, 2500);
    const groups = appGroups(all, name, 62_000);
    expect(groups.map((g) => g.label)).toEqual(["New", "Earlier"]);
    expect(groups[0].rows[0]).toMatchObject({ who: "Browser", text: "2 snoozed tabs are back", when: "1 min ago", unread: true, label: "Unread. Browser: 2 snoozed tabs are back. 1 min ago." });
    expect(groups[1].rows[0]).toMatchObject({ unread: false, label: "Browser: Docs is back. 1 min ago." });
  });
  it("says “An app that was removed” for an app that is gone, and leaves an empty group out", () => {
    const groups = appGroups([note("com.gone.app", "Hello", 1)], name, 2);
    expect(groups).toHaveLength(1);
    expect(groups[0].rows[0].who).toBe("An app that was removed");
  });
});
