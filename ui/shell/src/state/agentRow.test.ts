import { describe, expect, it } from "vitest";
import { floatWaiting, floatWaitingEntries, isLiveRun, isWaitingRun, liveLineOf, liveRunOf, runAlone, waitsOnYou } from "./agentRow";
import { buildArc, buildInbox, present, tree, type Node, type SbEntry } from "./sidebarModel";

const AGENT = "dev.mini.agent";
const chat = (id: string, props: Partial<SbEntry> = {}): SbEntry => ({ appId: AGENT, id, kind: "chat", title: `Chat ${id}`, ...props });
const going = (id: string, parentId: string, title = "Comparing 212 rows…"): SbEntry =>
  ({ appId: AGENT, id: `run:${id}`, kind: "run", title, subtitle: `Chat ${parentId}`, parentId, state: { agent: true, loading: true } });
const waiting = (id: string, parentId: string): SbEntry =>
  ({ appId: AGENT, id: `run:${id}`, kind: "run", title: "Needs your approval", subtitle: `Chat ${parentId}`, parentId, state: { agent: true } });
const node = (entry: SbEntry, children: Node[] = []): Node => ({ entry, children });

describe("which runs are live", () => {
  it("reads going and waiting from the published state only", () => {
    expect(isLiveRun(going("r", "c"))).toBe(true);
    expect(isWaitingRun(going("r", "c"))).toBe(false);
    expect(isWaitingRun(waiting("r", "c"))).toBe(true);
    expect(isLiveRun(waiting("r", "c"))).toBe(false);
    // Interrupted (no agent mark), a chat, and an agent-driven tab are not runs that wait.
    expect(isWaitingRun({ kind: "run", state: { unread: true } })).toBe(false);
    expect(isWaitingRun({ kind: "chat", state: { agent: true } })).toBe(false);
    expect(isWaitingRun({ kind: "tab", state: { agent: true } })).toBe(false);
  });
});

describe("the live line", () => {
  it("takes the step from a live child run of the same app", () => {
    const run = node(going("1", "c"));
    const n = node(chat("c", { state: { agent: true } }), [node({ appId: "browser", id: "t", kind: "tab", title: "Tab", parentId: "c" }), run]);
    expect(liveRunOf(n)).toBe(run);
    expect(liveLineOf(n)).toEqual({ head: "Chat c", line: "Comparing 212 rows…", needs: false });
  });
  it("says the run waits on the person", () => {
    expect(liveLineOf(node(chat("c"), [node(waiting("1", "c"))]))).toEqual({ head: "Chat c", line: "Needs your approval", needs: true });
  });
  it("ignores a run of another app, an interrupted run and rows without runs", () => {
    expect(liveLineOf(node(chat("c"), [node({ ...going("1", "c"), appId: "other" })]))).toBeNull();
    expect(liveLineOf(node(chat("c"), [node({ ...going("1", "c"), state: { unread: true } })]))).toBeNull();
    expect(liveLineOf(node(chat("c")))).toBeNull();
  });
  it("leads a run drawn alone with what it belongs to, and puts the step under it", () => {
    expect(runAlone(going("1", "c"))).toBe(true);
    expect(liveLineOf(node(going("1", "c")))).toEqual({ head: "Chat c", line: "Comparing 212 rows…", needs: false });
    expect(liveLineOf(node(waiting("1", "c")))).toEqual({ head: "Chat c", line: "Needs your approval", needs: true });
    // Redacted, without a parent or without a subtitle: no swap.
    expect(liveLineOf(node({ ...going("1", "c"), redacted: true }))).toBeNull();
    expect(liveLineOf(node({ ...going("1", "c"), parentId: undefined }))).toBeNull();
    expect(liveLineOf(node({ ...going("1", "c"), subtitle: " " }))).toBeNull();
  });
});

describe("Needs you floats to the top of its list", () => {
  it("is stable and returns the same list when nothing waits", () => {
    const list = [1, 2, 3, 4];
    expect(floatWaiting(list, () => false)).toBe(list);
    expect(floatWaiting(list, (n) => n % 2 === 0)).toEqual([2, 4, 1, 3]);
  });
  it("floats a waiting run and its chat in a flat list", () => {
    const list = [chat("a"), chat("b"), going("1", "a"), waiting("2", "b"), chat("c")];
    expect(floatWaitingEntries(list).map((e) => e.id)).toEqual(["b", "run:2", "a", "run:1", "c"]);
    const calm = [chat("a"), going("1", "a")];
    expect(floatWaitingEntries(calm)).toBe(calm);
  });
  it("floats in present (flat lists: Inbox, Sites) and keeps snoozed rows out", () => {
    const list = [chat("a"), chat("b", { snoozedUntil: 500 }), chat("c"), waiting("2", "c")];
    expect(present(list, 100).map((e) => e.id)).toEqual(["c", "run:2", "a"]);
    expect(buildInbox(list, 100).open[0]?.id).toBe("c");
  });
  it("floats a chat whose run waits to the top of a lineage list, and the run to the top of its children", () => {
    const tab: SbEntry = { appId: "browser", id: "t", kind: "tab", title: "Fares", parentId: "b" };
    const roots = tree([chat("a"), chat("b"), tab, waiting("2", "b")]);
    expect(roots.map((n) => n.entry.id)).toEqual(["b", "a"]);
    const [b, a] = roots;
    expect(b?.children.map((n) => n.entry.id)).toEqual(["run:2", "t"]);
    expect(b && waitsOnYou(b)).toBe(true);
    expect(a && waitsOnYou(a)).toBe(false);
  });
  it("lifts the waiting chat above newer chats in the Browser layout's Chats and runs", () => {
    const m = buildArc([chat("new", { lastActiveAt: 30 }), chat("old", { lastActiveAt: 10 }), waiting("2", "old")], 40);
    expect(m.sections.find((s) => s.id === "chat")?.nodes.map((n) => n.entry.id)).toEqual(["old", "new"]);
  });
});
