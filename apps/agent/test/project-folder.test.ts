// The run loop and a chat's project folder: which runs carry it, and how long a quiet agent is left alone there.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import type { ModelChunk, RunOptions } from "../src/core/types";
import { done, FakePlatform, opts, text } from "./fake";

const agent = (more: Partial<RunOptions> = {}) => opts({ provider: "acp_claude", model: "default", projectFolder: "stock", ...more });
const answers = () => new FakePlatform({ script: [[text("Built."), done()]] });

describe("a run in a chat with a project folder", () => {
  it("carries it for the person's own run only", async () => {
    const own = answers();
    const made = await runTurn(own, { text: "Build", options: agent({ origin: "ui" }) });
    expect(own.requests[0]?.project).toEqual({ folder: "stock", edit: true });
    expect(made.conversation.projectFolder).toBe("stock");
    for (const more of [{ origin: "worker" }, { dryRun: true }, { provider: "anthropic" }] as Partial<RunOptions>[]) {
      const p = answers();
      await runTurn(p, { text: "Build", options: agent(more) });
      expect(p.requests[0] && "project" in p.requests[0], JSON.stringify(more)).toBe(false);
    }
  });

  it("waits for an agent that is quiet in the middle of its work, and gives up on one elsewhere as before", async () => {
    const quiet = async (projectFolder: string | undefined) => {
      const p = answers();
      p.complete = async function* (): AsyncIterable<ModelChunk> {
        yield text("Building.");
        await new Promise((r) => setTimeout(r, 200));
        yield done();
      };
      return (await runTurn(p, { text: "Build", options: agent({ projectFolder, modelIdleMs: 20, modelFirstChunkMs: 5_000 }) })).run;
    };
    expect((await quiet("stock")).status).toBe("done");
    expect((await quiet(undefined)).status).toBe("error");
  });

  it("does not give up on an agent that waits for the person's answer, in any chat", async () => {
    const p = answers();
    p.complete = async function* (): AsyncIterable<ModelChunk> {
      yield text("I need to run the tests.");
      yield { type: "agent_asks" }; // the host put the agent's question on a card
      await new Promise((r) => setTimeout(r, 200)); // the person was away from the desk
      yield text(" They pass.");
      yield done();
    };
    const { run } = await runTurn(p, { text: "Build", options: agent({ projectFolder: undefined, modelIdleMs: 20, modelFirstChunkMs: 40 }) });
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("done");
  });
});
