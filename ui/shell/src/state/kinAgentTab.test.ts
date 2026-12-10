// @vitest-environment happy-dom
// Kin, "the Agent run that found it": a tab the Agent opened publishes `found` from the chat whose run opened it (Browser
// core/kinFound.ts). The shell draws it with what it has: the tab's mark names the chat, and the chat's thread lights its tabs.
import { describe, expect, it } from "vitest";
import { kinEntries, kinGraph, kinMarkLabel } from "./rooms";
import { keyOf, type SbEntry } from "./sidebarModel";

const B = "dev.mini.browser", A = "dev.mini.agent";
const chat: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers" };
const tab = (id: string, from?: SbEntry["from"], extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: 1000, state: { agent: true }, ...(from ? { from } : {}), ...extra });
const found = { rel: "found" as const, id: "c1", appId: A };

describe("an agent tab and its chat", () => {
  it("the tab's mark names the chat, and the chat's thread holds its tabs", () => {
    const live = kinEntries([chat, tab("t1", [found]), tab("t2", [{ rel: "opened", id: "t1" }, found])], true);
    const g = kinGraph(live, []);
    expect(kinMarkLabel(g.of(keyOf({ appId: B, id: "t1" })))).toBe("Found by Ring buffers, 2 related");
    const thread = g.thread(keyOf(chat));
    expect(thread.filter((r) => r.dir === "to").map((r) => r.key)).toEqual(expect.arrayContaining([keyOf({ appId: B, id: "t1" }), keyOf({ appId: B, id: "t2" })]));
    expect(thread.find((r) => r.key === keyOf({ appId: B, id: "t1" }))).toMatchObject({ rel: "found", dir: "to", title: "Page t1" });
  });

  it("with Kin off the link is not drawn, and a private chat row is never named", () => {
    expect(kinGraph(kinEntries([chat, tab("t1", [found])], false), []).of(keyOf(chat))).toEqual([]);
    const hidden = kinEntries([{ ...chat, private: true }, tab("t1", [found])], true);
    const t1 = hidden.find((e) => e.id === "t1");
    expect(t1).toBeDefined();
    expect(t1?.from).toBeUndefined();
  });
});
