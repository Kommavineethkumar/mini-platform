import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { AgentStore } from "../src/core/store";
import { FakePlatform, action, done, opts, text, tool } from "./fake";
import { evaluatePermissionRules } from "../src/core/permissions";
import type { KvStore, PermissionRule } from "../src/core/types";
import { MAX_WORKSPACE_RULES, WORKSPACE_RULES_KEY, addWorkspaceRule, asWorkspaceRules, readWorkspaceRules, removeWorkspaceRule, withWorkspaceRules } from "../src/core/workspace-rules";

const rule = (id: string, decision: PermissionRule["decision"], actionPattern = "mail.send.v1", scope: PermissionRule["scope"] = "workspace"): PermissionRule => ({ id, actionPattern, decision, scope, createdAt: 1 });
function mem(start: Record<string, unknown> = {}): KvStore & { data: Record<string, unknown> } {
  const data = { ...start };
  return { data, get: async <T,>(k: string) => data[k] as T | undefined, set: async (k: string, v: unknown) => { data[k] = v; } };
}

describe("workspace-wide permission rules", () => {
  it("reads no rules from an empty store, drops entries that are not rules, and refuses a value that is not a list", async () => {
    expect(await readWorkspaceRules(mem())).toEqual([]);
    expect(asWorkspaceRules([rule("a", "deny"), { id: "b" }, { id: "c", actionPattern: "x", decision: "maybe" }, 3, null])).toEqual([rule("a", "deny")]);
    await expect(readWorkspaceRules(mem({ [WORKSPACE_RULES_KEY]: { not: "a list" } }))).rejects.toThrow("could not be read");
  });

  it("does not turn a failed read into no rules", async () => {
    const store: KvStore = { get: async () => { throw new Error("storage is down"); }, set: async () => {} };
    await expect(readWorkspaceRules(store)).rejects.toThrow("storage is down");
  });

  it("adds a rule with the workspace scope and a trimmed pattern, and removes it by id", async () => {
    const store = mem();
    expect(await addWorkspaceRule(store, { actionPattern: "  mail.*  ", decision: "deny" }, "r1", 5)).toEqual([{ id: "r1", actionPattern: "mail.*", decision: "deny", scope: "workspace", createdAt: 5 }]);
    await addWorkspaceRule(store, { actionPattern: "notes.*", decision: "allow" }, "r2", 6);
    expect((await readWorkspaceRules(store)).map((r) => r.id)).toEqual(["r1", "r2"]);
    expect((await removeWorkspaceRule(store, "r1")).map((r) => r.id)).toEqual(["r2"]);
    await expect(addWorkspaceRule(store, { actionPattern: " ", decision: "deny" }, "r3")).rejects.toThrow("action pattern");
  });

  it("holds at most the limit", async () => {
    const store = mem({ [WORKSPACE_RULES_KEY]: Array.from({ length: MAX_WORKSPACE_RULES }, (_, i) => rule(`r${i}`, "ask")) });
    await expect(addWorkspaceRule(store, { actionPattern: "x", decision: "deny" }, "more")).rejects.toThrow("at most");
  });

  it("gives a run its own rules, then the workspace's, each once", () => {
    const own = [rule("c1", "allow", "notes.*", "chat")];
    expect(withWorkspaceRules(own, [rule("w1", "deny")])?.map((r) => r.id)).toEqual(["c1", "w1"]);
    expect(withWorkspaceRules(withWorkspaceRules(own, [rule("w1", "deny")]), [rule("w1", "deny")])?.map((r) => r.id)).toEqual(["c1", "w1"]);
    expect(withWorkspaceRules(undefined, [])).toBeUndefined();
    expect(withWorkspaceRules(own, [])).toEqual(own);
  });

  it("gives a narrowed run the workspace's ask and deny rules but not its allow rules", () => {
    expect(withWorkspaceRules([], [rule("w1", "allow"), rule("w2", "ask"), rule("w3", "deny")], true)?.map((r) => r.id)).toEqual(["w2", "w3"]);
    expect(withWorkspaceRules(undefined, [rule("w1", "allow")], true)).toBeUndefined();
  });

  it("a workspace deny holds against a chat's equally specific allow, and a more specific chat rule still wins", () => {
    const merged = withWorkspaceRules([rule("c1", "allow", "mail.send.v1", "chat")], [rule("w1", "deny", "mail.send.v1")]);
    expect(evaluatePermissionRules(merged, { action: "mail.send.v1" }).decision).toBe("deny");
    const specific = withWorkspaceRules([rule("c2", "allow", "mail.send.v1", "chat")], [rule("w2", "deny", "mail.*")]);
    expect(evaluatePermissionRules(specific, { action: "mail.send.v1" }).decision).toBe("allow");
  });
});

describe("workspace-wide rules in a run", () => {
  const call = () => [[tool("a", "notes__create__v1", { text: "x" }), done("tool_use")], [text("ok"), done()]];
  const platform = () => new FakePlatform({ actions: [action("notes.create.v1", "local")], script: call() });

  it("a workspace deny stops the call before the host, in a chat with no rules of its own", async () => {
    const p = platform();
    await addWorkspaceRule(p.store, { actionPattern: "notes.*", decision: "deny" }, "w1");
    await runTurn(p, { text: "x", options: opts({ mode: "full" }) });
    expect(p.invocations).toEqual([]);
  });

  it("holds next to the chat's own rules and next to rules the caller passes", async () => {
    const p = platform();
    await addWorkspaceRule(p.store, { actionPattern: "notes.create.v1", decision: "deny" }, "w1");
    await new AgentStore(p.store).saveConversation({ id: "c1", title: "t", createdAt: 1, updatedAt: 1, items: [], history: [], permissionRules: [rule("c", "allow", "notes.create.v1", "chat")] });
    await runTurn(p, { conversationId: "c1", text: "x", options: opts({ mode: "full" }) });
    expect(p.invocations).toEqual([]);
    const q = platform();
    await addWorkspaceRule(q.store, { actionPattern: "notes.create.v1", decision: "deny" }, "w1");
    await runTurn(q, { text: "x", options: opts({ mode: "full", permissionRules: [rule("c", "allow", "notes.create.v1", "chat")] }) });
    expect(q.invocations).toEqual([]);
  });

  it("runs the call once the rule is removed", async () => {
    const p = platform();
    await addWorkspaceRule(p.store, { actionPattern: "notes.*", decision: "deny" }, "w1");
    await removeWorkspaceRule(p.store, "w1");
    await runTurn(p, { text: "x", options: opts({ mode: "full" }) });
    expect(p.invocations.map((i) => i.action)).toEqual(["notes.create.v1"]);
  });

  it("does not start a run when the rules cannot be read", async () => {
    const p = platform();
    await p.store.set(WORKSPACE_RULES_KEY, "broken");
    await expect(runTurn(p, { text: "x", options: opts({ mode: "full" }) })).rejects.toThrow("could not be read");
    expect(p.invocations).toEqual([]);
  });
});
