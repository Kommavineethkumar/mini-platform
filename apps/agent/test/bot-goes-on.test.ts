// Mini closed or crashed while a bot worked on the person's own message: the bot goes on from there, as a chat does, instead of
// standing "busy" until somebody ticks that it stopped. What it waited for is asked once, and a firing keeps its own recovery.
import { expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { findInterruptedRuns, resumeRun, settleSent } from "../src/core/resume";
import { AgentStore, K, MemoryKv, type BotClaim } from "../src/core/store";
import type { Conversation, RunOptions } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

const ACTIONS = [action("notes.create.v1", "local")];
const make: Script = [tool("n1", "notes__create__v1", { text: "From Scribe" }), done("tool_use")];
const never = () => new Promise<never>(() => {});
const bot: Conversation = { id: "bot", title: "Scribe", bot: true, createdAt: 1, updatedAt: 1, items: [], history: [] };

/** Mini goes down in the middle of `make`: while the person is asked, or while the call is on its way. */
async function cut(at: "asked" | "called", next: Script[], options: Partial<RunOptions> = {}, journal = false, lives = 600_000) {
  const p = new FakePlatform({ actions: ACTIONS, script: [make] });
  let runId = "", reached = () => {};
  const there = new Promise<void>((r) => { reached = r; });
  p.invokeImpl = async () => { if (at === "called") { reached(); return never(); } return { status: "pending", request: "req_1", expiresAt: Date.now() + lives, invocation: "inv_1" }; };
  p.waitRequest = async () => { reached(); return never(); };
  await new AgentStore(p.store).saveConversation(bot);
  if (journal) await p.store.set(K.outbox(bot.id), [{ id: "out_1", text: "Make a note" }, { id: "out_2", text: "Later" }]);
  void runTurn(p, { text: "Make a note", conversationId: bot.id, ...(journal ? { journalId: "out_1" } : {}), options: opts({ origin: "ui", provider: "anthropic", ...options }), onRun: (r) => { runId = r.id; } }).catch(() => undefined);
  await there;
  await new Promise((r) => setTimeout(r, 400));
  const disk = new MemoryKv();
  disk.data = structuredClone(p.store.data);
  const store = new AgentStore(disk);
  await findInterruptedRuns(store, (await store.getRun(runId))!.resume!.heartbeatAt + 30_001);
  const back = new FakePlatform({ actions: ACTIONS, script: next });
  back.store = disk;
  return { back, store, runId, disk, claim: () => disk.get<BotClaim>(K.lock(bot.id)) };
}

it("goes on after a crash while an approval waits: the open request is waited for again, answered once, and the bot is free", async () => {
  const { back, store, runId, claim } = await cut("asked", [[text("Made it."), done()]]);
  expect((await claim())?.unresolvedRequests).toEqual(["req_1"]);
  const waited: string[] = [], held: unknown[] = [];
  back.waitRequest = async (id) => { waited.push(id); held.push((await claim())?.unresolvedRequests); return { status: "allowed", result: { status: "ok", output: { id: "n1" } } } as never; };
  back.callOutcome = async () => ({ state: "not_started" });
  back.invokeImpl = () => { throw new Error("nothing is called a second time"); };
  const { run } = await resumeRun(back, runId);
  expect(run.status).toBe("done");
  expect(waited).toEqual(["req_1"]);
  // Still named while it waits, so a second crash there loses nothing.
  expect(held).toEqual([["req_1"]]);
  expect(await claim()).toBeUndefined();
  expect((await store.getConversation(bot.id))?.lastStatus).toBe("done");
});

it("asks again when the request ran out meanwhile, and a second crash then finds only the new one", async () => {
  const { back, runId, claim } = await cut("asked", [[text("Made it."), done()]], {}, false, 200);
  back.callOutcome = async () => ({ state: "not_started" });
  back.invokeImpl = async () => ({ status: "pending", request: "req_2", expiresAt: Date.now() + 600_000, invocation: "inv_2" });
  const held: unknown[] = [];
  back.waitRequest = async (id) => {
    expect(id).toBe("req_2");
    await new Promise((r) => setTimeout(r, 20));
    held.push((await claim())?.unresolvedRequests);
    return { status: "allowed", result: { status: "ok", output: { id: "n1" } } } as never;
  };
  expect((await resumeRun(back, runId)).run.status).toBe("done");
  expect(held).toEqual([["req_2"]]);
  expect(await claim()).toBeUndefined();
});

it("settles a call that was on its way from the host's receipt, and never makes it again", async () => {
  const { back, runId, claim } = await cut("called", [[text("Made it."), done()]]);
  expect((await claim())?.unresolvedRequests?.[0]).toMatch(/^unnamed:notes\.create\.v1:/);
  back.callOutcome = async () => ({ state: "done", outcome: "ok" });
  back.invokeImpl = () => { throw new Error("it was made already"); };
  expect((await resumeRun(back, runId)).run.status).toBe("done");
  expect(await claim()).toBeUndefined();
});

it("leaves a firing, a hold that is not its own, a sealed one and an unknown request to the explicit recovery", async () => {
  const refused = async (c: Awaited<ReturnType<typeof cut>>, change: (x: BotClaim) => BotClaim) => {
    const before = change((await c.claim()) as BotClaim);
    await c.disk.set(K.lock(bot.id), before);
    await expect(resumeRun(c.back, c.runId)).rejects.toThrow("Recover the bot's existing claim");
    expect(await c.claim()).toEqual(before);
    expect((await c.store.getRun(c.runId))?.status).toBe("interrupted");
  };
  const c = await cut("asked", []);
  await refused(c, (x) => ({ ...x, id: "run_other" }));
  await refused(c, (x) => ({ ...x, id: c.runId, sealed: { at: 1, reason: "turn_failed" } }));
  await refused(c, ({ sealed: _s, ...x }) => ({ ...x, unresolvedRequests: ["req_1", "req_2"] }));
  await refused(c, (x) => ({ ...x, unresolvedRequests: ["req_1"], trigger: { id: "t", fireId: "f", firedAt: 1 } }));
  await refused(await cut("asked", [], { origin: "worker" }), (x) => x);
});

it("lets go of the copy kept as perhaps not sent, and only of that one", async () => {
  const { store, runId, disk } = await cut("asked", [], {}, true);
  expect((await disk.get<{ admitted?: string }[]>(K.outbox(bot.id)))?.[0].admitted).toBe(runId);
  await settleSent(store, { id: "run_other", conversationId: bot.id });
  expect(await disk.get<unknown[]>(K.outbox(bot.id))).toHaveLength(2);
  await settleSent(store, { id: runId, conversationId: bot.id });
  expect(await disk.get(K.outbox(bot.id))).toEqual([{ id: "out_2", text: "Later" }]);
});

it("takes a request the person said no to off the hold at once, so a crash after it leaves nothing unknown", async () => {
  const p = new FakePlatform({ actions: ACTIONS, script: [make, [tool("n2", "notes__create__v1", { text: "Another" }), done("tool_use")]] });
  let n = 0, reached = () => {};
  const there = new Promise<void>((r) => { reached = r; });
  p.invokeImpl = async () => { n++; return { status: "pending", request: `req_${n}`, expiresAt: Date.now() + 600_000, invocation: `inv_${n}` }; };
  p.waitRequest = async (id) => { if (id === "req_1") throw Object.assign(new Error("No."), { code: "denied" }); reached(); return never(); };
  await new AgentStore(p.store).saveConversation(bot);
  void runTurn(p, { text: "Make two", conversationId: bot.id, options: opts({ origin: "ui", provider: "anthropic" }) }).catch(() => undefined);
  await there;
  await new Promise((r) => setTimeout(r, 100));
  expect((await p.store.get<BotClaim>(K.lock(bot.id)))?.unresolvedRequests).toEqual(["req_2"]);
});
