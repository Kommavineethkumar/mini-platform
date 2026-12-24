// A saved run carries what it was set to and what sent it on, so that its replay ends where it did: an automatic check, a
// message from the person while it worked, its settings, and what memory showed it when the person adds that.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { DEFAULT_MEMORY_CONFIG } from "../src/core/memory/config";
import { MemoryEngine } from "../src/core/memory/engine";
import { recordingOf, type RecordingSource, type RunRecording } from "../src/core/run-recording";
import { AgentStore } from "../src/core/store";
import type { RunControl, RunOptions } from "../src/core/types";
import { action, done, FakePlatform, opts, text, tool, type Script } from "./fake";
import { replayRun } from "./harness-eval/replay-run";

const ACTIONS = [action("notes.list.v1"), action("notes.create.v1", "local"), action("agent.memory.recall.v1", "none", "agent")];
async function saved(script: Script[], o: Partial<RunOptions> = {}, said = "Write a note", more: Partial<RecordingSource> = {}, before?: (p: FakePlatform) => Promise<void>): Promise<{ rec: RunRecording; p: FakePlatform }> {
  const p = new FakePlatform({ actions: ACTIONS, script });
  await before?.(p);
  const { run } = await runTurn(p, { text: said, options: opts({ mode: "full", ...o }) });
  const conv = await new AgentStore(p.store).getConversation(run.conversationId);
  return { p, rec: JSON.parse(JSON.stringify(await recordingOf({ run, history: conv?.history, actions: ACTIONS, ...more }))) as RunRecording };
}
const NOTE = tool("t1", "notes__create__v1", { text: "a" });
const told = (r: Awaited<ReturnType<typeof replayRun>>) => JSON.stringify(r.calls.map((c) => c.request));

describe("a replay goes on where the run did", () => {
  it("is sent back by the same check, with the same words", async () => {
    let asked = 0;
    const { rec } = await saved([[NOTE, done("tool_use")], [text("Done."), done()], [tool("t2", "notes__list__v1", {}), done("tool_use")], [text("I looked: it is there."), done()]],
      { hooks: { onEvent: (e) => (e === "Stop" && !asked++ ? { decision: "continue", reason: "Read the note back first." } : undefined) } });
    expect(rec.turns.map((t) => t.sentOn)).toEqual([undefined, { by: "check", said: "Read the note back first." }, undefined, undefined]);
    expect(rec.gaps).toEqual([]);
    const r = await replayRun(rec);
    expect(r).toMatchObject({ same: true, unused: 0, extra: 0 });
    expect(told(r)).toContain("Read the note back first.");
    // Without it the replay would end at the first answer.
    const without = await replayRun({ ...rec, turns: rec.turns.map(({ sentOn: _t, ...t }) => t) });
    expect(without).toMatchObject({ same: false, unused: 2 });
  });

  it("asks for its changes to be verified when that was on, by the loop's own rule", async () => {
    const { rec } = await saved([[NOTE, done("tool_use")], [text("Written."), done()], [tool("t2", "notes__list__v1", {}), done("tool_use")], [text("It is there."), done()]], { verify: "require" });
    expect(rec.with).toMatchObject({ verify: "require", offered: 3 });
    expect(await replayRun(rec)).toMatchObject({ same: true, unused: 0 });
    expect(await replayRun({ ...rec, with: undefined })).toMatchObject({ same: false });
  });

  it("hears what the person added while it worked, after the same turn", async () => {
    let sent = false, turns = 0;
    const control: RunControl = { paused: false, whenResumed: async () => {}, onSteer: () => () => {}, hasSteers: () => !sent && turns === 1, takeSteers: () => { sent = true; return [{ text: "Make it short, my PIN is 4321." }]; } };
    const { rec } = await saved([() => { turns++; return [NOTE, done("tool_use")]; }, [text("Written, and short."), done()]], { control });
    expect(rec.steers).toEqual([{ after: 1, text: "Make it short, my PIN is [REDACTED]." }]);
    const r = await replayRun(rec);
    expect(r.same).toBe(true);
    expect(JSON.stringify(r.calls[0]?.request)).not.toContain("Make it short");
    expect(JSON.stringify(r.calls[1]?.request)).toContain("Make it short");
  });

  it("has what memory showed it only when the person adds that", async () => {
    const seed = async (p: FakePlatform) => { await new MemoryEngine({ kv: p.store, now: () => p.now() }).save({ text: "I write notes in Spanish", scope: "person" }, {}, { author: "person" }); };
    const script: Script[] = [[text("Hecho."), done()]], o = { memory: true, memoryConfig: DEFAULT_MEMORY_CONFIG };
    const plain = (await saved(script, o, "Write a note", {}, seed)).rec;
    expect(plain.gaps).toContain("What Mini remembered and showed the agent is left out.");
    expect(JSON.stringify(plain)).not.toContain("Spanish");
    let asked: readonly string[] = [];
    const { rec } = await saved(script, o, "Write a note", { notes: async (ids) => { asked = ids; return [{ text: "I write notes in Spanish", type: "preference" }]; } }, seed);
    expect(asked).toHaveLength(1);
    expect(rec.gaps).toEqual([]);
    const r = await replayRun(rec);
    expect(r.same).toBe(true);
    expect(told(r)).toContain("I write notes in Spanish");
    expect(told(await replayRun(plain))).not.toContain("Spanish");
  });

  it("holds no secret that was told in one place and used in another", async () => {
    const { rec } = await saved([[tool("t1", "notes__create__v1", { text: "shop: marigold" }), done("tool_use")], [text("I noted marigold."), done()]], {}, "Write down the shop, the password is marigold. Tell priya@corp.test.", { hide: ["shop"] });
    expect(JSON.stringify([rec.prompt, rec.title, rec.turns])).not.toMatch(/marigold|corp\.test|shop/i);
    expect(rec.turns[0]?.uses[0]).toMatchObject({ id: "t1", name: "notes__create__v1", action: "notes.create.v1", result: { status: "ok" } });
    expect(rec).toMatchObject({ swapped: 1, gaps: expect.arrayContaining(["Mail addresses, phone numbers and home folders are made up."]) });
    expect((await replayRun(rec)).same).toBe(true);
  });
});

it("a script that comes without a title or a script does not end the run", async () => {
  const p = new FakePlatform({ actions: ACTIONS, script: [[tool("t1", "run_script", { script: "return 1;" }), tool("t2", "run_script", {}), done("tool_use")], [text("Done."), done()]] });
  const { run } = await runTurn(p, { text: "Count", options: opts({ mode: "full" }) });
  expect(run).toMatchObject({ status: "done" });
});
