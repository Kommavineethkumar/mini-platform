// The offer to save a task typed again and again as a skill: when the composer marks a message as typed, when the card shows,
// what Yes sends to a model (once, capped, only the person's prompts and action ids), and what Save does. Real Controller, stub Mini.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompleteRequest, Run } from "../src/core/types";
import { K } from "../src/core/store";
import type { HintStore } from "../src/core/skillHints";
import { fingerprint } from "../src/core/skillHints";
import { Controller } from "../src/ui/controller";

const init = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never;

/** What a capability call is given (the parts these tests read). */
interface CapArg { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown }; name: string; description: string; body: string }

const refusal = (code: string, message: string, reason?: string) => Object.assign(new Error(message), { code, ...(reason ? { detail: { reason } } : {}) });

interface StubOptions {
  canSave?: boolean;
  /** `kind` of the one model (`local_agent`: an external harness). */
  kind?: string;
  /** What the draft call answers. */
  reply?: string | Error;
  /** What `save` does instead of saving. */
  saveError?: Error;
  /** The draft call waits for this before it answers (and gives up when it is aborted). */
  hold?: Promise<void>;
}

function stub(o: StubOptions = {}) {
  const kv = new Map<string, unknown>();
  const requests: CompleteRequest[] = [];
  const saves: { name: string; description: string; body: string }[] = [];
  const calls = { check: 0, skills: 0 };
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on: () => () => undefined,
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => ([{ id: "m1", provider: "p", default: true, ...(o.kind ? { kind: o.kind } : {}) }]) },
    cap: async (c: string, op: string, arg: CapArg) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const old = kv.get(arg.key);
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      if (c === "skills.write" && op === "check") { calls.check++; if (o.canSave === false) throw refusal("capability_not_granted", "not granted"); return { ok: true }; }
      if (c === "skills.write" && op === "save") {
        if (o.saveError) throw o.saveError;
        saves.push({ name: arg.name, description: arg.description, body: arg.body });
        return { id: `profile:${arg.name}`, name: arg.name, description: arg.description, source: "profile", bytes: 1 };
      }
      if (c === "actions.invoke" && op === "skills") {
        calls.skills++;
        return { skills: [{ id: "profile:triage", name: "triage", description: "Triage", source: "profile" }, ...saves.map((s) => ({ id: `profile:${s.name}`, name: s.name, description: s.description, source: "profile" }))] };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* (_c: string, _op: string, req: CompleteRequest, opts?: { signal?: AbortSignal }) {
      requests.push(structuredClone(req));
      if (o.hold) {
        const hold = o.hold;
        await new Promise<void>((resolve, reject) => {
          opts?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          void hold.then(resolve);
        });
      }
      if (o.reply instanceof Error) throw o.reply;
      yield { type: "text", text: o.reply ?? "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, kv, requests, saves, calls };
}

const controllers: Controller[] = [];
afterEach(() => { for (const c of controllers.splice(0)) c.dispose(); vi.restoreAllMocks(); });

const run = (id: string, conversationId: string, prompt: string, o: Partial<Run> = {}): Run => ({
  id, conversationId, title: prompt, prompt, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
});
const toolStep = (action: string, output = "SECRET TOOL OUTPUT") => ({ id: `s_${action}`, kind: "tool", action, title: action, status: "ok", input: { q: "SECRET TOOL INPUT" }, output, startedAt: 1, endedAt: 2 }) as never;

const PROMPTS = ["Give me a before and after of these design changes", "give me before and after of the design changes", "Give me the before and after for these design changes please"];

/** An open chat holding three finished runs that match, and an offer for them as the loop would send it on `settled`. */
async function setup(o: StubOptions = {}) {
  const s = stub(o);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load({ openLast: false });
  // A real first message makes the chat; its own run is not one of the three, and its model call is not counted.
  await c.send("Hello there", { literal: true });
  await c.session.idle();
  s.requests.length = 0;
  const convId = c.state.conv?.id ?? "";
  const ids = ["run_a", "run_b", "run_c"];
  await c.store.saveRun(run("run_a", convId, PROMPTS[0], { steps: [toolStep("files.read.v1"), toolStep("browser.open.v1")] }));
  await c.store.saveRun(run("run_b", convId, PROMPTS[1], { steps: [toolStep("files.read.v1")] }));
  await c.store.saveRun(run("run_c", convId, PROMPTS[2], { steps: [toolStep("files.read.v1"), toolStep("notes.create.v1"), toolStep("files.read.v1")] }));
  const hint = { id: "h1", words: fingerprint(PROMPTS[0]) ?? [], count: 3, runs: ids.map((id, i) => ({ id, at: i })), firstAt: 0, lastAt: 2, state: "counting" as const };
  s.kv.set(K.skillHints, { hints: [hint], lastOfferAt: 5 } satisfies HintStore);
  const settle = async (offer = { hintId: "h1", title: PROMPTS[2], count: 3, runIds: ["run_c", "run_b", "run_a"] }) => {
    (c as unknown as { onEvent(e: unknown): void }).onEvent({ type: "settled", conversationId: convId, runId: "run_c", status: "done", skillOffer: offer });
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const hints = () => (s.kv.get(K.skillHints) as HintStore).hints;
  return { c, ...s, convId, settle, hints };
}

const JSON_REPLY = JSON.stringify({ name: "before-after", description: "Show a before and after of design changes", body: "1. Read the changed files.\n2. Show them side by side." });

describe("typed is set only for text the person typed in the composer and sent unchanged", () => {
  async function sendWith(opts: Parameters<Controller["send"]>[1]) {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load({ openLast: false });
    const send = vi.spyOn(c.session, "send");
    await c.send("Give me a before and after of these design changes", opts);
    await c.session.idle();
    return send.mock.calls[0]?.[3] as { typed?: boolean } | undefined;
  }

  it("composer_send_is_typed_and_literal_send_is_not", async () => {
    expect((await sendWith({ fromDraft: true }))?.typed).toBe(true);
    expect((await sendWith({ fromDraft: true, literal: true }))?.typed).toBeUndefined();
    // a starter, a retry, another view's text: not the composer's own draft
    expect((await sendWith({}))?.typed).toBeUndefined();
    expect((await sendWith({ attachments: [] }))?.typed).toBeUndefined();
    expect((await sendWith({ literal: true }))?.typed).toBeUndefined();
  });

  it("is not set in a bot's chat", async () => {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load({ openLast: false });
    await c.createBot("Scout", "Reviewer", "Review code.");
    expect(c.state.conv?.bot).toBe(true);
    const send = vi.spyOn(c.session, "send");
    await c.send("Give me a before and after of these design changes", { fromDraft: true });
    await c.session.idle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][3]).not.toHaveProperty("typed");
  });

  it("keeps a skill-backed draft private when its chosen model changes during preparation", async () => {
    const s = stub();
    s.mini.model.models = async () => [
      { id:"m1",provider:"p",default:true },
      { id:"m2",provider:"other",default:false },
    ];
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load({ openLast:false });
    const skill = { id:"profile:before-after",name:"before-after",description:"d",source:"profile" };
    let ready!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { ready=resolve; });
    const held = new Promise<void>(resolve => { release=resolve; });
    c.state.skills = [skill] as never;
    (c as unknown as { platform: { readSkill: () => Promise<unknown> } }).platform.readSkill = async () => {
      ready(); await held; return { ...skill, body:"Use this synthetic example." };
    };
    const draft = "/before-after this reviewed change";
    c.saveDraft(undefined,draft);
    c.setModel("p::m1");
    const attempt = c.send(draft,{ fromDraft:true });
    try {
      await entered;
      c.setModel("other::m2");
    } finally { release(); }
    expect(await attempt).toBe(false);
    expect(s.requests).toEqual([]);
    expect(await c.draftOf(undefined)).toBe(draft);
    expect(await c.send(draft,{ fromDraft:true })).toBe(true);
    await c.session.idle();
    expect(s.requests).toHaveLength(1);
    expect(s.requests[0]?.provider).toBe("other");
  });

  it("is not set for a skill the person already has, run by name", async () => {
    const s = stub();
    const c = new Controller(s.mini as never, init);
    controllers.push(c);
    await c.load({ openLast: false });
    const info = { id: "profile:before-after", name: "before-after", description: "d", source: "profile" };
    c.state.skills = [info] as never;
    (c as unknown as { platform: { readSkill: (id: string) => Promise<unknown> } }).platform.readSkill = async () => ({ ...info, body: "1. Do it." });
    const send = vi.spyOn(c.session, "send");
    await c.send("/before-after these design changes", { fromDraft: true });
    await c.session.idle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][3]).not.toHaveProperty("typed");
  });
});

