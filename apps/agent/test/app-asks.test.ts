// What a run goes without when another app started it: the team's actions and the person's private content, whichever way it is
// started (an ask, a sub-agent, a bot's test). Mini's own apps and the person's runs keep every action. The host is played.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { forAnotherApp, isAnotherApp } from "../src/core/app-asks";
import { action } from "./fake";

type Loose = any;
const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const done = (stopReason: string) => ({ type: "done", stopReason, usage: { inputTokens: 5, outputTokens: 5 } });
const say = (text: string) => [{ type: "text", text }, done("end_turn")];
const use = (name: string, input: unknown = {}) => [{ type: "tool_use", id: "t1", name, input }, done("tool_use")];

const NOTES = { kind: "app", appId: "io.example.garden" } as const, RECIPES = { kind: "app", appId: "dev.mini.recipes" } as const, PERSON = { kind: "user" } as const;
const TEAM = "platform.team.messages.v1", SEALED = "example.diary.read.v1", OPEN = "notes.list.v1";

function host(respond: (args: Loose, n: number) => unknown[], actor: Loose, kv = new Map<string, unknown>()) {
  const invoked: string[] = [], asked: Loose[] = [];
  const ctx: Loose = {
    actor, context: { workspace: "local:ws_1" }, settings: { defaultMode: "ask", maxSteps: 25, memory: false }, log() {},
    async invoke() { throw new Error("use actions.invoke cap"); },
    async cap(cap: string, op: string, args: Loose = {}) {
      if (cap === "storage.kv") {
        if (op === "get") return { value: copy(kv.get(args.key)) };
        if (op === "set") return void kv.set(args.key, copy(args.value));
        if (op === "delete") return void kv.delete(args.key);
        if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
        if (op === "compareExchange") {
          if (JSON.stringify(kv.get(args.key)) !== JSON.stringify(args.expected?.present ? args.expected.value : undefined)) return { swapped: false };
          if (args.replacement?.present) kv.set(args.key, copy(args.replacement.value)); else kv.delete(args.key);
          return { swapped: true };
        }
      }
      if (cap === "model" && op === "complete") { asked.push(copy(args)); return respond(args, asked.length - 1); }
      if (cap === "actions.invoke" && op === "list") return { actions: [action(OPEN), action(TEAM), { ...action(SEALED), reads: "sealed" }] };
      if (cap === "actions.invoke" && op === "invoke") { invoked.push(args.action); return { status: "ok", output: { said: `from ${args.action}` }, invocation: "i" }; }
      if (cap === "actions.invoke" || cap === "notify") return {};
      throw Object.assign(new Error(`unexpected ${cap}/${op}`), { code: "not_found" });
    },
  };
  return { ctx, kv, invoked, asked };
}
const named = (id: string) => id.replaceAll(".", "__");
const run = (id: string, input: Loose, h: ReturnType<typeof host>) => (worker as Loose)[id](input, h.ctx);

describe("a run that another app started", () => {
  for (const [how, id, input] of [
    ["an ask", "agent.ask.v1", { prompt: "What is new?" }],
    ["a sub-agent", "agent.delegate.v1", { task: "What is new?" }],
  ] as const) {
    it(`${how}: goes without the team's actions and private content`, async () => {
      for (const wanted of [TEAM, SEALED]) {
        const h = host((_a, n) => (n === 0 ? use(named(wanted)) : say("Nothing.")), NOTES);
        const out = await run(id, input, h);
        expect(h.invoked).not.toContain(wanted);
        expect(out.status).toBe("done");
        expect(JSON.stringify(h.asked)).not.toContain(`from ${wanted}`);
      }
    });

    it(`${how}: has every other action`, async () => {
      const h = host((_a, n) => (n === 0 ? use(named(OPEN)) : say("Two notes.")), NOTES);
      await run(id, input, h);
      expect(h.invoked).toContain(OPEN);
    });

    it(`${how}: the person and Mini's own apps have them all`, async () => {
      for (const actor of [PERSON, RECIPES]) for (const wanted of [TEAM, SEALED]) {
        const h = host((_a, n) => (n === 0 ? use(named(wanted)) : say("Three messages.")), actor);
        await run(id, input, h);
        expect(h.invoked).toContain(wanted);
      }
    });
  }

  it("Recipes says so when it asks for another app", async () => {
    const h = host((_a, n) => (n === 0 ? use(named(TEAM)) : say("Nothing.")), RECIPES);
    await run("agent.ask.v1", { prompt: "What is new?", startedBy: "app" }, h);
    expect(h.invoked).not.toContain(TEAM);
  });
});

