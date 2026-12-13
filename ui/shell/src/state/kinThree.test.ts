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

  it("takes at most one row of the `once` kind, the row itself counted (round one hundred and eight: one Browser tab)", () => {
    const TAB2: SbEntry = { ...TAB, id: "t2", title: "Ring buffers, part 2" };
    const any = () => true;
    const once = (e: SbEntry) => e.kind === "tab";
    // A chat, the tab its run found and the note it made.
    expect(titles(kinThreePlan(CHAT, [rel(TAB, "to", { rel: "found" }), rel(NOTE, "to")], { canRow: any, once }))).toEqual(["Ring buffers chat", "Ring buffers", "Queue notes"]);
    // Two tabs found: the nearest (listed first) and the note, never both tabs.
    const two = [rel(TAB, "to", { rel: "found" }), rel(TAB2, "to", { rel: "found" }), rel(NOTE, "to", { depth: 2 })];
    expect(titles(kinThreePlan(CHAT, two, { canRow: any, once }))).toEqual(["Ring buffers chat", "Ring buffers", "Queue notes"]);
    expect(kinThreePlan(CHAT, [rel(TAB, "to", { rel: "found" }), rel(TAB2, "to", { rel: "found" })], { canRow: any, once })).toBeNull();
    // From a tab's own thread, no second tab: the chat that found it and the note that cites it.
    const fromTab = [rel(CHAT, "from", { rel: "found" }), rel(TAB2, "to", { rel: "opened" }), rel(NOTE, "to", { rel: "cites", depth: 2 })];
    expect(titles(kinThreePlan(TAB, fromTab, { canRow: any, once }))).toEqual(["Ring buffers chat", "Ring buffers", "Queue notes"]);
    // Without `once`, two tabs may be picked as before.
    expect(titles(kinThreePlan(CHAT, two.slice(0, 2), { canRow: any }))).toEqual(["Ring buffers chat", "Ring buffers", "Ring buffers, part 2"]);
  });

  it("takes up to `onceMost` rows of the `once` kind (round one hundred and eleven: two Browser tabs)", () => {
    const TAB2: SbEntry = { ...TAB, id: "t2", title: "Durable queues" };
    const TAB3: SbEntry = { ...TAB, id: "t3", title: "Ring buffers, part 3" };
    const any = () => true;
    const o = { canRow: any, once: (e: SbEntry) => e.kind === "tab", onceMost: 2 };
    // A chat whose run found two pages and made no note: the chat and both tabs.
    expect(titles(kinThreePlan(CHAT, [rel(TAB, "to", { rel: "found" }), rel(TAB2, "to", { rel: "found" })], o))).toEqual(["Ring buffers chat", "Ring buffers", "Durable queues"]);
    // With a note too, a row of a new app still comes first: the nearest tab and the note.
    const withNote = [rel(TAB, "to", { rel: "found" }), rel(TAB2, "to", { rel: "found" }), rel(NOTE, "to", { depth: 2 })];
    expect(titles(kinThreePlan(CHAT, withNote, o))).toEqual(["Ring buffers chat", "Ring buffers", "Queue notes"]);
    // From a tab's own thread: the tab it was opened from, the tab, and the note that cites it.
    const fromTab = [rel(TAB2, "from", { rel: "opened" }), rel(NOTE, "to", { rel: "cites" })];
    expect(titles(kinThreePlan(TAB, fromTab, o))).toEqual(["Durable queues", "Ring buffers", "Queue notes"]);
    // From a tab with two tabs on its thread and nothing else: never three tabs.
    expect(kinThreePlan(TAB, [rel(TAB2, "from", { rel: "opened" }), rel(TAB3, "to", { rel: "opened" })], o)).toBeNull();
    // A `onceMost` below one counts as one.
    expect(kinThreePlan(CHAT, withNote.slice(0, 2), { ...o, onceMost: 0 })).toBeNull();
  });

  it("names the three as the button says them", () => {
    expect(threeNames([CHAT, NOTE, PTY])).toBe("Ring buffers chat, Queue notes and zsh");
    expect(threeNames([CHAT])).toBe("Ring buffers chat");
    expect(threeNames([])).toBe("");
  });
});
