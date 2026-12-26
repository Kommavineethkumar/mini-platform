// Live board: a picture the person gives the run on its board, and what a helper asks the person.
import { describe, expect, it } from "vitest";
import { heldOn, nowOf, type RunNow } from "../src/core/liveboard/now";
import { dropPictures, leavePicture, MAX_PICTURE_B64, parsePicture, takePicture } from "../src/core/liveboard/pictures";
import { APPLY_ACTION, type ApplyInput } from "../src/core/liveboard/types";
import { HeadlessControl, type RemoteCommand } from "../src/core/control";
import { runTurn } from "../src/core/loop";
import { discardInterruptedRun } from "../src/core/resume";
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
    const kv = new Map<string, unknown>([["run:r1", { id: "r1", conversationId: "c1", status: "running", steps: [], segments: [], startedAt: Date.now(), liveBoard: { on: true }, tune: { heard: [], noPictures: true } }]]);
    expect(await steer(kv, { task: "r1", text: "x", picture: PNG })).toMatchObject({ steered: false, reason: "no_pictures" });
    expect([...kv.keys()]).toEqual(["run:r1"]);
  });
});

describe("a picture that comes at a bad moment", () => {
  const steer = (kv: Map<string, unknown>, settings: typeof ON) => worker["agent.run.steer.v1"]({ task: "r1", id: "p1", text: "x", picture: PNG } as never, fakeCtx(() => [], settings, kv).ctx as never) as Promise<Record<string, unknown>>;
  const kept = (more = {}) => new Map<string, unknown>([["run:r1", { id: "r1", conversationId: "c1", status: "running", steps: [], segments: [], startedAt: Date.now(), ...more }]]);
  it("is taken only for a run with a board, and only with the lab on", async () => {
    for (const [kv, settings] of [[kept(), ON], [kept({ liveBoard: { on: true } }), { ...ON, labsLiveBoard: false }]] as const) {
      expect(await steer(kv, settings as typeof ON)).toMatchObject({ steered: false, reason: "off" });
      expect([...kv.keys()]).toEqual(["run:r1"]);
    }
  });
  it("leaves nothing behind when the run ends while it is being kept", async () => {
    const kv = new FakePlatform({ actions: [], script: [] }).store, set = kv.set.bind(kv);
    let once = false;
    kv.set = (async (k: string, v: unknown) => { if (k.startsWith("picture:") && !once) { once = true; await dropPictures(kv, "r1"); } return set(k, v); }) as typeof kv.set;
    await leavePicture(kv, "r1", "p1", PNG);
    expect(once).toBe(true);
    expect(await kv.get(K.picture("r1", "p1"))).toBeUndefined();
  });
  it("goes when an interrupted run is given up", async () => {
    const kv = new FakePlatform({ actions: [], script: [] }).store, store = new AgentStore(kv);
    await store.saveConversation({ id: "c1", title: "Move", createdAt: 1, updatedAt: 1, history: [], items: [{ kind: "run", runId: "r1" }] } as never);
    await store.saveRun({ id: "r1", conversationId: "c1", title: "Move", prompt: "x", status: "interrupted", steps: [], segments: [], startedAt: 1, resume: { generation: 1, heartbeatAt: 1 } } as never);
    await leavePicture(kv, "r1", "p1", PNG);
    await discardInterruptedRun(store, "r1");
    expect(await kv.get(K.picture("r1", "p1"))).toBeUndefined();
  });
  it("is what its bytes say, whatever it is called", () => {
    expect(parsePicture({ ...PNG, data: "/9j/4AAQ" })?.type).toBe("image/jpeg");
    expect(parsePicture({ ...PNG, type: "image/jpeg", data: "iVBORw0KGgoA" })?.type).toBe("image/png");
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

describe("a call that is refused with a picture in it", () => {
  const OTHER = { name: "b.png", type: "image/png", data: "aW1hZ2Uy" };
  type Reply = (at: { n: number; pictures: number; req: CompleteRequest; give(id: string, p: typeof PNG): Promise<void>; control: HeadlessControl }) => Promise<ModelChunk[] | Error>;
  const go = async (reply: Reply, more: Partial<RunOptions> = {}) => {
    let id = "", control!: HeadlessControl;
    const h: Host = new Host(async (req, n) => await reply({ n, req, control, pictures: images(req.messages).length, give: async (pid, p) => {
      await leavePicture(h.store, id, pid, p);
      const was = await h.store.get<RemoteCommand>(K.ctl(id));
      await h.store.set(K.ctl(id), { ...was, steers: [...(was?.steers ?? []), { id: pid, text: "Look at the picture given on the board.", at: 1, picture: p.name }] } satisfies RemoteCommand);
    } }));
    control = new HeadlessControl(async () => ({ ctl: await h.store.get<RemoteCommand>(K.ctl(id)) }), () => {});
    return { h, ...(await runTurn(h, { text: "Move the orders", options: live({ control, ...more }), onRun: (r) => { id = r.id; } })) };
  };
  /** As the SDK gives a provider's refusal in a view: a 502, with the provider's own status inside. */
  const refused = (status: number, message: string): Error => Object.assign(new Error(message), { status: 502, code: "upstream_error", detail: { status } });
  const once = (error: Error): Reply => async ({ n, pictures, give }) => { if (n === 0) { await give("p1", PNG); return TODO; } return pictures ? error : [text("Done."), done()]; };
  const said = (r: Run): string[] => r.segments.flatMap((s) => (s.type === "notice" ? [s.text] : []));

  it.each([
    ["in plain words", Object.assign(new Error("This model does not support image input"), { status: 400 })],
    ["in a view", refused(400, "messages.0.content: image input is not supported")],
    ["as a request it does not know", refused(400, "Failed to deserialize the JSON body: unknown variant `image_url`, expected `text`")],
    ["as a model nobody offers", refused(404, "No endpoints found that support image input")],
  ])("a model that cannot look (%s): the run goes on without it, tells the person, and says that no more can be given", async (_, error) => {
    const { h, run, conversation } = await go(once(error));
    expect(run.status).toBe("done");
    expect(h.seen).toHaveLength(3);
    expect(JSON.stringify(h.seen[2].messages)).toContain("You cannot look at pictures");
    expect(JSON.stringify(conversation.history)).not.toContain(DATA);
    expect(said(run)).toEqual(["This model couldn't look at the picture from the board, so the agent went on without it."]);
    expect(h.nows().at(-1)).toMatchObject({ noPictures: true, unseen: ["p1"], taken: ["p1"] });
  });
  it("a picture it could not open is left out, and the next one is looked at", async () => {
    const { h, run } = await go(async ({ n, req, give }) => {
      if (n === 0) { await give("p1", PNG); return TODO; }
      if (JSON.stringify(req.messages).includes(DATA)) return refused(400, "messages.2.content.1.image.source.base64.data: Could not process image");
      if (n === 2) { await give("p2", OTHER); return [tool("t2", "notes__list__v1", {}), done("tool_use")]; }
      return [text("Done."), done()];
    });
    expect(run.status).toBe("done");
    expect(images(h.seen.at(-1)!.messages)).toEqual(["image/png aW1hZ2Uy"]);
    expect(said(run)).toEqual(["The picture from the board couldn't be opened, so the agent went on without it."]);
    expect(h.nows().at(-1)).toMatchObject({ unseen: ["p1"] });
    expect(h.nows().at(-1)!.noPictures).toBeUndefined();
  });
  it("a refusal that has another cause is not blamed on the picture", async () => {
    // With the provider's own status: a 502 is waited out for minutes, picture or not (patientDelayMs).
    for (const [status, message] of [[400, "Your credit balance is too low to access the API."], [401, "Invalid key"]] as const) {
      const { h, run, conversation } = await go(async ({ n, give }) => { if (n === 0) { await give("p1", PNG); return TODO; } return Object.assign(new Error(message), { status }); });
      expect(run.status).toBe("error");
      expect(run.error).toContain(message);
      expect(said(run).filter((t) => t.includes("picture"))).toEqual([]);
      expect(JSON.stringify(conversation.history)).toContain(DATA);
      expect(h.nows().at(-1)!.unseen).toBeUndefined();
    }
  });
  it("two pictures, the second while the first is on its way: neither ends the run", async () => {
    const { h, run } = await go(async ({ n, pictures, give, control }) => {
      if (n === 0) { await give("p1", PNG); return TODO; }
      if (n === 1) { await give("p2", OTHER); await control.poll(); await new Promise((r) => setTimeout(r, 20)); }
      return pictures ? refused(400, "This model does not support image input") : [text("Done."), done()];
    });
    expect(run.status).toBe("done");
    expect(h.nows().at(-1)).toMatchObject({ noPictures: true, unseen: ["p1", "p2"] });
  });
  it("another model takes over that cannot look at what the first one saw", async () => {
    const { run } = await go(async ({ n, req, pictures, give }) => {
      if (n === 0) { await give("p1", PNG); return TODO; }
      if (n === 1) return [tool("t9", "notes__list__v1", {}), done("tool_use")];
      if (!String(req.model).includes("blind")) return Object.assign(new Error("overloaded"), { status: 529 });
      return pictures ? refused(400, "This model does not support image input") : [text("Done."), done()];
    }, { fallbackModel: "x/blind" });
    expect(run.status).toBe("done");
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
  it("several at once are all there, each with who asks, and a bot that was sent work is called by its name", () => {
    const kid = (id: string, request: string) => ({ id, subRunId: `r${id}`, task: `Count ${id}`, status: "running", startedAt: 1, held: { ...Q, request } });
    const now = nowOf(run({ status: "waiting", steps: [step({ virtual: undefined, children: [kid("a", "q1"), kid("b", "q2")] } as never), step({ id: "s2", subBotTitle: "Shop bot", input: { task: "Look" }, held: { request: "q3", title: "Send it" } }), step({ id: "s9", virtual: "ask", status: "waiting", request: "q0", ask: { prompt: "Mine?" } })] }));
    expect(now).toMatchObject({ state: "asking", ask: { request: "q0" }, also: [{ ask: { request: "q1" }, by: { id: "s1:a" } }, { ask: { request: "q2" }, by: { id: "s1:b" } }, { review: { request: "q3", title: "Send it" }, by: { id: "s2", title: "Shop bot", bot: true } }] });
    expect(now.by).toBeUndefined();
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
