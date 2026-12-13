// @vitest-environment happy-dom
// Kin (ROOMS-SPEC.md 3.8): the sets of loose tabs that came from one another, offered beside Tidy as stacks by provenance.
// Connected through openers, a chat that found them, a note that cites them or a closed tab a room remembers; never through
// a private row; only tabs a stack may take; never by title.
import { describe, expect, it } from "vitest";
import { KIN_STACK_MAX } from "./kinStack";
import { kinTidyLines, looseThreadWords, looseThreads } from "./kinLoose";
import { kinGraph, type Room } from "./rooms";
import type { SbEntry } from "./sidebarModel";

const B = "dev.mini.browser";
const AG = "dev.mini.agent";
const NO = "dev.mini.notes";
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ...extra });
const opened = (id: string, at = 1000) => ({ from: [{ rel: "opened" as const, id }], openedAt: at });
const found = (id: string, at = 1000) => ({ from: [{ rel: "found" as const, id, appId: AG }], openedAt: at });
const run = (rows: SbEntry[], loose = rows, rooms: Room[] = []) => looseThreads(loose, kinGraph(rows, rooms));
const ids = (rows: SbEntry[]) => rows.map((e) => e.id);

describe("looseThreads", () => {
  it("names a chain of loose tabs after where it starts, that tab first", () => {
    const rows = [tab("c", { ...opened("b", 3000), title: "Back pressure" }), tab("a", { title: "Ring buffers" }), tab("b", { ...opened("a", 2000), title: "Durable queues" }), tab("z", { title: "Lunch menu" })];
    const [t, ...rest] = run(rows);
    expect(rest).toEqual([]);
    expect(t.anchor.id).toBe("a");
    expect(ids(t.tabs)).toEqual(["a", "b", "c"]);
    expect(t.origin).toBe("Ring buffers");
    expect(looseThreadWords(t)).toBe("3 tabs from the Ring buffers thread");
  });

  it("joins tabs an Agent chat found, and names the set after the chat", () => {
    const chat: SbEntry = { appId: AG, id: "chat1", kind: "item", title: "Ring buffers chat" };
    const rows = [chat, tab("x", found("chat1", 1000)), tab("y", found("chat1", 2000)), tab("w")];
    const [t] = run(rows, rows.filter((e) => e.appId === B));
    expect(ids(t.tabs)).toEqual(["x", "y"]);
    expect(t.origin).toBe("Ring buffers chat");
  });

  it("joins a tab an Agent chat made with one it found, like found alone, and names the set after the chat", () => {
    const chat: SbEntry = { appId: AG, id: "chat1", kind: "item", title: "Ring buffers chat" };
    const made = (id: string, at = 1000) => ({ from: [{ rel: "made" as const, id, appId: AG }], openedAt: at });
    const rows = [chat, tab("x", made("chat1", 1000)), tab("y", found("chat1", 2000)), tab("w")];
    const [t] = run(rows, rows.filter((e) => e.appId === B));
    expect(ids(t.tabs)).toEqual(["x", "y"]);
    expect(t.origin).toBe("Ring buffers chat");
  });

  it("joins a tab copy Passing paper made with the tab it copied (`forked`), named after the original", () => {
    const rows = [tab("a", { title: "Ring buffers" }), tab("b", { from: [{ rel: "forked", id: "a" }], openedAt: 2000, title: "Ring buffers" }), tab("z", { title: "Lunch menu" })];
    const [t, ...rest] = run(rows);
    expect(rest).toEqual([]);
    expect(ids(t.tabs)).toEqual(["a", "b"]);
    expect(t.origin).toBe("Ring buffers");
  });

  it("joins two tabs a note cites, through the note", () => {
    const note: SbEntry = { appId: NO, id: "n1", kind: "item", title: "Queue notes", from: [{ rel: "cites", id: "p", appId: B }, { rel: "cites", id: "q", appId: B }] };
    const rows = [tab("p", { openedAt: 2000 }), tab("q", { openedAt: 1000 }), note];
    const [t] = run(rows, rows.filter((e) => e.appId === B));
    expect(ids(t.tabs)).toEqual(["q", "p"]);
  });

  it("joins through a tab already in a stack, but leaves that tab where it is", () => {
    const rows = [tab("g", { group: { id: "g1", title: "Mine" } }), tab("a", opened("g")), tab("b", opened("g"))];
    const [t] = run(rows, rows.slice(1));
    expect(ids(t.tabs)).toEqual(["a", "b"]);
    expect(t.origin).toBe("Page g");
  });

  it("joins through a closed tab a room remembers", () => {
    const room = { id: "r1", name: "Queues", tabs: {}, members: [{ appId: B, id: "gone", title: "Old search" }] } as unknown as Room;
    const rows = [tab("a", opened("gone")), tab("b", opened("gone"))];
    const graph = kinGraph(rows, [room]);
    const [t] = looseThreads(rows, graph);
    expect(ids(t.tabs).sort()).toEqual(["a", "b"]);
    expect(t.origin).toBe("Old search");
  });

  it("names a set whose start has gone by the name the graph was given for it, after a room's title (round one hundred and eighty-nine)", () => {
    const rows = [tab("a", opened("gone")), tab("b", opened("gone"))];
    const names = new Map([[`${B}\u001fgone`, "Ring buffers"]]);
    expect(looseThreads(rows, kinGraph(rows, [])).map((t) => t.origin)).toEqual([null]);
    const [t] = looseThreads(rows, kinGraph(rows, [], undefined, names));
    expect(t.origin).toBe("Ring buffers");
    expect(looseThreadWords(t)).toBe("2 tabs from the Ring buffers thread");
    const room = { id: "r1", name: "Queues", tabs: {}, members: [{ appId: B, id: "gone", title: "Old search" }] } as unknown as Room;
    expect(looseThreads(rows, kinGraph(rows, [room], undefined, names))[0]?.origin).toBe("Old search");
  });

  it("never walks through a private tab, and never gathers private, pinned or agent tabs", () => {
    const rows = [
      tab("p", { private: true }), tab("a", opened("p")), tab("b", opened("p")),
      tab("c"), tab("pin", { ...opened("c"), pinned: true }), tab("ag", { ...opened("c"), state: { agent: true } }),
    ];
    expect(run(rows)).toEqual([]);
  });

  it("offers nothing for tabs that share only a site or a title", () => {
    const rows = [tab("a", { title: "Ring buffers", url: "https://x.dev/a" }), tab("b", { title: "Ring buffers", url: "https://x.dev/b" })];
    expect(run(rows)).toEqual([]);
  });

  it("keeps separate threads apart, the largest first, at most 3", () => {
    const rows = [
      tab("a"), tab("a1", opened("a")),
      tab("b"), tab("b1", opened("b")), tab("b2", opened("b")),
      tab("c"), tab("c1", opened("c")),
      tab("d"), tab("d1", opened("d")),
    ];
    const out = run(rows);
    expect(out).toHaveLength(3);
    expect(ids(out[0].tabs)).toEqual(["b", "b1", "b2"]);
  });

  it("caps a set at what one stack takes and counts the rest", () => {
    const rows = [tab("root"), ...Array.from({ length: 11 }, (_, i) => tab(`k${i}`, opened("root", 2000 + i)))];
    // The graph lists at most 12 children per entry, so add a second step to pass the cap.
    const more = Array.from({ length: 8 }, (_, i) => tab(`m${i}`, opened("k0", 5000 + i)));
    const [t] = run([...rows, ...more]);
    expect(t.tabs).toHaveLength(KIN_STACK_MAX);
    expect(t.tabs[0].id).toBe("root");
    expect(t.left).toBe(rows.length + more.length - KIN_STACK_MAX);
  });

  it("tells Tidy the sets by tab id only", () => {
    const rows = [tab("a", { title: "Secret-ish title" }), tab("b", opened("a"))];
    const lines = kinTidyLines(run(rows));
    expect(lines.join("\n")).toContain("tab ids a, b");
    expect(lines.join("\n")).not.toContain("Secret-ish");
    expect(kinTidyLines([])).toEqual([]);
  });
});
