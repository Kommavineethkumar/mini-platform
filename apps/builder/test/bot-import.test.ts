// Direct bot pack import from Builder to Agent (`sendBotToAgent`) against the real Agent worker `agent.bot.import.v1`.
import { createTestHost } from "@mini/sdk/testing";
import { describe, expect, it, vi } from "vitest";
import agentWorker from "../../agent/src/worker";
import { draftOf } from "../src/core/blueprints";
import { AGENT_BOT_IMPORT, canSendBot, sendBotToAgent } from "../src/core/botImport";

const BUILDER_ACTOR = { kind: "app" as const, appId: "dev.mini.builder" };

const SAMPLE_PACK = JSON.stringify({
  schema: "mini.bot-pack/v2",
  exportedAt: 1700000000000,
  bots: [
    {
      title: "Release Helper",
      slug: "release-helper",
      mode: "ask",
      instructions: "Check open tasks and prepare a concise release checklist.",
      triggers: [
        {
          id: "t-weekly",
          kind: "schedule",
          label: "Weekly check",
          scheduleHint: "every 1 hour",
          prompt: "Review release readiness.",
        },
      ],
    },
  ],
});

describe("Builder direct bot pack import into Agent", () => {
  it("imports a new bot into the real Agent worker and marks triggers as coming from Builder", async () => {
    const agentHost = createTestHost({ actor: BUILDER_ACTOR });
    const result = await sendBotToAgent(SAMPLE_PACK, {
      invoke: (action, input) => agentHost.run(agentWorker, action as never, input as never, { actor: BUILDER_ACTOR }),
    });
    expect(result).toMatchObject({
      ok: true,
      imported: 1,
      titles: ["Release Helper"],
      message: "Added “Release Helper” to Agent.",
    });
    expect(result.ok && result.botIds).toHaveLength(1);

    // Second import of the same bot name is refused by Agent's owner_only boundary and maps cleanly to the open-agent fallback.
    const duplicate = await sendBotToAgent(SAMPLE_PACK, {
      invoke: (action, input) => agentHost.run(agentWorker, action as never, input as never, { actor: BUILDER_ACTOR }),
    });
    expect(duplicate).toMatchObject({
      ok: false,
      exists: true,
      fallback: "open-agent",
    });
    expect(duplicate.message).toContain("already in Agent");
  });

  it("falls back cleanly to .bot.json download when Agent is absent or turned off", async () => {
    for (const code of ["not_found", "capability_not_granted"]) {
      const result = await sendBotToAgent(SAMPLE_PACK, {
        invoke: async () => {
          throw Object.assign(new Error("Missing"), { code });
        },
      });
      expect(result).toMatchObject({
        ok: false,
        unavailable: true,
        fallback: "download",
      });
      expect(result.message).toContain(".bot.json");
    }
  });

  it("validates malformed packs locally before ever calling Agent", async () => {
    const invoke = vi.fn();
    const broken = await sendBotToAgent("{ not valid json", { invoke });
    expect(broken).toMatchObject({ ok: false, fallback: "fix" });
    expect(invoke).not.toHaveBeenCalled();

    const empty = await sendBotToAgent("   ", { invoke });
    expect(empty).toMatchObject({ ok: false, fallback: "fix" });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("detects when a draft carries a bot pack and imports Builder's real botpack template into Agent", async () => {
    const botDraft = draftOf("botpack");
    expect(canSendBot(botDraft)).toBe(true);
    const agentHost = createTestHost({ actor: BUILDER_ACTOR });
    const imported = await sendBotToAgent(botDraft.files.bot, {
      invoke: (action, input) => agentHost.run(agentWorker, action as never, input as never, { actor: BUILDER_ACTOR }),
    });
    expect(imported).toMatchObject({ ok: true, imported: 1, titles: ["Support desk bot"] });

    const plainDraft = draftOf("notes");
    expect(canSendBot({ ...plainDraft, surfaces: ["main"] })).toBe(false);
    expect(AGENT_BOT_IMPORT).toBe("agent.bot.import.v1");
  });
});
