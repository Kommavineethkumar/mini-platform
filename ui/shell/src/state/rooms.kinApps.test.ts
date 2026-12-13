// @vitest-environment happy-dom
// Kin across apps (ROOMS-SPEC.md 3.8): a Browser tab opened from a link in another app's row (a Terminal session, a pinned
// PDF) publishes `opened` with that app; the model names that row, walks the thread through it, and calls it honestly once
// it is gone: "a Terminal session that ended" (another app's row "something now closed"), never "a closed tab", since it was no tab.
import { describe, expect, it } from "vitest";
import { closedName, kinEntries, kinGraph, kinMarkLabel, kinRelLabel } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

const B = "dev.mini.browser", T = "dev.mini.terminal", R = "dev.mini.reader";
const K = (id: string, appId = B) => keyOf({ appId, id });
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, ...extra });
const session: SbEntry = { appId: T, id: "s1", kind: "session", title: "zsh · mini", openedAt: 900 };
const pdf: SbEntry = { appId: R, id: "docs/q3.pdf", kind: "item", title: "q3.pdf", openedAt: 900 };

describe("a tab opened from a link in another app", () => {
  const t1 = tab("t1", { from: [{ rel: "opened", id: "s1", appId: T }] });
  const t2 = tab("t2", { from: [{ rel: "opened", id: "t1" }] });

  it("reads Opened from the session, and the session's thread lifts the tabs", () => {
    const g = kinGraph(kinEntries([session, t1, t2], true) as SbEntry[], []);
    expect(kinMarkLabel(g.of(K("t1")))).toBe("Opened from zsh · mini, 2 related");
    expect(g.thread(K("s1", T)).map((r) => r.key)).toEqual([K("t1"), K("t2")]);
    expect(g.thread(K("t2")).map((r) => r.key)).toEqual([K("s1", T), K("t1")]);
  });

  it("names a pinned PDF the same way", () => {
    const g = kinGraph([pdf, tab("t3", { from: [{ rel: "opened", id: "docs/q3.pdf", appId: R }] })], []);
    expect(kinMarkLabel(g.of(K("t3")))).toBe("Opened from q3.pdf");
  });

  it("once the session has ended, says a Terminal session that ended; a closed opener tab is still a closed tab", () => {
    expect(kinMarkLabel(kinGraph([t1], []).of(K("t1")))).toBe("Opened from a Terminal session that ended");
    expect(kinMarkLabel(kinGraph([t2], []).of(K("t2")))).toBe("Opened from a closed tab");
    expect(closedName({ key: K("s1", T), acrossApps: true })).toBe("a Terminal session that ended");
    expect(closedName({ key: K("docs/q3.pdf", R), acrossApps: true })).toBe("something now closed"); // a PDF no longer pinned
    expect(closedName({ key: K("t9"), acrossApps: true })).toBe("a closed tab"); // a Browser row is a tab, whoever links it
    expect(closedName({ key: K("x", "browser") })).toBe("a closed tab");
  });

  it("with Kin off, the tab carries no link", () => {
    const off = kinEntries([session, t1], false) as SbEntry[];
    expect(off.find((e) => e.id === "t1")?.from).toBeUndefined();
  });
});

// Round ninety-three: a shell another app's own screen started in one of its folders (the Agent's "Open a terminal here", a
// chat's worktree) publishes `opened` from that app's row (apps/terminal/src/kinStarted.ts), so it sits on the chat's thread.
describe("a shell started from a chat's folder", () => {
  const A = "dev.mini.agent";
  const chat: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Fix login", openedAt: 800 };
  const shell: SbEntry = { appId: T, id: "s2", kind: "session", title: "zsh · fix-login", openedAt: 950, from: [{ rel: "opened", id: "c1", appId: A }] };
  const t5 = tab("t5", { from: [{ rel: "opened", id: "s2", appId: T }] });

  it("reads Opened from the chat, and the chat's thread lifts the shell and what was opened from it", () => {
    const g = kinGraph(kinEntries([chat, shell, t5], true) as SbEntry[], []);
    expect(kinMarkLabel(g.of(K("s2", T)))).toBe("Opened from Fix login, 2 related");
    const thread = g.thread(K("c1", A));
    expect(thread.map((r) => r.key)).toEqual([K("s2", T), K("t5")]);
    expect(kinRelLabel(thread[0] as (typeof thread)[number])).toBe("opened from it");
    expect(g.thread(K("t5")).map((r) => r.key)).toEqual([K("c1", A), K("s2", T)]);
  });

  it("once the chat has no row, the shell only says something now closed", () => {
    expect(kinMarkLabel(kinGraph([shell], []).of(K("s2", T)))).toBe("Opened from something now closed");
  });

  it("with Kin off, the shell carries no link", () => {
    const off = kinEntries([chat, shell], false) as SbEntry[];
    expect(off.find((e) => e.id === "s2")?.from).toBeUndefined();
  });
});