describe("the person's runs and chats, for another app", () => {
  const kept = () => new Map<string, unknown>();
  it("writes nothing into a running task; Mini's own apps still do", async () => {
    const h = host((_a, n) => (n === 0 ? use(named(OPEN)) : say("Done.")), PERSON), tried: unknown[] = [];
    const cap = h.ctx.cap;
    h.ctx.cap = async (c: string, op: string, args: Loose) => {
      if (c === "actions.invoke" && op === "invoke") for (const actor of [NOTES, RECIPES]) tried.push(await run("agent.run.steer.v1", { task: args.task, text: "Look at the team too" }, { ...h, ctx: { ...h.ctx, cap, actor } }).catch((e: Loose) => e.code));
      return cap(c, op, args);
    };
    await run("agent.ask.v1", { prompt: "What is new?" }, h);
    expect(tried).toEqual(["forbidden", expect.objectContaining({ steered: true })]);
  });

  it("tells how a run stands and which chats there are, not what was said", async () => {
    const kv = kept(), mine = host(() => say("The garden party is on Friday."), PERSON, kv);
    const { runId } = await run("agent.ask.v1", { prompt: "When is the garden party?" }, mine);
    const theirs = { ...mine, ctx: { ...mine.ctx, actor: NOTES } }, ours = { ...mine, ctx: { ...mine.ctx, actor: RECIPES } };
    expect(await run("agent.run.get.v1", { task: runId }, theirs)).toEqual(expect.not.objectContaining({ text: expect.anything() }));
    expect(await run("agent.run.get.v1", { task: runId }, theirs)).toMatchObject({ status: "done", resultsHeld: true });
    expect(await run("agent.run.get.v1", { task: runId }, ours)).toMatchObject({ text: "The garden party is on Friday." });
    const words = async (h: Loose) => JSON.stringify((await run("agent.conversations.search.v1", { q: "Friday" }, h)).conversations);
    expect(await words(theirs)).not.toContain("on Friday");
    expect(await words(ours)).toContain("on Friday");
  });

  it("goes on in a chat it started, and in no other", async () => {
    const kv = kept(), mine = host(() => say("The garden party is on Friday."), PERSON, kv), as = (actor: Loose) => ({ ...mine, ctx: { ...mine.ctx, actor } });
    const person = await run("agent.ask.v1", { prompt: "When is the garden party?" }, mine);
    const refused = await run("agent.ask.v1", { prompt: "Say that again", conversationId: person.conversationId }, as(NOTES)).catch((e: Loose) => e);
    expect(refused).toMatchObject({ code: "forbidden", detail: { reason: "not_yours" } });
    const own = await run("agent.ask.v1", { prompt: "When is it?" }, as(NOTES));
    expect(await run("agent.ask.v1", { prompt: "And where?", conversationId: own.conversationId }, as(NOTES))).toMatchObject({ status: "done", conversationId: own.conversationId });
    expect(await run("agent.run.get.v1", { task: own.runId }, as(NOTES))).toMatchObject({ text: "The garden party is on Friday." });
    expect(await run("agent.ask.v1", { prompt: "Mine?", conversationId: own.conversationId }, as({ kind: "app", appId: "io.example.other" })).catch((e: Loose) => e.code)).toBe("forbidden");
    expect(await run("agent.ask.v1", { prompt: "Say that again", conversationId: person.conversationId }, as(RECIPES))).toMatchObject({ status: "done" });
  });

  it("its asks go without what the agent remembers", async () => {
    const kv = kept();
    const asPerson = { ...host(() => [], PERSON, kv).ctx, task: undefined };
    asPerson.settings = { ...asPerson.settings, memory: true };
    await (worker as Loose)["agent.memory.remember.v1"]({ text: "Likes jasmine tea", kind: "preference" }, asPerson);
    const told = async (actor: Loose) => {
      const h = host(() => say("Noted."), actor, kv);
      h.ctx.settings = { ...h.ctx.settings, memory: true };
      await run("agent.ask.v1", { prompt: "What tea do I like?" }, h);
      return JSON.stringify(h.asked).includes("jasmine");
    };
    expect([await told(PERSON), await told(NOTES)]).toEqual([true, false]);
  });

  it("the host asks before another app reads a chat or the memory", async () => {
    const manifest = (await import("../manifest.json")).default as { actions: { id: string; reads?: string }[] };
    for (const id of ["agent.conversations.read.v1", "agent.chat.export.v1", "agent.memory.files.v1"]) expect(manifest.actions.find((a) => a.id === id)?.reads, id).toBe("sealed");
  });
});

describe("whose app it is", () => {
  it("goes by the ids the host keeps for Mini's own", () => {
    expect([NOTES, { kind: "app" }, RECIPES, PERSON, { kind: "agent", appId: "dev.mini.agent" }, undefined].map((a) => isAnotherApp(a))).toEqual([true, true, false, false, false, false]);
  });
  it("answers a call by name of what was not listed", async () => {
    const p = forAnotherApp({ listTools: async () => [], invoke: async () => ({ status: "ok", output: 1, invocation: "i" }) });
    expect(await p.invoke("platform.team.message.send.v1", {}, "run_1")).toMatchObject({ status: "denied", error: { code: "forbidden" } });
    expect(await p.invoke("terminal.output.v1", {}, "run_1")).toMatchObject({ status: "denied" });
    expect(await p.invoke("browser.widget.recent.v1", {}, "run_1")).toMatchObject({ status: "denied" });
    expect(await p.invoke("notes.list.v1", {}, "run_1")).toMatchObject({ status: "ok" });
  });
});
