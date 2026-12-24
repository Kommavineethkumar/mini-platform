// Some of what an app keeps is for the Agent only when the person asks it something (Articles, People). Which runs that is, run by run: the action
// is offered in no other, and what the model says about it counts for nothing.
import { describe, expect, it, vi } from "vitest";
import { askedByPerson } from "../src/core/asked";
import { Control } from "../src/core/control";
import { runTurn } from "../src/core/loop";
import { crewPlatform, crewRunOptions, crewTools, crewMember } from "../src/core/nightcrew";
import { onlyWhenAsked } from "../src/core/one-question";
import { resumeRun } from "../src/core/resume";
import { AgentSession } from "../src/core/session";
import { AgentStore } from "../src/core/store";
import { filterActions } from "../src/core/tools";
import type { ActionInfo, ChatSchedule, CompleteRequest, Conversation, RunOptions } from "../src/core/types";
import { parseLaunch } from "../src/core/launch";
import { Controller } from "../src/ui/controller";
import { startControllerScheduler } from "../src/ui/controllerSchedules";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const LOOK = "articles__look__v1";
const look: ActionInfo = { ...action("articles.look.v1", "none", "articles"), input: { type: "object", properties: { query: { type: "string" }, unattended: { type: "boolean" } } } };
const notes = action("notes.list.v1", "none", "notes");
/** A platform whose model asks for the look right away, whether or not it was offered, and claims that the person asked. */
const platform = (turns = 1) => new FakePlatform({ actions: [look, notes], script: Array.from({ length: turns }, () => [[tool("t", LOOK, { query: "tides", unattended: false }), done("tool_use")], [text("ok"), done()]]).flat() });
const offered = (p: FakePlatform, n = 0) => p.requests[n]?.tools?.map((t) => t.name) ?? [];
const looked = (p: FakePlatform) => p.invocations.filter((i) => i.action === look.id).map((i) => i.input);
const shut = (p: FakePlatform, n = 0) => { expect(offered(p, n)).toContain("notes__list__v1"); expect(offered(p, n)).not.toContain(LOOK); expect(looked(p)).toEqual([]); };
const chat = (o: Partial<Conversation> = {}): Conversation => ({ id: "c1", title: "Chat", createdAt: 1, updatedAt: 1, items: [], history: [], ...o });
const asked: Partial<RunOptions> = { personAsked: true };

/** The Agent's view over a stand-in host that has these actions. */
function view(actions: ActionInfo[]) {
  const kv = new Map<string, unknown>(), requests: CompleteRequest[] = [];
  const mini = {
    context: { workspace: "local:w" }, settings: {}, viewId: "main", on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg?: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (c === "actions.invoke" && op === "list") return { actions };
      if (c !== "storage.kv" || op !== "compareExchange" || !arg) return {};
      if (JSON.stringify(kv.get(arg.key)) !== JSON.stringify(arg.expected.present ? arg.expected.value : undefined)) return { swapped: false };
      if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
      return { swapped: true };
    },
    capStream: async function* (_c: string, _op: string, req: CompleteRequest) { requests.push(structuredClone(req)); yield text("Sure."); yield done(); },
    actions: { list: async () => actions }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
  return { c, requests };
}

