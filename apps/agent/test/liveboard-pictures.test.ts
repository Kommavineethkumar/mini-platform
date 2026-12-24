// Live board: a picture the person gives the run on its board, and what a helper asks the person.
import { describe, expect, it } from "vitest";
import { heldOn, nowOf, type RunNow } from "../src/core/liveboard/now";
import { dropPictures, leavePicture, MAX_PICTURE_B64, parsePicture, takePicture } from "../src/core/liveboard/pictures";
import { APPLY_ACTION, type ApplyInput } from "../src/core/liveboard/types";
import { HeadlessControl, type RemoteCommand } from "../src/core/control";
import { runTurn } from "../src/core/loop";
import { AgentStore, K } from "../src/core/store";
import type { CompleteRequest, ModelChunk, Run, RunOptions, Step } from "../src/core/types";
import worker from "../src/worker";
import { action, done, FakePlatform, opts, text, tool } from "./fake";
import { call, fakeCtx, ON, runIn, say } from "./liveboardHost";

const DATA = "aW1hZ2U=", PNG = { name: "orders table.png", type: "image/png", data: DATA };

describe("a picture as it is given", () => {
  it("is one of four kinds, whole, and small enough for one record", () => {
    expect(parsePicture(PNG)).toEqual(PNG);
    expect(parsePicture({ ...PNG, type: "image/jpg" })?.type).toBe("image/jpeg");
    for (const bad of [null, {}, { ...PNG, type: "image/svg+xml" }, { ...PNG, data: "" }, { ...PNG, data: "a b=" }, { ...PNG, data: `data:image/png;base64,${DATA}` }, { ...PNG, data: "A".repeat(MAX_PICTURE_B64 + 4) }, { ...PNG, name: " " }]) expect(parsePicture(bad), JSON.stringify(bad)?.slice(0, 60)).toBeNull();
  });
  it("waits in its own record, and the oldest give way as the messages do", async () => {
    const kv = new FakePlatform({ actions: [], script: [] }).store;
    for (let i = 0; i < 12; i++) await leavePicture(kv, "r1", `p${i}`, { ...PNG, name: `${i}` });
    expect(await takePicture(kv, "r1", "p1")).toBeUndefined();
    expect((await takePicture(kv, "r1", "p2"))?.name).toBe("2");
    await dropPictures(kv, "r1", ["p2"]);
    expect(await takePicture(kv, "r1", "p2")).toBeUndefined();
    expect(await kv.get(K.pictures("r1"))).toHaveLength(9);
    await dropPictures(kv, "r1");
    expect(await kv.get(K.pictures("r1"))).toBeUndefined();
    expect(await takePicture(kv, "r1", "p11")).toBeUndefined();
  });
  it("goes with its run when the chat is deleted", async () => {
    const kv = new FakePlatform({ actions: [], script: [] }).store, store = new AgentStore(kv);
    await store.saveConversation({ id: "c1", title: "Move", createdAt: 1, updatedAt: 1, history: [], items: [{ kind: "run", runId: "r1" }] } as never);
    await store.saveRun({ id: "r1", conversationId: "c1", title: "Move", prompt: "x", status: "done", steps: [], segments: [], startedAt: 1 } as never);
    await leavePicture(kv, "r1", "p1", PNG);
    await store.deleteConversation("c1");
    expect(await kv.get(K.picture("r1", "p1"))).toBeUndefined();
    expect(await kv.get(K.pictures("r1"))).toBeUndefined();
  });
});