describe("the suggestSkills setting", () => {
  it("is passed to every run's options beside rememberTasks, on by default", async () => {
    const options = (settings: Record<string, unknown>) => {
      const s = stub();
      s.mini.settings = settings as never;
      const c = new Controller(s.mini as never, { ...(init as object), settings } as never);
      controllers.push(c);
      return (c as unknown as { runOptions(): { suggestSkills?: boolean; rememberTasks?: boolean } }).runOptions();
    };
    expect(options({}).suggestSkills).toBe(true);
    expect(options({ suggestSkills: false })).toMatchObject({ suggestSkills: false, rememberTasks: true });
  });
});

describe("the offer card", () => {
  it("offer_shows_only_when_host_allows", async () => {
    const no = await setup({ canSave: false });
    await no.settle();
    expect(no.calls.check).toBe(1);
    expect(no.c.state.skillOffer).toBeUndefined();
    const yes = await setup();
    await yes.settle();
    expect(yes.c.state.skillOffer).toMatchObject({ convId: yes.convId, hintId: "h1", count: 3, phase: "offer", title: PROMPTS[2] });
  });

  it("is not shown in a chat other than the one that settled", async () => {
    const t = await setup();
    (t.c as unknown as { onEvent(e: unknown): void }).onEvent({ type: "settled", conversationId: "someone-else", runId: "r", status: "done", skillOffer: { hintId: "h1", title: "x", count: 3, runIds: [] } });
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(t.c.state.skillOffer).toBeUndefined();
  });

  it("not_now_dismisses_and_makes_no_model_call", async () => {
    const t = await setup();
    await t.settle();
    await t.c.dismissSkillOffer();
    expect(t.c.state.skillOffer).toBeUndefined();
    expect(t.hints()[0].state).toBe("dismissed");
    expect(t.requests).toHaveLength(0);
    expect(t.saves).toHaveLength(0);
  });

  it("cancel_leaves_hint_counting", async () => {
    const t = await setup({ reply: JSON_REPLY });
    await t.settle();
    await t.c.acceptSkillOffer();
    expect(t.c.state.skillOffer?.phase).toBe("preview");
    t.c.cancelSkillOffer();
    expect(t.c.state.skillOffer).toBeUndefined();
    expect(t.hints()[0].state).toBe("counting");
    expect(t.saves).toHaveLength(0);
  });

  it("next_send_clears_the_card", async () => {
    const t = await setup();
    await t.settle();
    expect(t.c.state.skillOffer).toBeDefined();
    await t.c.send("something else entirely", { fromDraft: true });
    await t.c.session.idle();
    expect(t.c.state.skillOffer).toBeUndefined();
    expect(t.hints()[0].state).toBe("counting");
  });

  it("is kept by a send nobody typed in the composer, such as a goal's next step", async () => {
    const t = await setup();
    await t.settle();
    await t.c.send("keep going", { literal: true });
    await t.c.session.idle();
    expect(t.c.state.skillOffer).toMatchObject({ phase: "offer" });
  });
});