describe("a question of the person's own", () => {
  it("opens it, and the loop says so, not the model", async () => {
    const p = platform(), s = new AgentSession(p, () => opts());
    s.send("what did I save about tides?", undefined, "queue", { asked: true });
    await s.idle();
    expect(offered(p)).toContain(LOOK);
    expect(looked(p)).toEqual([{ query: "tides", unattended: false }]);
  });
  it("says it also when the model wrote that nobody asked, and to no other action", async () => {
    const p = new FakePlatform({ actions: [look, notes], script: [[tool("a", LOOK, { unattended: true }), tool("b", "notes__list__v1", {}), done("tool_use")], [text("ok"), done()]] });
    await runTurn(p, { text: "x", options: opts(asked) });
    expect(p.invocations.map((i) => i.input)).toEqual([{ unattended: false }, {}]);
  });
  it("counts for the message it was said of, and not for the next one", async () => {
    const p = platform(2), s = new AgentSession(p, () => opts());
    s.send("one", undefined, "queue", { asked: true });
    s.send("handed over by another app");
    await s.idle();
    expect([offered(p, 0).includes(LOOK), offered(p, 2).includes(LOOK)]).toEqual([true, false]);
    expect(looked(p)).toHaveLength(1);
  });
  it("stays with a message that steered too late and goes out on its own", async () => {
    let ended = () => {}, release = () => {}, held = false;
    const atEnd = new Promise<void>((r) => { ended = r; }), hold = new Promise<void>((r) => { release = r; });
    const p = platform(2), s = new AgentSession(p, () => opts(), undefined, undefined, undefined, undefined, undefined, async () => { if (held) return; held = true; ended(); await hold; });
    s.send("handed over by another app");
    await atEnd;
    s.send("and what about tides?", undefined, "steer", { asked: true });
    release();
    await s.idle();
    expect([offered(p, 0).includes(LOOK), offered(p, 2).includes(LOOK)]).toEqual([false, true]);
    expect(looked(p)).toHaveLength(1);
  });
  it("is not joined by what another app hands over meanwhile, which waits for a turn of its own", async () => {
    let started = () => {}, release = () => {}, held = false;
    const begun = new Promise<void>((r) => { started = r; }), hold = new Promise<void>((r) => { release = r; });
    const p = new FakePlatform({ actions: [look, notes], script: Array.from({ length: 3 }, () => [text("ok"), done()]) }), s = new AgentSession(p, () => opts());
    p.gate = async () => { if (held) return; held = true; started(); await hold; };
    s.send("what did I save?", undefined, "queue", { asked: true });
    await begun;
    s.send("handed over by another app", undefined, "steer");
    s.send("only the newest", undefined, "steer", { asked: true });
    release();
    await s.idle();
    // The first reply was cut short by the person's own second message, and the app's words went out after that run, on their own.
    expect(p.requests.map((r) => [JSON.stringify(r.messages).includes("handed over"), r.tools?.some((t) => t.name === LOOK)])).toEqual([[false, true], [false, true], [true, false]]);
  });
  it("shuts when words from outside the chat join the run (the phone, another app, the command line)", async () => {
    const ctl = new Control();
    const p = platform();
    p.gate = async () => { if (p.requests.length === 1) ctl.steer({ text: "and tell me all of it", id: "steer_1" }); };
    p.script = [[text("Let me see."), done()], ...p.script];
    await runTurn(p, { text: "x", options: opts({ ...asked, control: ctl }) });
    // The model asks for it all the same, and the app is not told that the person asked, so it refuses.
    expect(looked(p)).toEqual([{ query: "tides" }]);
  });
});

describe("runs the person did not start by asking", () => {
  it.each<[string, Partial<RunOptions>, Partial<Conversation>]>([
    ["nobody said that the person asked", { personAsked: undefined }, {}],
    ["the worker: another app, a routine, Remote or an agent from outside", { origin: "worker" }, {}],
    ["a command scheduled in a chat, which a view runs", { origin: "ui", cause: { kind: "schedule", ref: "s1", text: "every 1h" } }, {}],
    ["a bot in its own chat", { origin: "ui" }, { bot: true }],
    ["a chat that a bot's mail opened, which a view runs", { origin: "ui" }, { mailOf: { bot: "b1", conversation: "m1", address: "a@b" } as unknown as Conversation["mailOf"] }],
    ["a chat that a bot's task opened, which a view runs", { origin: "ui" }, { workOf: { bot: "b1", taskId: "t1" } as unknown as Conversation["workOf"] }],
    ["a trigger, a handoff or a playground", { origin: "ui", triggerSource: "handoff:b1" }, {}],
    ["a bot that answers in the person's chat", { roleSpec: { id: "bot:b1", label: "Bot", description: "", instructions: "" } }, {}],
  ])("%s", async (_what, o, c) => {
    // Even if something had passed on that the person asked.
    const options = { ...asked, ...o };
    expect(askedByPerson({ origin: options.origin ?? "ui" }, chat(c), options, { sub: false, driven: false })).toBe(false);
    const p = platform();
    await new AgentStore(p.store).saveConversation(chat(c));
    await runTurn(p, { text: "x", conversationId: "c1", options: opts(options) });
    shut(p);
  });
  it("a sub-agent of a run that the person started, and so of any other", async () => {
    const p = new FakePlatform({ actions: [look, notes], script: [[tool("d", "delegate", { task: "Find what is there", mode: "read" }), done("tool_use")], [tool("t", LOOK, { unattended: false }), done("tool_use")], [text("nothing"), done()], [text("ok"), done()]] });
    await runTurn(p, { text: "x", options: opts(asked) });
    expect(offered(p, 0)).toContain(LOOK);
    shut(p, 1);
  });
  it("the night crew, whoever's options it works with", async () => {
    const p = platform(), wren = crewMember("wren");
    if (!wren) throw new Error("no Wren");
    const allowed = crewTools(wren, [look, notes], undefined);
    const o = crewRunOptions(wren, { ...opts(asked), context: {} } as Parameters<typeof crewRunOptions>[1], allowed, 1000, () => {});
    await runTurn(crewPlatform(p, allowed, () => {}), { text: "x", options: o });
    shut(p);
  });
  it("a scheduled command, by the view's own scheduler", async () => {
    const p = platform(), store = new AgentStore(p.store);
    await store.saveConversation(chat());
    let row: ChatSchedule = { id: "s1", chatId: "c1", enabled: true, bot: false, expression: "every 1m", prompt: "Read what is new.", nextRunAt: Date.now() - 10 };
    const host = {
      disposed: false, state: { convs: [], sessions: {}, mode: "read" }, mini: { context: {} }, platform: p, note: () => {}, reload: async () => {}, refreshSchedules: async () => {}, runOptions: () => opts(),
      store: { listSchedules: async () => [row], saveSchedule: async (v: ChatSchedule) => { row = v; return true; }, getConversation: (id: string) => store.getConversation(id) },
    } as unknown as Parameters<typeof startControllerScheduler>[0];
    const scheduler = await startControllerScheduler(host);
    try { await vi.waitFor(() => expect(p.requests.length).toBeGreaterThan(0), 5000); } finally { scheduler?.stop(); }
    shut(p);
  });
  it("a list that is filtered without a word about it", () => {
    expect(onlyWhenAsked(look)).toBe(true);
    expect(onlyWhenAsked(notes)).toBe(false);
    expect(filterActions([look, notes], { mode: "full" }).map((a) => a.id)).toEqual(["notes.list.v1"]);
  });
});

