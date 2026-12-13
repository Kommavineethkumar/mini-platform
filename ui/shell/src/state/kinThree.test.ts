// @vitest-environment happy-dom
// Kin round one hundred and two: which three rows "Open 3 side by side" picks from a pulled thread (`kinThreePlan`).
import { describe, expect, it } from "vitest";
import { kinThreePlan, threeNames } from "./kinThree";
import type { KinRelative } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

const A = "dev.mini.agent", N = "dev.mini.notes", T = "dev.mini.terminal", B = "dev.mini.browser";
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat" };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes" };
const NOTE2: SbEntry = { appId: N, id: "n2", kind: "item", title: "Older notes" };
const PTY: SbEntry = { appId: T, id: "pty:1", kind: "session", title: "zsh" };
const TAB: SbEntry = { appId: B, id: "t1", kind: "tab", title: "Ring buffers" };
const rel = (entry: SbEntry, dir: "from" | "to", o: Partial<KinRelative> = {}): KinRelative =>
  ({ key: keyOf(entry), rel: "made", dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });
const canRow = (e: SbEntry) => e.appId !== B && !e.private && !e.redacted;
const titles = (rows: SbEntry[] | null) => rows?.map((e) => e.title) ?? null;

describe("kinThreePlan", () => {
  it("picks the chat, the note its run made and the shell started from it, in the thread's order", () => {
    expect(titles(kinThreePlan(CHAT, [rel(NOTE, "to"), rel(PTY, "to", { rel: "opened" })], { canRow }))).toEqual(["Ring buffers chat", "Queue notes", "zsh"]);
  });

  it("puts what the row came from on its left: from the shell's thread, the chat, then the shell, then what came from the shell", () => {
    const fromShell = [rel(CHAT, "from", { rel: "opened" }), rel(NOTE, "to", { rel: "opened" })];
    expect(titles(kinThreePlan(PTY, fromShell, { canRow }))).toEqual(["Ring buffers chat", "zsh", "Queue notes"]);
    // Two steps back: where the thread started first, as the thread draws it.
    const chain = [rel(NOTE, "from", { depth: 2 }), rel(CHAT, "from", { rel: "opened" })];
    expect(titles(kinThreePlan(PTY, chain, { canRow }))).toEqual(["Queue notes", "Ring buffers chat", "zsh"]);
  });

  it("prefers rows of an app not picked yet, then the nearest", () => {
    // A chat with two notes and a shell: one note (the nearest, listed first) and the shell.
    const list = [rel(NOTE, "to"), rel(NOTE2, "to"), rel(PTY, "to", { rel: "opened", depth: 2 })];
    expect(titles(kinThreePlan(CHAT, list, { canRow }))).toEqual(["Ring buffers chat", "Queue notes", "zsh"]);
    // With no shell, the two notes.
    expect(titles(kinThreePlan(CHAT, [rel(NOTE, "to"), rel(NOTE2, "to")], { canRow }))).toEqual(["Ring buffers chat", "Queue notes", "Older notes"]);
    // A nearer row of a new app wins over a farther one.
    const far = [rel(NOTE, "to", { depth: 2 }), rel(PTY, "to", { rel: "opened" }), rel(NOTE2, "to")];
    expect(titles(kinThreePlan(CHAT, far, { canRow }))).toEqual(["Ring buffers chat", "zsh", "Older notes"]);
  });

  it("is null with fewer than three rows that can be panes", () => {
    expect(kinThreePlan(CHAT, [rel(NOTE, "to")], { canRow })).toBeNull();
    // A tab is no row of another app; a closed relative has nothing to show.
    expect(kinThreePlan(CHAT, [rel(NOTE, "to"), rel(TAB, "to", { rel: "found" })], { canRow })).toBeNull();
    expect(kinThreePlan(CHAT, [rel(NOTE, "to"), { ...rel(PTY, "to"), entry: null }], { canRow })).toBeNull();
    // The row itself must be able to be a pane.
    expect(kinThreePlan(TAB, [rel(NOTE, "to"), rel(PTY, "to")], { canRow })).toBeNull();
  });

  it("never picks a private, redacted or walled relative, the row twice, or anything for a private row", () => {
    const list = [rel(NOTE, "to"), rel(PTY, "to")];
    expect(kinThreePlan(CHAT, [rel(NOTE, "to"), { ...rel(PTY, "to"), private: true }], { canRow })).toBeNull();
    expect(kinThreePlan(CHAT, [rel(NOTE, "to"), rel({ ...PTY, redacted: true }, "to")], { canRow: (e) => e.appId !== B })).toBeNull();
    expect(kinThreePlan(CHAT, list, { canRow, walled: (r) => r.entry === PTY })).toBeNull();
    expect(kinThreePlan(CHAT, [rel(NOTE, "to"), rel(NOTE, "to"), rel(CHAT, "from")], { canRow })).toBeNull();
    expect(kinThreePlan({ ...CHAT, private: true }, list, { canRow: () => true })).toBeNull();
  });

  it("names the three as the button says them", () => {
    expect(threeNames([CHAT, NOTE, PTY])).toBe("Ring buffers chat, Queue notes and zsh");
    expect(threeNames([CHAT])).toBe("Ring buffers chat");
    expect(threeNames([])).toBe("");
  });
});
