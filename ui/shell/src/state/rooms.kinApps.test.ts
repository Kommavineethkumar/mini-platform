// @vitest-environment happy-dom
// Kin across apps (ROOMS-SPEC.md 3.8): a Browser tab opened from a link in another app's row (a Terminal session, a pinned
// PDF) publishes `opened` with that app; the model names that row, walks the thread through it, and calls it honestly once
// it is gone: "a Terminal session that ended" (another app's row "something now closed"), never "a closed tab", since it was no tab.
import { describe, expect, it } from "vitest";
import { closedName, kinEntries, kinGraph, kinMarkLabel } from "./rooms";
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
