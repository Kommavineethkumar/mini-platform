// Kin across apps: a file the person opens in the Editor from an Agent chat names the chat's own row as where it came from
// (`kinFrom`), so the Editor can publish `opened` from it once the file is pinned. Only a chat that has a row and whose run
// may share names itself; the shell adds who sent it (`stampKinSource`), and the receiver reads it back (`kinSourceOf`).
import { kinSourceOf, stampKinSource } from "@mini/types";
import { describe, expect, it, vi } from "vitest";
import { EDITOR_APP, openInEditor } from "../src/ui/common";
import { chatKinFrom, type FoundRun } from "../src/ui/sidebar";

const conv = { id: "c1", lastRunId: "r1" };
const run = (over: Partial<FoundRun> = {}): FoundRun => ({ id: "r1", conversationId: "c1", startedAt: 1, steps: [], sources: [], files: [], ...over });

describe("chatKinFrom", () => {
  it("names the chat's own row", () => {
    expect(chatKinFrom(conv, { r1: run() })).toBe("c1");
    expect(chatKinFrom(conv, {})).toBe("c1"); // its run is not loaded: the chat itself
    expect(chatKinFrom(conv, undefined, run())).toBe("c1");
  });
  it("names nothing for no chat, an archived chat or a run of another chat", () => {
    expect(chatKinFrom(undefined, {})).toBeUndefined();
    expect(chatKinFrom({ ...conv, archived: true }, { r1: run() })).toBeUndefined();
    expect(chatKinFrom(conv, {}, run({ conversationId: "c2" }))).toBeUndefined();
  });
  it("names nothing when the run may not share: walled in a Room, private or Incognito", () => {
    expect(chatKinFrom(conv, { r1: run({ context: { room: "room-1", roomName: "Audit" } as never }) })).toBeUndefined();
    expect(chatKinFrom(conv, undefined, run({ context: { private: true } as never }))).toBeUndefined();
    const step = { id: "s1", kind: "tool", action: "browser.read.v1", input: { incognito: true }, status: "done", startedAt: 1 } as never;
    expect(chatKinFrom(conv, { r1: run({ steps: [step] }) })).toBeUndefined();
  });
});

describe("openInEditor", () => {
  it("sends the chat as kinFrom, which the shell stamps with the Agent and the Editor reads as opened", () => {
    const openView = vi.fn();
    expect(openInEditor({ mini: { ui: { openView } } as never }, "src/a.ts", 3, undefined, "c1")).toBe(true);
    const spec = openView.mock.calls[0]?.[0] as { app: string; params: unknown };
    expect(spec).toEqual({ app: EDITOR_APP, view: "main", params: { path: "src/a.ts", line: 3, kinFrom: "c1" } });
    expect(kinSourceOf(stampKinSource(spec.params, "dev.mini.agent"))).toEqual({ rel: "opened", id: "c1", appId: "dev.mini.agent" });
  });
  it("sends no kinFrom when there is none", () => {
    const openView = vi.fn();
    openInEditor({ mini: { ui: { openView } } as never }, "src/a.ts");
    expect(openView.mock.calls[0]?.[0]).toEqual({ app: EDITOR_APP, view: "main", params: { path: "src/a.ts" } });
  });
});
