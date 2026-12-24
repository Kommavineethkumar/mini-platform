// A dry run never starts an outside agent (`core/rehearsal.ts`): not as its model, its fallback, or the one it escalates to.
import { describe, expect, it } from "vitest";
import { runBotSandboxTest } from "../src/core/bot-test";
import { runTurn } from "../src/core/loop";
import { REHEARSAL_WORDS, outsideAgent, outsideAgentOf, rehearsalPlatform } from "../src/core/rehearsal";
import { AgentStore } from "../src/core/store";
import type { Conversation, ModelInfo } from "../src/core/types";
import { FakePlatform, done, opts, text, tool } from "./fake";

const CLAUDE_CODE: ModelInfo = { id: "opus", name: "Claude Code", provider: "agent", providerKind: "local_agent" };
const MODELS: ModelInfo[] = [
  { id: "small", name: "Small", provider: "api", providerKind: "openai", default: true },
  CLAUDE_CODE,
  { id: "shared", provider: "api", providerKind: "openai" },
  { id: "shared", name: "Codex", provider: "agent", providerKind: "local_agent" },
];
const REFUSED = REHEARSAL_WORDS.refused("Claude Code");

function platform(script: ConstructorParameters<typeof FakePlatform>[0] extends infer O ? NonNullable<O> extends { script?: infer S } ? S : never : never = [[text("Hi."), done()]], models: ModelInfo[] | Error = MODELS) {
  const p = new FakePlatform({ script });
  return Object.assign(p, { listModels: async () => { if (models instanceof Error) throw models; return models; } });
}

async function withBot(p: FakePlatform, more: Partial<Conversation> = {}): Promise<Conversation> {
  const bot = { id: "bot", title: "Scout", bot: true, botMode: "full", createdAt: 1, updatedAt: 1, items: [], history: [], ...more } as Conversation;
  await new AgentStore(p.store).saveConversation(bot);
  return bot;
}

describe("which choice is an outside agent", () => {
  it("goes by the provider's kind, and by the host's default when none is chosen", () => {
    expect(outsideAgent(MODELS, "agent", "opus")?.name).toBe("Claude Code");
    expect(outsideAgent(MODELS, "api", "small")).toBeUndefined();
    expect(outsideAgent(MODELS, undefined, undefined)).toBeUndefined();
    expect(outsideAgent([{ ...CLAUDE_CODE, default: true }], undefined, undefined)?.id).toBe("opus");
    expect(outsideAgentOf(MODELS, "agent::opus")?.id).toBe("opus");
    expect(outsideAgentOf(MODELS, undefined)).toBeUndefined();
  });

  it("is careful with a bare name two providers have, and with one an agent's provider does not list", () => {
    expect(outsideAgent(MODELS, undefined, "shared")?.name).toBe("Codex");
    expect(outsideAgent(MODELS, "api", "shared")).toBeUndefined();
    expect(outsideAgent(MODELS, "agent", "newer")?.provider).toBe("agent");
  });
});

describe("a dry run", () => {
  it("does not start one, and saves nothing", async () => {
    const p = platform();
    await expect(runTurn(p, { text: "go", options: opts({ provider: "agent", model: "opus", dryRun: true }) })).rejects.toThrow(REFUSED);
    expect(p.requests).toHaveLength(0);
    expect(p.store.data.size).toBe(0);
  });

  it("still runs on an ordinary model, and a real run still starts one", async () => {
    const dry = platform();
    expect((await runTurn(dry, { text: "go", options: opts({ provider: "api", model: "small", dryRun: true }) })).run.status).toBe("done");
    const real = platform();
    expect((await runTurn(real, { text: "go", options: opts({ provider: "agent", model: "opus" }) })).run.status).toBe("done");
    expect(real.requests).toHaveLength(1);
  });

  it("does not start when Mini cannot tell what the model is", async () => {
    const p = platform(undefined, new Error("offline"));
    await expect(runTurn(p, { text: "go", options: opts({ provider: "api", model: "small", dryRun: true }) })).rejects.toThrow(REHEARSAL_WORDS.unknown);
    expect(p.requests).toHaveLength(0);
  });

  it("checks every model call, so a fallback cannot start one either", async () => {
    const p = platform([[text("Hi."), done()], [text("No."), done()]]);
    const dry = rehearsalPlatform(p);
    const ask = async (provider: string, model: string) => { for await (const _ of dry.complete({ provider, model, system: "", messages: [], stream: true })) { /* read it */ } };
    await ask("api", "small");
    await expect(ask("agent", "opus")).rejects.toThrow(REFUSED);
    expect(p.requests).toHaveLength(1);
    expect(rehearsalPlatform(dry)).toBe(dry);
  });
});

describe("the Test Bench", () => {
  it("refuses a bot on an outside agent instead of reporting a test that never ran", async () => {
    const p = platform();
    const bot = await withBot(p);
    await expect(runBotSandboxTest(p, bot, { botId: "bot", prompt: "Try it" }, opts({ provider: "agent", model: "opus" }))).rejects.toThrow(REFUSED);
    expect(p.requests).toHaveLength(0);
  });

  it("stops a check-in that hands over to one, and says why", async () => {
    const p = platform([[tool("t1", "escalate_model", { reason: "hard" }), done("tool_use")], [text("Changed things."), done()]]);
    const bot = await withBot(p, { botTriageModel: "api::small", botModel: "agent::opus" });
    const out = await runBotSandboxTest(p, bot, { botId: "bot", prompt: "Try it" }, opts({ provider: "api", model: "small", primaryModel: "agent::opus" }));
    expect(p.requests).toHaveLength(1);
    expect(out.status).toBe("error");
    expect(out.error).toContain(REFUSED);
  });
});