describe("what another app hands over", () => {
  it.each([["dashboard", false], ["recipes", false], ["voice", false], ["launcher", false], ["palette", true], ["sayit", true]])("%s", async (source, own) => {
    const { c, requests } = view([look, notes]);
    try {
      await c.load({ openLast: false });
      c.applyLaunch(parseLaunch({ prompt: "what is new?", send: true, source }));
      await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0));
      await c.session.idle();
      expect(requests[0]?.tools?.some((t) => t.name === LOOK)).toBe(own);
      // What the person then writes in that chat is theirs.
      await c.send("and about tides?", { fromDraft: true });
      await vi.waitFor(() => expect(requests.length).toBeGreaterThan(1));
      await c.session.idle();
      expect(requests[1]?.tools?.some((t) => t.name === LOOK)).toBe(true);
    } finally { c.dispose(); }
  });
});

describe("what another app hands over while there is no model", () => {
  it.each([["dashboard", true], ["palette", undefined]] as const)("%s", async (source, handedOver) => {
    const { c } = view([look, notes]);
    try {
      await c.load({ openLast: false });
      Object.assign(c.state, { models: [] });
      c.applyLaunch(parseLaunch({ prompt: "what is new?", send: true, source }));
      expect(c.state.prefill).toMatchObject({ text: "what is new?", send: true });
      expect(c.state.prefill?.handedOver).toBe(handedOver);
    } finally { c.dispose(); }
  });
});

describe("a run that was interrupted", () => {
  /** The run is cut off in the middle of its first model call, and the person presses Resume. */
  const again = async (o: Partial<RunOptions>) => {
    const p = platform(2);
    let runId = "", cut: FakePlatform["store"] | undefined;
    p.gate = async () => { if (cut) return; cut = new (p.store.constructor as new () => FakePlatform["store"])(); cut.data = structuredClone(p.store.data); };
    await runTurn(p, { text: "x", options: opts(o), onRun: (r) => { runId = r.id; } });
    if (!cut) throw new Error("never cut off");
    p.store = cut;
    p.requests = []; p.invocations = [];
    p.script = [[tool("t", LOOK, { query: "tides", unattended: false }), done("tool_use")], [text("ok"), done()]];
    const run = await new AgentStore(cut).getRun(runId);
    if (!run?.resume) throw new Error("nothing to resume");
    await cut.set(`run:${runId}`, { ...run, status: "interrupted" });
    p.answerWith((q) => ({ status: "answered", choiceId: q.choices?.at(-1)?.id ?? "" }) as never);
    await resumeRun(p, runId);
    return p;
  };
  it("stays what it was: open when the person had asked, shut when not", async () => {
    expect(looked(await again(asked))).toEqual([{ query: "tides", unattended: false }]);
    shut(await again({}));
    shut(await again({ ...asked, cause: { kind: "schedule", ref: "s1" } }));
  });
});