const images = (messages: unknown): string[] => [...JSON.stringify(messages).matchAll(/"type":"image","mediaType":"([^"]+)","data":"([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`);

describe("agent.run.steer.v1 with a picture", () => {
  const steer = (kv: Map<string, unknown>, input: object) => worker["agent.run.steer.v1"](input as never, fakeCtx(() => [], ON, kv).ctx as never) as Promise<Record<string, unknown>>;
  it("reaches the model as a picture with its name, once, and leaves nothing in storage", async () => {
    const kv = new Map<string, unknown>();
    const { ctx, models } = fakeCtx(async (_, n) => {
      if (n === 0) {
        expect(await steer(kv, { task: runIn(kv), id: "p1", text: "To the board, about 'Orders' (orders): Use the picture given on the board.", picture: PNG })).toMatchObject({ steered: true });
        expect(JSON.stringify(kv.get(K.ctl(runIn(kv))))).not.toContain(DATA);
        return call("t0", "notes__list__v1", {});
      }
      return say("Done.");
    }, ON, kv);
    const out = await worker["agent.ask.v1"]({ prompt: "move the orders" } as never, ctx as never) as { status: string; runId: string };
    expect(out.status).toBe("done");
    expect(images(models()[0].messages)).toEqual([]);
    expect(images(models()[1].messages)).toEqual([`image/png ${DATA}`]);
    expect(JSON.stringify(models()[1].messages)).toMatch(/about 'Orders'[\s\S]*Use the picture/);
    expect(JSON.stringify(models()[1].messages)).toContain("orders table.png");
    expect([...kv.keys()].filter((k) => k.startsWith("picture"))).toEqual([]);
    expect(nowOf(kv.get(K.run(out.runId)) as Run).taken).toEqual(["p1"]);
  });
  it("refuses what is not a picture before anything is kept", async () => {
    const kv = new Map<string, unknown>([["run:r1", { id: "r1", conversationId: "c1", status: "running", steps: [], segments: [], startedAt: Date.now() }]]);
    await expect(steer(kv, { task: "r1", text: "x", picture: { ...PNG, type: "text/html" } })).rejects.toMatchObject({ code: "invalid_input" });
    expect([...kv.keys()]).toEqual(["run:r1"]);
  });
  it("says so when this agent takes words only", async () => {
    const kv = new Map<string, unknown>([["run:r1", { id: "r1", conversationId: "c1", status: "running", steps: [], segments: [], startedAt: Date.now(), tune: { heard: [], noPictures: true } }]]);
    expect(await steer(kv, { task: "r1", text: "x", picture: PNG })).toMatchObject({ steered: false, reason: "no_pictures" });
    expect([...kv.keys()]).toEqual(["run:r1"]);
  });
});

/** A run on its chat's board. `reply` answers each call to the model; `ask` tells a helper's calls apart by the system prompt it gets. */
class Host extends FakePlatform {
  mains = 0;
  seen: CompleteRequest[] = [];
  asyncChildren = true;
  constructor(private reply: (req: CompleteRequest, n: number, h: Host) => Promise<ModelChunk[] | Error> | ModelChunk[] | Error) {
    super({ actions: [action("notes.create.v1", "local"), action("notes.list.v1"), action("files.list.v1")], script: [] });
    this.invokeImpl = (a) => ({ status: "ok", output: a === APPLY_ACTION ? { applied: true, frame: "f" } : { notes: [] } });
  }
  override async *complete(req: CompleteRequest): AsyncIterable<ModelChunk> {
    this.seen.push(structuredClone(req));
    const out = await this.reply(req, this.seen.length - 1, this);
    if (out instanceof Error) throw out;
    yield* out;
  }
  nows = (): RunNow[] => this.invocations.filter((i) => i.action === APPLY_ACTION).flatMap((i) => { const n = (i.input as ApplyInput).doc.now as RunNow | undefined; return n ? [n] : []; });
  run = (): string => [...(this.store as unknown as { data: Map<string, unknown> }).data.keys()].find((k) => k.startsWith("run:"))?.slice(4) ?? "";
}
const live = (o: Partial<RunOptions> = {}) => opts({ liveBoard: { mode: "always" }, ...o });
const TODO = [tool("t0", "todo", { items: [{ text: "Read", status: "doing" }, { text: "Copy", status: "pending" }, { text: "Check", status: "pending" }] }), done("tool_use")];

describe("a model that cannot look", () => {
  const given = async (error: Error) => {
    let id = "";
    const h: Host = new Host(async (req, n) => {
      if (n === 0) {
        await leavePicture(h.store, id, "p1", PNG);
        await h.store.set(K.ctl(id), { steers: [{ id: "p1", text: "Use the picture given on the board.", at: 1, picture: PNG.name }] } satisfies RemoteCommand);
        return TODO;
      }
      return images(req.messages).length ? error : [text("Done."), done()];
    });
    const control = new HeadlessControl(async () => ({ ctl: await h.store.get<RemoteCommand>(K.ctl(id)) }), () => {});
    return { h, ...(await runTurn(h, { text: "Move the orders", options: live({ control }), onRun: (r) => { id = r.id; } })) };
  };
  it.each([
    ["in plain words", Object.assign(new Error("This model does not support image input"), { status: 400 })],
    ["as a request it does not know", Object.assign(new Error("Failed to deserialize the JSON body: unknown variant `image_url`, expected `text`"), { status: 400 })],
  ])("refuses it %s: the run goes on without it, tells the person, and says that no more can be given", async (_, error) => {
    const { h, run, conversation } = await given(error);
    expect(run.status).toBe("done");
    expect(h.seen).toHaveLength(3);
    expect(images(h.seen[2].messages)).toEqual([]);
    expect(JSON.stringify(h.seen[2].messages)).toContain("You cannot look at pictures");
    expect(JSON.stringify(conversation.history)).not.toContain(DATA);
    expect(run.segments.some((s) => s.type === "notice" && /couldn't look at the picture/.test(s.text))).toBe(true);
    expect(h.nows().at(-1)).toMatchObject({ noPictures: true, taken: ["p1"] });
  });
  it("another failure is not blamed on the picture", async () => {
    const { h, run } = await given(Object.assign(new Error("Invalid API key"), { status: 401 })).catch((e) => ({ h: undefined, run: { status: "error", error: String(e) } as Run }));
    expect(run.status).toBe("error");
    expect(h?.nows().at(-1)?.noPictures).toBeUndefined();
  });
});

const run = (patch: Partial<Run> = {}): Run => ({ id: "run_1", conversationId: "c1", title: "Move", prompt: "Move it", status: "running", steps: [], segments: [], startedAt: 1, ...patch }) as Run;
const step = (patch: Partial<Step>): Step => ({ id: "s1", kind: "tool", action: "agent.delegate.v1", virtual: "delegate", title: "Sub-agent", status: "running", startedAt: 1, ...patch }) as Step;
const Q = { request: "req_7", title: "Asked you", ask: { prompt: "Which shop first?", choices: [{ id: "a", label: "Pune" }], allowText: true } };

describe("what a helper asks", () => {
  const put = { heard: [], helpers: [{ id: "h1", card: "reader", title: "Reader" }] };
  it("is the run's question, with who asks, and the helper on its card shows it", () => {
    const now = nowOf(run({ tune: put, steps: [step({ toolUseId: "h1", held: Q })] } as never));
    expect(now).toMatchObject({ state: "asking", ask: { request: "req_7", prompt: "Which shop first?", words: true }, by: { id: "h1", title: "Reader", card: "reader" } });
    expect(now.helpers?.[0]).toMatchObject({ id: "h1", state: "asking" });
  });
  it("an approval it needs is only linked to", () => {
    expect(nowOf(run({ steps: [step({ input: { task: "Read the shops" }, held: { request: "req_8", title: "Open the shop's site" } })] }))).toMatchObject({ state: "approval", review: { request: "req_8", title: "Open the shop's site" }, by: { id: "s1", title: "Read the shops" } });
  });
  it("one of several at once, and a bot by its name", () => {
    const child = { id: "2", subRunId: "r3", task: "Count them", status: "running", startedAt: 1, held: Q };
    expect(nowOf(run({ steps: [step({ virtual: undefined, children: [child] } as never)] }))).toMatchObject({ by: { id: "s1:2", title: "Count them" }, helpers: [{ id: "s1:2", state: "asking" }] });
    expect(nowOf(run({ steps: [step({ virtual: "handoff", subBotTitle: "Shop bot", held: Q })] })).by).toEqual({ id: "s1", title: "Shop bot", bot: true });
  });
  it("the run's own question comes first, and nothing is left of it once the helper, or the run, has ended", () => {
    const own = step({ id: "s9", virtual: "ask", status: "waiting", request: "req_1", ask: { prompt: "Mine?" } });
    expect(nowOf(run({ status: "waiting", steps: [step({ held: Q }), own] }))).toMatchObject({ ask: { request: "req_1" } });
    expect(nowOf(run({ status: "waiting", steps: [step({ held: Q }), own] })).by).toBeUndefined();
    expect(nowOf(run({ steps: [step({ status: "ok", held: Q })] })).state).toBe("working");
    expect(nowOf(run({ steps: [step({ subRunId: "r2", held: Q })], childJobs: [{ runId: "r2", state: "done" }] } as never)).state).toBe("working");
    expect(nowOf(run({ status: "stopped", steps: [step({ held: Q })] })).state).toBe("stopped");
  });
  it("comes up through a helper's own helper", () => {
    expect(heldOn(run({ status: "running", steps: [step({ held: Q })] }))).toEqual(Q);
    expect(heldOn(run({ status: "waiting", steps: [step({ virtual: "ask", status: "waiting", request: "req_2", ask: { prompt: "Deep?" } })] }))).toMatchObject({ request: "req_2" });
    expect(heldOn(run({ status: "done", steps: [step({ held: Q })] }))).toBeUndefined();
  });

  const asks = (first: ModelChunk[]) => {
    let helper = 0;
    const h: Host = new Host((req) => {
      if (/sub-agent/i.test(JSON.stringify(req.messages[0]).slice(0, 4000)) || JSON.stringify(req.messages[0]).includes("LOOK AT SHOPS")) return helper++ === 0 ? [tool("q1", "ask_user", { question: "Which shop first?", choices: ["Pune", "Delhi"] }), done("tool_use")] : [text("Pune has 40."), done()];
      return h.mains++ === 0 ? first : [text("Done."), done()];
    });
    return h;
  };
  it.each([
    ["one", [tool("d1", "delegate", { task: "LOOK AT SHOPS" }), done("tool_use")]],
    ["several at once", [tool("d1", "delegate_parallel", { tasks: [{ id: "a", task: "LOOK AT SHOPS", mode: "read" }, { id: "b", task: "LOOK AT SHOPS again", mode: "read" }] }), done("tool_use")]],
  ])("reaches the board while it waits, and goes once it is answered (%s)", async (_, first) => {
    const h = asks(first), during: (RunNow | undefined)[] = [];
    h.answerWith(async () => { await new Promise((r) => setTimeout(r, 400)); during.push(h.nows().at(-1)); return { status: "answered", choiceId: "1" }; });
    const { run: r } = await runTurn(h, { text: "Move the orders", options: live() });
    expect(r.status).toBe("done");
    expect(during[0]).toMatchObject({ state: "asking", ask: { prompt: "Which shop first?" }, by: { title: expect.stringContaining("LOOK AT SHOPS") } });
    expect(h.nows().at(-1)).toMatchObject({ state: "done" });
    expect(h.nows().at(-1)!.by).toBeUndefined();
    expect(JSON.stringify(r.steps)).not.toContain('"held"');
  });
  it("is not written down for a run without a board", async () => {
    const h = asks([tool("d1", "delegate", { task: "LOOK AT SHOPS" }), done("tool_use")]);
    let during = "";
    h.answerWith(async () => { await new Promise((r) => setTimeout(r, 300)); during = JSON.stringify([...(h.store as unknown as { data: Map<string, unknown> }).data.values()]); return { status: "answered", choiceId: "1" }; });
    await runTurn(h, { text: "Move the orders", options: opts({}) });
    expect(during).toContain("Which shop first?");
    expect(during).not.toContain('"held"');
  });
});