describe("Yes", () => {
  it("yes_makes_exactly_one_capped_call", async () => {
    const t = await setup({ reply: JSON_REPLY });
    await t.settle();
    await t.c.acceptSkillOffer();
    expect(t.requests).toHaveLength(1);
    const req = t.requests[0];
    expect(req.maxTokens).toBe(600);
    expect(req.stream).toBe(true);
    const sent = JSON.stringify(req);
    for (const p of PROMPTS) expect(sent).toContain(p);
    for (const a of ["files.read.v1", "notes.create.v1"]) expect(sent).toContain(a);
    expect(sent).not.toContain("SECRET");
    expect(t.c.state.skillOffer).toMatchObject({ phase: "preview", draft: { name: "before-after", description: "Show a before and after of design changes" } });
    expect(t.saves).toHaveLength(0);
  });

  it("sends the action ids of the latest run only, and the names of the skills already visible", async () => {
    const t = await setup({ reply: JSON_REPLY });
    await t.settle();
    await t.c.acceptSkillOffer();
    const user = JSON.stringify(t.requests[0].messages);
    expect(user).toContain("files.read.v1, notes.create.v1");
    expect(user).not.toContain("browser.open.v1");
    expect(user).toContain("triage");
  });

  it("yes_on_harness_model_makes_no_call_and_uses_template", async () => {
    const t = await setup({ kind: "local_agent", reply: JSON_REPLY });
    await t.settle();
    await t.c.acceptSkillOffer();
    expect(t.requests).toHaveLength(0);
    const draft = t.c.state.skillOffer?.draft;
    expect(t.c.state.skillOffer?.phase).toBe("preview");
    expect(draft?.body).toContain("Do this task:");
    // the newest run's prompt, as the person typed it
    expect(draft?.body).toContain(PROMPTS[2]);
  });

  it("yes_with_no_model_makes_no_call_and_uses_template", async () => {
    const t = await setup();
    t.c.state.models = [];
    await t.settle();
    await t.c.acceptSkillOffer();
    expect(t.requests).toHaveLength(0);
    expect(t.c.state.skillOffer?.phase).toBe("preview");
  });

  it("yes_falls_back_to_template_when_the_call_fails", async () => {
    for (const reply of [new Error("boom"), "I cannot do that", JSON.stringify({ name: "x", description: "d", body: "" })]) {
      const t = await setup({ reply });
      await t.settle();
      await t.c.acceptSkillOffer();
      expect(t.requests).toHaveLength(1);
      expect(t.c.state.skillOffer?.phase).toBe("preview");
      expect(t.c.state.skillOffer?.draft?.body).toContain("Do this task:");
    }
  });

  it("yes_falls_back_to_template_when_runs_are_gone", async () => {
    const t = await setup({ kind: "local_agent" });
    await t.settle({ hintId: "h1", title: "Give me a before and after of these design changes", count: 3, runIds: ["gone_1", "gone_2", "gone_3"] });
    await t.c.acceptSkillOffer();
    const draft = t.c.state.skillOffer?.draft;
    expect(t.c.state.skillOffer?.phase).toBe("preview");
    expect(draft?.name).toMatch(/^[a-z0-9][a-z0-9_-]*$/);
    expect(draft?.body).toContain("Give me a before and after of these design changes");
  });

  it("draws the draft request from the runs that remain when some are gone", async () => {
    const t = await setup({ reply: JSON_REPLY });
    await t.settle({ hintId: "h1", title: PROMPTS[2], count: 3, runIds: ["gone", "run_b", "run_a"] });
    await t.c.acceptSkillOffer();
    const user = JSON.stringify(t.requests[0].messages);
    expect(user).toContain(PROMPTS[1]);
    expect(user).toContain(PROMPTS[0]);
    expect(user).not.toContain(PROMPTS[2]);
  });
});

