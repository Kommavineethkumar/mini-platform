// Pre-mended's fix planners (pages/common/fixPlanners.ts): each stages a fix only for the failure it knows, with a diff of
// exactly what changes, an apply that changes only that, and an undo that puts it back; rules and sign-ins win over any fix.
import { describe, expect, it, vi } from "vitest";
import type { SettingDef } from "@mini/types";
import {
  appSettingError, choiceDefault, failureNote, horizonWords, keyless, UNDO_HORIZON_MS, mcpStartError, modelKeyError, planFix, reconnectDelay, routeProvider, routingError, staleChoices, staleRoutes,
  type KeyFixProvider, type McpFixServer, type ModelKeyFixContext, type RoutingFixContext,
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

describe("models.key", () => {
  const anthropic: KeyFixProvider = { id: "anthropic", kind: "anthropic", models: ["claude-sonnet-4-5"] };
  const openai: KeyFixProvider = { id: "openai", kind: "openai", models: ["gpt-5", "gpt-5-mini"], default: "gpt-5-mini", apiKeyItem: "vault-1" };
  const ollama: KeyFixProvider = { id: "ollama", kind: "ollama", models: ["llama3.3"] };

  function keyCtx(routing: Record<string, string>, providers: KeyFixProvider[], extra: Partial<ModelKeyFixContext> = {}) {
    const store = { current: { ...routing } };
    const ctx: ModelKeyFixContext = { routing, providers, inOrg: false, update: vi.fn(async (change) => { store.current = change({ ...store.current }); }), ...extra };
    return { ctx, store };
  }

  it("a provider has no key only when it needs one and has neither a vault item nor an environment key", () => {
    expect(keyless(anthropic)).toBe(true);
    expect(keyless(openai)).toBe(false);
    expect(keyless({ ...anthropic, apiKeyEnv: "ANTHROPIC_API_KEY" })).toBe(false);
    expect(keyless(ollama)).toBe(false);
    expect(keyless({ id: "c", kind: "openai_compatible", models: ["m"] })).toBe(false);
  });

  it("finds the provider a route goes to the way the host does", () => {
    const ps = [anthropic, openai, ollama];
    expect(routeProvider("claude-sonnet-4-5", ps)?.id).toBe("anthropic");
    expect(routeProvider("openai/gpt-5", ps)?.id).toBe("openai");
    expect(routeProvider("nobody-offers-this", ps)).toBeUndefined();
  });

  it("says which tasks go to a provider with no key, and nothing when none do", () => {
    const err = modelKeyError({ routing: { agent: "claude-sonnet-4-5", chat: "gpt-5" }, providers: [anthropic, openai] })!;
    expect(err).toMatchObject({ source: "models.key", code: "missing_key", detail: { provider: "anthropic", keys: ["agent"] } });
    expect(err.message).toBe("Routing sends Agent tasks to Anthropic, which has no API key, so they fail when they run.");
    expect(modelKeyError({ routing: { chat: "gpt-5" }, providers: [anthropic, openai] })).toBeUndefined();
  });

  it("stages those tasks onto another provider that is set up, applies only them, and undoes", async () => {
    const { ctx, store } = keyCtx({ agent: "claude-sonnet-4-5", code: "anthropic/claude-sonnet-4-5", chat: "gpt-5" }, [anthropic, openai, ollama]);
    const fix = planFix(modelKeyError(ctx)!, ctx)!;
    expect(fix.summary).toBe("Use OpenAI for these 2 tasks until Anthropic has a working key. Your keys are not touched.");
    expect(fix.diff).toEqual([
      "− Agent tasks: claude-sonnet-4-5 (Anthropic)", "+ Agent tasks: gpt-5-mini (OpenAI)",
      "− Code and review: anthropic/claude-sonnet-4-5 (Anthropic)", "+ Code and review: gpt-5-mini (OpenAI)",
    ]);
    expect(fix.diff.join(" ")).not.toContain("vault-1");
    await fix.apply();
    expect(store.current).toEqual({ agent: "gpt-5-mini", code: "gpt-5-mini", chat: "gpt-5" });
    await fix.undo();
    expect(store.current).toEqual({ agent: "claude-sonnet-4-5", code: "anthropic/claude-sonnet-4-5", chat: "gpt-5" });
  });

  it("names the provider in the route when another one answers to the same model first", async () => {
    const twin: KeyFixProvider = { id: "local", kind: "openai_compatible", models: ["claude-sonnet-4-5"] };
    const { ctx, store } = keyCtx({ agent: "anthropic/claude-sonnet-4-5" }, [anthropic, { ...twin, id: "ahead", kind: "ollama", models: ["llama3.3"] }, twin]);
    const fix = planFix(modelKeyError(ctx)!, ctx)!;
    await fix.apply();
    expect(store.current).toEqual({ agent: "llama3.3" });
    const shadow = keyCtx({ agent: "anthropic/claude-sonnet-4-5" }, [anthropic, twin]);
    // `twin` offers the very model, but a bare "claude-sonnet-4-5" would still go to Anthropic first.
    await planFix(modelKeyError(shadow.ctx)!, shadow.ctx)!.apply();
    expect(shadow.store.current).toEqual({ agent: "local/claude-sonnet-4-5" });
  });

  it("apply and undo leave a route someone changed since", async () => {
    const { ctx, store } = keyCtx({ agent: "claude-sonnet-4-5" }, [anthropic, ollama]);
    const fix = planFix(modelKeyError(ctx)!, ctx)!;
    store.current = { agent: "gpt-5" };
    await fix.apply();
    expect(store.current).toEqual({ agent: "gpt-5" });
    store.current = { agent: "llama3.3" };
    await fix.undo();
    expect(store.current).toEqual({ agent: "claude-sonnet-4-5" });
    store.current = { agent: "claude-haiku-4-5" };
    await fix.undo();
    expect(store.current).toEqual({ agent: "claude-haiku-4-5" });
  });

  it("stages nothing with no other provider set up, inside an organisation, or once the key is there", () => {
    const alone = keyCtx({ agent: "claude-sonnet-4-5" }, [anthropic, { ...openai, apiKeyItem: undefined }]);
    expect(planFix(modelKeyError(alone.ctx)!, alone.ctx)).toBeUndefined();
    const org = keyCtx({ agent: "claude-sonnet-4-5" }, [anthropic, ollama], { inOrg: true });
    expect(planFix(modelKeyError(org.ctx)!, org.ctx)).toBeUndefined();
    const fixed = keyCtx({ agent: "claude-sonnet-4-5" }, [{ ...anthropic, apiKeyItem: "v" }, ollama]);
    expect(planFix({ source: "models.key", code: "missing_key", message: "x", detail: { provider: "anthropic" } }, fixed.ctx)).toBeUndefined();
  });

  it("takes the host's own errors: a missing key by its words, a refused key by status 401 or 403", () => {
    const { ctx } = keyCtx({ agent: "claude-sonnet-4-5" }, [anthropic, ollama]);
    expect(planFix({ source: "models.key", code: "invalid_input", message: "provider `anthropic` has no API key; add one in Settings → Models" }, ctx)?.diff)
      .toEqual(["− Agent tasks: claude-sonnet-4-5 (Anthropic)", "+ Agent tasks: llama3.3 (Ollama)"]);
    const keyed = keyCtx({ agent: "claude-sonnet-4-5" }, [{ ...anthropic, apiKeyItem: "v" }, ollama]);
    const refused = (status: number) => planFix({ source: "models.key", code: "upstream_error", message: "invalid x-api-key", detail: { provider: "anthropic", status } }, keyed.ctx);
    expect(refused(401)).toBeDefined();
    expect(refused(403)).toBeDefined();
    expect(refused(500)).toBeUndefined();
    expect(planFix({ source: "models.key", code: "unauthenticated", message: "x", detail: { provider: "anthropic" } }, ctx)).toBeUndefined();
  });
});

describe("no fix, only true words", () => {
  it("a host Mini cannot reach: nothing was lost and it tries again, but only when the card can retry", () => {
    const n = failureNote("Mini cannot reach its host. Check that it is running, then try again.", { canRetry: true })!;
    expect(n).toMatchObject({ kind: "link", retries: true, safe: "Nothing was lost. Mini will try again when it reconnects.", also: "Mini will try again when it reconnects." });
    expect(n.todo).toContain("Check that Mini is still running.");
    expect(failureNote("Cannot reach Mini on this computer. Is it still running?", { canRetry: true })?.kind).toBe("link");
    const none = failureNote("Mini cannot reach its host.", { canRetry: false })!;
    expect(none.retries).toBe(false);
    expect(none.safe).toBeUndefined();
  });

  it("a portal or network it cannot reach asks to check the connection", () => {
    expect(failureNote("The portal did not answer properly. Could not reach the portal: io: Connection refused", { canRetry: true })?.todo).toContain("internet connection");
    expect(failureNote("Failed to fetch", { canRetry: true })?.kind).toBe("link");
  });

  it("a full disk, in the words of each system, gets the one thing to do and no promise", () => {
    for (const m of ["Something went wrong inside Mini: No space left on device (os error 28)", "There is not enough space on the disk. (os error 112)", "database or disk is full"]) {
      const n = failureNote(m, { canRetry: true })!;
      expect(n).toMatchObject({ kind: "storage", retries: false, todo: "Free some space on this computer, then try again." });
      expect(n.safe).toBeUndefined();
    }
  });

  it("anything else gets nothing", () => {
    expect(failureNote("That no longer exists. It may have been removed.", { canRetry: true })).toBeUndefined();
    expect(failureNote("A rule blocks this.", { canRetry: true })).toBeUndefined();
  });

  it("waits 2, 4, 8, 16 seconds, then every 30", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(reconnectDelay)).toEqual([2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });
});

// Fourth step: a fix that changes several things lists its changes (each gets a tick), applies and undoes only the ticked
// ones, tries them on a copy of the routing as it is now (nothing real changes), and says how long Undo stays.
describe("several changes: ticks, a try on a copy, and the undo horizon", () => {
  it("a fix with one change has no parts and no trial; every fix keeps Undo for 10 minutes", () => {
    const { ctx } = routingCtx({ chat: "gpt-4o" });
    const fix = planFix(routingError(ctx)!, ctx)!;
    expect(fix.parts).toBeUndefined();
    expect(fix.trial).toBeUndefined();
    expect(fix.undoFor).toBe(UNDO_HORIZON_MS);
    expect(horizonWords(UNDO_HORIZON_MS)).toBe("10 minutes");
    expect([horizonWords(1000), horizonWords(30_000), horizonWords(60_000), horizonWords(3_600_000)]).toEqual(["1 second", "30 seconds", "1 minute", "1 hour"]);
  });

  it("stale routes: one part per task, apply and undo only the ticked ones, and the result says which", async () => {
    const { ctx, store } = routingCtx({ chat: "gpt-4o", code: "gone/model", agent: "claude-sonnet-4-5" });
    const fix = planFix(routingError(ctx)!, ctx)!;
    expect(fix.parts).toEqual([
      { key: "chat", label: "Chat and quick answers", from: "gpt-4o", to: "Provider default" },
      { key: "code", label: "Code and review", from: "gone/model", to: "Provider default" },
    ]);
    await fix.apply(["code"]);
    expect(store.current).toEqual({ chat: "gpt-4o", agent: "claude-sonnet-4-5" });
    expect(fix.doneFor!(["code"])).toBe("Sent Code and review back to the provider default. The others are as they were.");
    expect(fix.doneFor!(["chat", "code"])).toBe("These tasks now use the provider default.");
    await fix.undo(["code"]);
    expect(store.current).toEqual({ chat: "gpt-4o", code: "gone/model", agent: "claude-sonnet-4-5" });
    // No keys: everything, as before.
    await fix.apply();
    expect(store.current).toEqual({ agent: "claude-sonnet-4-5" });
  });

  it("the try reads the routing as it is now, changes only a copy, and judges each ticked task with the page's own check", async () => {
    const { ctx, store } = routingCtx({ chat: "gpt-4o", code: "gone/model" });
    const read = vi.fn(async () => ({ ...store.current }));
    const fix = planFix(routingError(ctx)!, { ...ctx, read })!;
    const r = await fix.trial!(["chat"]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(ctx.update).not.toHaveBeenCalled();
    expect(store.current).toEqual({ chat: "gpt-4o", code: "gone/model" });
    expect(r).toEqual({
      pass: true,
      parts: [{ key: "chat", pass: true, note: "Chat and quick answers would use the provider default, which a connected provider answers." }],
      said: "Tried on a copy of your routing: the ticked change works. The change you left out stays as it is and still fails when it runs.",
    });
    // Someone set a route to another model no provider offers since: on the copy that task still fails, so the try fails.
    store.current = { chat: "gpt-4o", code: "also/gone" };
    const bad = await fix.trial!(["chat", "code"]);
    expect(bad.pass).toBe(false);
    expect(bad.parts.map((p) => [p.key, p.pass])).toEqual([["chat", true], ["code", false]]);
    expect(bad.parts[1].note).toBe("Code and review is still routed to “also/gone”, which no connected provider offers.");
    expect(bad.said).toBe("Tried on a copy of your routing: 1 of 2 ticked changes still fail.");
    // Nothing ticked never passes.
    expect((await fix.trial!([])).pass).toBe(false);
  });

  it("a provider with no key: one part per task, the copy checks each moved task reaches a provider that is set up", async () => {
    const anthropic: KeyFixProvider = { id: "anthropic", kind: "anthropic", models: ["claude-sonnet-4-5"] };
    const openai: KeyFixProvider = { id: "openai", kind: "openai", models: ["gpt-5"], apiKeyItem: "vault-1" };
    const store = { current: { agent: "claude-sonnet-4-5", code: "anthropic/claude-sonnet-4-5" } as Record<string, string> };
    const ctx: ModelKeyFixContext = {
      routing: { ...store.current }, providers: [anthropic, openai], inOrg: false,
      update: vi.fn(async (change) => { store.current = change({ ...store.current }); }),
      read: async () => ({ ...store.current }),
    };
    const fix = planFix(modelKeyError(ctx)!, ctx)!;
    expect(fix.parts?.map((p) => [p.key, p.from, p.to])).toEqual([
      ["agent", "claude-sonnet-4-5 (Anthropic)", "gpt-5 (OpenAI)"],
      ["code", "anthropic/claude-sonnet-4-5 (Anthropic)", "gpt-5 (OpenAI)"],
    ]);
    const r = await fix.trial!(["agent", "code"]);
    expect(r.pass).toBe(true);
    expect(r.parts[0].note).toBe("Agent tasks would go to gpt-5 on OpenAI, which is set up.");
    expect(r.said).toBe("Tried on a copy of your routing: all 2 ticked changes work.");
    expect(ctx.update).not.toHaveBeenCalled();
    await fix.apply(["agent"]);
    expect(store.current).toEqual({ agent: "gpt-5", code: "anthropic/claude-sonnet-4-5" });
    expect(fix.doneFor!(["agent"])).toBe("Moved Agent tasks to gpt-5 on OpenAI. The others still go to Anthropic.");
    await fix.undo(["agent"]);
    expect(store.current).toEqual({ agent: "claude-sonnet-4-5", code: "anthropic/claude-sonnet-4-5" });
  });
});
