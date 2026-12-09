// Pre-mended's fix planners (pages/common/fixPlanners.ts): each stages a fix only for the failure it knows, with a diff of
// exactly what changes, an apply that changes only that, and an undo that puts it back; rules and sign-ins win over any fix.
import { describe, expect, it, vi } from "vitest";
import type { SettingDef } from "@mini/types";
import {
  appSettingError, choiceDefault, mcpStartError, planFix, routingError, staleChoices, staleRoutes,
  type McpFixServer, type RoutingFixContext,
} from "../common/fixPlanners";

const providers = [{ id: "p1", models: ["claude-sonnet-4-5", "claude-haiku-4-5"] }, { id: "p2", models: ["llama3.3", "org/model"] }];

/** A routing store the planner reads and writes through `update`, like the page's (GET then PUT). */
function routingCtx(routing: Record<string, string>, extra: Partial<RoutingFixContext> = {}) {
  const store = { current: { ...routing } };
  const ctx: RoutingFixContext = {
    routing, providers, registrations: [{ id: "acp-1" }], inOrg: false,
    update: vi.fn(async (change) => { store.current = change({ ...store.current }); }),
    ...extra,
  };
  return { ctx, store };
}

describe("models.routing", () => {
  it("finds routes no provider can honour, and leaves agent registrations and slashed model names alone", () => {
    const routing = { chat: "gpt-4o", agent: "claude-sonnet-4-5", code: "gone/model", private: "acp-1/anything", default: "org/model" };
    expect(staleRoutes({ routing, providers, registrations: [{ id: "acp-1" }] })).toEqual([
      { key: "chat", value: "gpt-4o" }, { key: "code", value: "gone/model" },
    ]);
  });

  it("says nothing with no providers at all (another failure) or nothing stale", () => {
    expect(routingError({ routing: { chat: "gpt-4o" }, providers: [], registrations: [] })).toBeUndefined();
    expect(routingError({ routing: { chat: "llama3.3" }, providers, registrations: [] })).toBeUndefined();
  });

  it("stages the stale routes back to the provider default, applies only them, and undoes", async () => {
    const { ctx, store } = routingCtx({ chat: "gpt-4o", agent: "claude-sonnet-4-5" });
    const err = routingError(ctx)!;
    expect(err.message).toContain("“gpt-4o”");
    const fix = planFix(err, ctx)!;
    expect(fix.diff).toEqual(["− Chat and quick answers: gpt-4o", "+ Chat and quick answers: Provider default"]);
    expect(fix.summary).toContain("Chat and quick answers");
    await fix.apply();
    expect(store.current).toEqual({ agent: "claude-sonnet-4-5" });
    await fix.undo();
    expect(store.current).toEqual({ chat: "gpt-4o", agent: "claude-sonnet-4-5" });
  });

  it("apply skips a route changed since staging, and undo never overwrites a route set since", async () => {
    const { ctx, store } = routingCtx({ chat: "gpt-4o" });
    const fix = planFix(routingError(ctx)!, ctx)!;
    store.current = { chat: "llama3.3" };
    await fix.apply();
    expect(store.current).toEqual({ chat: "llama3.3" });
    store.current = {};
    await fix.apply();
    store.current = { chat: "claude-haiku-4-5" };
    await fix.undo();
    expect(store.current).toEqual({ chat: "claude-haiku-4-5" });
  });

  it("the host's own words narrow the fix to the provider that is gone", () => {
    const { ctx } = routingCtx({ chat: "gpt-4o", code: "gone/model" });
    const fix = planFix({ source: "models.routing", code: "not_found", message: "no model provider named `gone`" }, ctx)!;
    expect(fix.diff).toEqual(["− Code and review: gone/model", "+ Code and review: Provider default"]);
  });

  it("stages nothing inside an organisation (its gateway's models are valid routes the shell cannot see)", () => {
    const { ctx } = routingCtx({ chat: "gpt-4o" }, { inOrg: true });
    expect(planFix(routingError(ctx)!, ctx)).toBeUndefined();
  });

  it("a rule, a policy or a sign-in wins: no plan for those codes", () => {
    const { ctx } = routingCtx({ chat: "gpt-4o" });
    for (const code of ["denied_by_rule", "forbidden", "unauthenticated", "capability_not_granted"]) {
      expect(planFix({ source: "models.routing", code, message: "x" }, ctx)).toBeUndefined();
    }
  });
});

describe("mcp.server", () => {
  const server = (over: Partial<McpFixServer> = {}): McpFixServer => ({
    name: "files", enabled: true, status: "error", error: "`npx` is not installed on this machine, so MCP server files cannot start.", ...over,
  });

  it("only a server that is on, failed, and failed for a reason turning it off answers", () => {
    expect(mcpStartError(server())?.message).toContain("not installed");
    expect(mcpStartError(server({ error: "No such vault item." }))).toBeDefined();
    expect(mcpStartError(server({ enabled: false }))).toBeUndefined();
    expect(mcpStartError(server({ status: "running" }))).toBeUndefined();
    expect(mcpStartError(server({ error: "The server answered 500." }))).toBeUndefined();
  });

  it("stages turning that one server off, and undo turns it on", async () => {
    const setEnabled = vi.fn(async () => undefined);
    const s = server();
    const fix = planFix(mcpStartError(s)!, { server: s, setEnabled })!;
    expect(fix.diff).toEqual(["− files: On", "+ files: Off"]);
    await fix.apply();
    expect(setEnabled).toHaveBeenLastCalledWith("files", false);
    await fix.undo();
    expect(setEnabled).toHaveBeenLastCalledWith("files", true);
  });

  it("stages nothing for a failure it does not know", () => {
    const s = server({ error: "The server answered 500." });
    expect(planFix({ source: "mcp.server", message: "The server answered 500." }, { server: s, setEnabled: vi.fn() })).toBeUndefined();
  });
});

describe("app.setting", () => {
  const defs: SettingDef[] = [
    { key: "theme", type: "enum", title: "Theme", options: ["light", "dark"], default: "dark" },
    { key: "size", type: "enum", title: "Size", options: ["s", "m"] },
    { key: "name", type: "string", title: "Name" },
  ];

  it("finds choices that are no longer options, and their default", () => {
    expect(staleChoices(defs, { theme: "sepia", size: "m", name: "x" }).map((d) => d.key)).toEqual(["theme"]);
    expect(choiceDefault(defs[0])).toBe("dark");
    expect(choiceDefault(defs[1])).toBe("s");
    expect(choiceDefault({ ...defs[0], default: "sepia" })).toBe("light");
    expect(appSettingError(defs, { theme: "dark", size: "s" })).toBeUndefined();
  });

  it("stages that one choice back to its default in the form, and undo puts the old value back", async () => {
    const values: Record<string, string | boolean> = { theme: "sepia", size: "m", name: "x" };
    const setValue = vi.fn((k: string, v: string | boolean) => { values[k] = v; });
    const err = appSettingError(defs, values)!;
    expect(err.message).toContain("“sepia”");
    const fix = planFix(err, { app: "a", defs, values: { ...values }, setValue })!;
    expect(fix.diff).toEqual(["− Theme: sepia", "+ Theme: dark"]);
    expect(fix.done).toContain("Nothing is saved");
    await fix.apply();
    expect(values).toEqual({ theme: "dark", size: "m", name: "x" });
    await fix.undo();
    expect(values.theme).toBe("sepia");
  });
});
