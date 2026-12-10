import { afterEach, describe, expect, it } from "vitest";
import type { ActivityEvent } from "@mini/types";
import { activityCall, callFields, callOrigin, type KnownAction } from "../activity/calls";
import { WINDOW_CALLS_MAX, isWindowCall, noteWindowCall, resetWindowCallsForTest } from "../../state/windowCalls";

afterEach(() => resetWindowCallsForTest());

const TAG: KnownAction = {
  id: "notes.tag.v1", title: "Tag a note",
  input: { type: "object", required: ["note", "color"], properties: { note: { type: "string" }, color: { enum: ["red", "blue"] }, pinned: { type: "boolean" } } },
};
const actions = (appId: string, id: string) => (appId === "dev.mini.notes" && id === TAG.id ? TAG : undefined);
const ev = (o: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id: "e1", at: 1, actor: { kind: "user" }, kind: "action.invoke", appId: "dev.mini.notes", action: TAG.id, summary: "You: Tag a note", result: "ok",
  detail: { invocation: "inv_1", input: { note: "Salary review with Dana", color: "red" } }, ...o,
});

describe("activityCall", () => {
  it("writes the line from the schema as placeholders, never from what the call was given", () => {
    const c = activityCall(ev(), actions);
    expect(c).toEqual({ line: `mini call notes.tag.v1 '{"note":"<note>","color":"<red|blue>"}'`, title: "Tag a note" });
    expect(c?.line).not.toContain("Dana");
  });
  it("gives nothing for a row that is not an action call, or an action Mini no longer has", () => {
    expect(activityCall(ev({ kind: "capability.call" }), actions)).toBeNull();
    expect(activityCall(ev({ action: "notes.gone.v1" }), actions)).toBeNull();
    expect(activityCall(ev({ appId: undefined }), actions)).toBeNull();
    expect(activityCall(ev({ action: undefined }), actions)).toBeNull();
  });
  it("a slim manifest row's required keys are still named, bare since their type is unknown", () => {
    expect(callFields({ required: ["text"] }).map((f) => [f.key, f.required])).toEqual([["text", true]]);
    const slim = activityCall(ev(), () => ({ id: TAG.id, title: "Tag a note", input: { required: ["note"] } }));
    expect(slim?.line).toBe(`mini call notes.tag.v1 '{"note":<note>}'`);
    expect(activityCall(ev(), () => ({ id: TAG.id, title: "Tag a note" }))?.line).toBe("mini call notes.tag.v1");
  });
});

describe("callOrigin", () => {
  it("a call this window made reads This window", () => {
    noteWindowCall("inv_1");
    expect(callOrigin(ev(), isWindowCall)).toMatchObject({ kind: "window", tag: "This window" });
  });
  it("mini call --as-agent reads Terminal and names the agent", () => {
    const o = callOrigin(ev({ actor: { kind: "external", agentId: "cli", name: "deploy-bot" } }), isWindowCall);
    expect(o).toEqual({ kind: "terminal", tag: "Terminal", words: "Called from a terminal with mini call, as deploy-bot." });
  });
  it("a call made as you that this window did not make says Mini cannot name the place, with no tag", () => {
    const o = callOrigin(ev(), isWindowCall);
    expect(o?.kind).toBe("elsewhere");
    expect(o?.tag).toBeUndefined();
  });
  it("calls by the Agent, an app or another external agent get nothing (Who says it), and so do other rows", () => {
    expect(callOrigin(ev({ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }), isWindowCall)).toBeNull();
    expect(callOrigin(ev({ actor: { kind: "external", agentId: "mcp_1", name: "Claude" } }), isWindowCall)).toBeNull();
    expect(callOrigin(ev({ kind: "request.decided" }), isWindowCall)).toBeNull();
  });
});

describe("windowCalls", () => {
  it("keeps ids only, bounded, oldest out first", () => {
    noteWindowCall(42);
    noteWindowCall("");
    expect(isWindowCall(42)).toBe(false);
    for (let i = 0; i <= WINDOW_CALLS_MAX; i++) noteWindowCall(`inv_${i}`);
    expect(isWindowCall("inv_0")).toBe(false);
    expect(isWindowCall(`inv_${WINDOW_CALLS_MAX}`)).toBe(true);
  });
});