describe("Yes, while the draft is being made", () => {
  const gate = () => { let release = () => {}; const hold = new Promise<void>((r) => { release = r; }); return { hold, release }; };
  const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  /** Only the draft call waits: the chat's own first run (made by `setup`) answers at once. */
  const holding = async (hold: Promise<void>) => {
    const o: StubOptions = { reply: JSON_REPLY };
    const t = await setup(o);
    o.hold = hold;
    return t;
  };

  it("makes one call for two quick clicks on Yes", async () => {
    const { hold, release } = gate();
    const t = await holding(hold);
    await t.settle();
    const first = t.c.acceptSkillOffer();
    const second = t.c.acceptSkillOffer();
    await flush();
    release();
    await Promise.all([first, second]);
    expect(t.requests).toHaveLength(1);
    expect(t.c.state.skillOffer?.phase).toBe("preview");
  });

  it("shows no draft that finishes after Cancel", async () => {
    const { hold, release } = gate();
    const t = await holding(hold);
    await t.settle();
    const accepting = t.c.acceptSkillOffer();
    await flush();
    expect(t.c.state.skillOffer?.phase).toBe("drafting");
    t.c.cancelSkillOffer();
    release();
    await accepting;
    await flush();
    expect(t.c.state.skillOffer).toBeUndefined();
    expect(t.hints()[0].state).toBe("counting");
    expect(t.saves).toHaveLength(0);
  });

  it("drafts with the chat's own model and skills, whatever is open or chosen by the time it is awaited", async () => {
    const t = await setup({ reply: JSON_REPLY });
    await t.settle();
    const accepting = t.c.acceptSkillOffer();
    // the composer's model changes (as it does on opening another chat) before the first await ends
    t.c.state.model = "p/elsewhere";
    await accepting;
    expect(t.requests).toHaveLength(1);
    expect(t.requests[0].model).toBe("m1");
  });

  it("keeps the offer in its own chat when another chat is opened meanwhile", async () => {
    const { hold, release } = gate();
    const t = await holding(hold);
    await t.settle();
    const accepting = t.c.acceptSkillOffer();
    await flush();
    t.c.newChat();
    release();
    await accepting;
    await flush();
    expect(t.c.state.conv).toBeUndefined();
    // it stays the first chat's (the card shows only there)
    expect(t.c.state.skillOffer).toMatchObject({ convId: t.convId, phase: "preview" });
    expect(t.requests).toHaveLength(1);
  });

  it("falls back to the template when the model does not answer within 60 seconds", async () => {
    const t = await holding(new Promise<void>(() => {}));
    await t.settle();
    vi.useFakeTimers();
    try {
      const accepting = t.c.acceptSkillOffer();
      await flush();
      expect(t.c.state.skillOffer?.phase).toBe("drafting");
      await vi.advanceTimersByTimeAsync(60_000);
      await accepting;
    } finally {
      vi.useRealTimers();
    }
    expect(t.requests).toHaveLength(1);
    expect(t.c.state.skillOffer?.phase).toBe("preview");
    expect(t.c.state.skillOffer?.draft?.body).toContain("Do this task:");
  });

  it("uses the template for a reply that is far too long", async () => {
    const t = await setup({ reply: "x".repeat(60_001) });
    await t.settle();
    await t.c.acceptSkillOffer();
    expect(t.c.state.skillOffer?.phase).toBe("preview");
    expect(t.c.state.skillOffer?.draft?.body).toContain("Do this task:");
  });
});

describe("Save", () => {
  it("save_marks_saved_and_refreshes_skills", async () => {
    const t = await setup({ reply: JSON_REPLY });
    await t.settle();
    await t.c.acceptSkillOffer();
    const before = t.calls.skills;
    await t.c.saveSkillOffer("before-after");
    expect(t.saves).toEqual([{ name: "before-after", description: "Show a before and after of design changes", body: "1. Read the changed files.\n2. Show them side by side." }]);
    expect(t.c.state.skillOffer).toMatchObject({ phase: "saved", draft: { name: "before-after" } });
    expect(t.hints()[0]).toMatchObject({ state: "saved", skill: "before-after" });
    expect(t.calls.skills).toBeGreaterThan(before);
    expect(t.c.state.skills.map((k) => k.name)).toContain("before-after");
  });

  it("saves the name the person edited", async () => {
    const t = await setup({ reply: JSON_REPLY });
    await t.settle();
    await t.c.acceptSkillOffer();
    await t.c.saveSkillOffer("design-diff");
    expect(t.saves[0].name).toBe("design-diff");
    expect(t.hints()[0].skill).toBe("design-diff");
  });

  it("save_refusal_keeps_preview_with_reason", async () => {
    const cases: [Error, string][] = [
      [refusal("conflict", "name taken", "name_taken"), "A skill named before-after already exists. Change the name and try again."],
      [refusal("conflict", "limit", "limit_reached"), "Your skills folder is full (100 skills). Remove one to save another."],
      [refusal("invalid_input", "The description is too long."), "The description is too long."],
      [refusal("internal", "The host is busy."), "The host is busy."],
    ];
    for (const [saveError, message] of cases) {
      const t = await setup({ reply: JSON_REPLY, saveError });
      await t.settle();
      await t.c.acceptSkillOffer();
      await t.c.saveSkillOffer("before-after");
      expect(t.c.state.skillOffer).toMatchObject({ phase: "preview", error: message, draft: { name: "before-after" } });
      expect(t.hints()[0].state).toBe("counting");
    }
  });

  it("invalid_edited_name_is_not_sent", async () => {
    const t = await setup({ reply: JSON_REPLY });
    await t.settle();
    await t.c.acceptSkillOffer();
    for (const bad of ["Before After", "", "   ", "x".repeat(80), "-lead", "a/b"]) {
      await t.c.saveSkillOffer(bad);
      expect(t.c.state.skillOffer).toMatchObject({ phase: "preview", error: "Use lowercase letters, digits and hyphens for the name." });
    }
    expect(t.saves).toHaveLength(0);
    await t.c.saveSkillOffer("fine-name");
    expect(t.saves.map((s) => s.name)).toEqual(["fine-name"]);
  });

  it("ignores a second Save while one is going and a Save with no preview", async () => {
    const t = await setup({ reply: JSON_REPLY });
    await t.c.saveSkillOffer("before-after");
    expect(t.saves).toHaveLength(0);
    await t.settle();
    await t.c.saveSkillOffer("before-after");
    expect(t.saves).toHaveLength(0);
    await t.c.acceptSkillOffer();
    await Promise.all([t.c.saveSkillOffer("before-after"), t.c.saveSkillOffer("before-after")]);
    expect(t.saves).toHaveLength(1);
  });
});
