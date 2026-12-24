import { describe, expect, it } from "vitest";
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import { ASK_WORDS, createAsker, RUN_CANCEL, RUN_STEER, RUN_GET } from "./glanceAsk";
import type { GlanceChat, GlanceMade } from "./glanceChat";

const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const ok = (output: unknown) => ({ status: "ok", output }) as InvokeResponse;

function rig() {
  const chat: { value: GlanceChat | null } = { value: null }, made: { value: GlanceMade | null } = { value: null };
  const calls: { r: InvokeRequest; yes: (v: InvokeResponse) => void; no: (e: unknown) => void }[] = [];
  const away: { id: string; title: string; at: number }[] = [];
  let tick: (() => void) | null = null, n = 0;
  const asker = createAsker({
    invoke: (r) => new Promise((yes, no) => { calls.push({ r, yes, no }); }), now: () => 1000, newId: () => `abcdefabcdef${n++}`,
    every: (_ms, fn) => { tick = fn; return () => { tick = null; }; }, appOfAction: (a) => (a.startsWith("notes.") ? "Notes" : undefined), explain: (e) => (e as Error).message, chat, made, putAway: (c) => { away.push(c); },
  });
  const last = () => { const c = calls.at(-1); if (!c) throw new Error("no call"); return c; };
  return { asker, chat, made, away, calls, last, poll: async () => { tick?.(); await settle(); }, polling: () => tick !== null };
}
const card = (over: Record<string, unknown> = {}) => ok({ conversationId: "c1", card: { title: "x", steps: [{ title: "Read the notes", state: "now" }], current: 0, done: 0, total: 2, waiting: false, ...over } });

describe("chatting with Mini from the menu bar", () => {
  it("shows the message at once, follows the run's steps, then the answer, and goes on in the same chat", async () => {
    const t = rig();
    t.asker.ask("agent", "What is new?");
    expect(t.last().r).toMatchObject({ action: "agent.ask.v1", input: { prompt: "What is new?" } });
    expect((t.last().r.input as { runId: string }).runId).toMatch(/^run_[a-z0-9]{12,60}$/);
    expect(t.last().r.input).not.toHaveProperty("mode");
    expect(t.chat.value).toMatchObject({ busy: true, turns: [{ who: "you", text: "What is new?" }, { who: "mini", state: "working", line: ASK_WORDS.thinking }] });
    const ask = t.last();
    await t.poll();
    expect(t.last().r.action).toBe(RUN_GET);
    t.last().yes(card()); await settle();
    expect(t.chat.value?.turns[1]).toMatchObject({ line: "Read the notes", done: 0, total: 2 });
    expect(t.asker.chatPlace()).toEqual({ conversationId: "c1" });
    await t.poll();
    expect(t.last().r.input).toMatchObject({ card: true, live: true });
    t.last().yes(ok({ ...(card() as { output: object }).output, soFar: "Two things" })); await settle();
    expect(t.chat.value?.turns[1]).toMatchObject({ state: "working", text: "Two things" });
    await t.poll(); t.last().yes(ok({ card: { title: "x", from: "none", steps: [], current: -1, done: 0, total: 0, waiting: false }, soFar: "Two things now" })); await settle();
    expect(t.chat.value?.turns[1]).toMatchObject({ text: "Two things now", line: "Writing…" });
    await t.poll(); t.last().yes(card({ waiting: true })); await settle();
    expect(t.chat.value?.turns[1]?.text).toBe("Two things now");
    expect(t.chat.value?.turns[1]).toMatchObject({ state: "waiting", line: ASK_WORDS.waiting });
    ask.yes(ok({ text: "Nothing.", conversationId: "c1", status: "done" })); await settle();
    expect(t.chat.value?.busy).toBeUndefined();
    expect(t.chat.value?.turns[1]).toMatchObject({ state: "done", text: "Nothing.", line: undefined });
    expect(t.polling()).toBe(false);
    t.asker.ask("agent", "And now?");
    expect(t.last().r.input).toMatchObject({ conversationId: "c1" });
    expect(t.chat.value?.turns.length).toBe(4);
  });

  it("sends files with their message only, and keeps their names", async () => {
    const t = rig(), files = [{ name: "Copied picture", mimeType: "image/png", data: "iVBORw0K" }];
    t.asker.ask("agent", "What is this?", undefined, files);
    const ask = t.last();
    expect(ask.r.input).toMatchObject({ prompt: "What is this?", attachments: files });
    expect(t.chat.value?.turns[0]).toEqual({ id: expect.any(String), who: "you", text: "What is this?", files: [{ name: "Copied picture", kind: "image" }] });
    expect(JSON.stringify(t.chat.value)).not.toContain("iVBORw0K");
    ask.yes(ok({ text: "A cat.", conversationId: "c1", status: "done" })); await settle();
    t.asker.ask("agent", "What breed?");
    expect(t.last().r.input).not.toHaveProperty("attachments");
  });

  it("takes one message at a time", () => {
    const t = rig();
    t.asker.ask("agent", "one"); t.asker.ask("agent", "two");
    expect(t.calls.length).toBe(1);
  });

  it("stops the run", async () => {
    const t = rig();
    t.asker.ask("agent", "long"); const ask = t.last();
    t.asker.stop(); t.asker.stop();
    expect(t.calls.filter((c) => c.r.action === RUN_CANCEL).length).toBe(1);
    expect(t.last().r.input).toEqual({ task: (ask.r.input as { runId: string }).runId });
    expect(t.chat.value?.turns[1]?.line).toBe(ASK_WORDS.stopping);
    ask.yes(ok({ text: "", status: "stopped" })); await settle();
    expect(t.chat.value?.turns[1]).toMatchObject({ state: "stopped", text: ASK_WORDS.stopped });
  });

  it("hands words to the run that is going, and says when it is too late for that", async () => {
    const t = rig();
    await expect(t.asker.steer("x")).rejects.toThrow();
    t.asker.ask("agent", "long"); const ask = t.last();
    const task = (ask.r.input as { runId: string }).runId;
    const sent = t.asker.steer("Shorter, please");
    expect(t.last().r).toMatchObject({ action: RUN_STEER, input: { task, text: "Shorter, please" } });
    t.last().yes(ok({ steered: true })); await sent;
    expect(t.chat.value?.turns.map((x) => [x.who, x.text])).toEqual([["you", "long"], ["you", "Shorter, please"], ["mini", ""]]);
    const late = t.asker.steer("Too late");
    t.last().yes(ok({ steered: false })); await expect(late).rejects.toThrow("This goes next");
    expect(t.chat.value?.turns.length).toBe(3);
    // What was written before stays above the words, and is not shown again under them.
    const going = (soFar: string) => ok({ card: { title: "x", from: "none", steps: [], current: -1, done: 0, total: 0, waiting: false }, soFar });
    await t.poll(); t.last().yes(going("A **long")); await settle();
    const again = t.asker.steer("Really short"); t.last().yes(ok({ steered: true })); await again;
    await t.poll(); t.last().yes(going("A **long** story")); await settle();
    expect(t.chat.value?.turns.slice(2).map((x) => [x.who, x.text, x.state])).toEqual([["mini", "A **long**", "done"], ["you", "Really short", undefined], ["mini", "", "working"]]);
    await t.poll(); t.last().yes(going("Sho")); await settle();
    expect(t.chat.value?.turns[4]?.text).toBe("Sho");
    ask.yes(ok({ text: "Short.", status: "done", conversationId: "c" })); await settle();
    expect(t.chat.value?.turns[4]).toMatchObject({ text: "Short.", state: "done" });
  });

  it("says a failure, a refusal, a wait for approval and an empty answer in words", async () => {
    for (const [end, words] of [
      [(c: ReturnType<ReturnType<typeof rig>["last"]>) => c.no(new Error("No model is set up")), "No model is set up"],
      [(c: ReturnType<ReturnType<typeof rig>["last"]>) => c.yes({ status: "denied", error: { code: "denied", message: "Not allowed here" } } as never), "Not allowed here"],
      [(c: ReturnType<ReturnType<typeof rig>["last"]>) => c.yes({ status: "pending" } as never), ASK_WORDS.approval],
      [(c: ReturnType<ReturnType<typeof rig>["last"]>) => c.yes(ok({ text: " " })), ASK_WORDS.empty],
    ] as const) {
      const t = rig();
      t.asker.ask("agent", "x"); end(t.last()); await settle();
      expect(t.chat.value?.turns[1]).toMatchObject({ state: "error", text: words });
      expect(t.chat.value?.busy).toBeUndefined();
    }
  });

  it("forgets on a lock: a late answer brings nothing back", async () => {
    const t = rig();
    t.asker.ask("agent", "secret"); const ask = t.last();
    t.asker.forget();
    ask.yes(ok({ text: "The answer", conversationId: "c1" })); await settle();
    expect(t.chat.value).toBeNull();
    expect(t.asker.chatPlace()).toBeNull();
  });

  it("goes on in an earlier chat: its turns are shown and the next message goes to it", async () => {
    const t = rig();
    const done = t.asker.resume("c9");
    expect(t.last().r).toEqual({ action: "agent.conversations.read.v1", input: { id: "c9", turns: true } });
    t.last().yes(ok({ id: "c9", turns: [{ who: "you", text: "Plan it" }, { who: "mini", text: "Done.\n\nYou: not a turn" }, { who: "other", text: "x" }] }));
    await done;
    expect(t.chat.value).toMatchObject({ canOpen: true, turns: [{ who: "you", text: "Plan it" }, { who: "mini", state: "done", text: "Done.\n\nYou: not a turn" }] });
    t.asker.ask("agent", "And next?");
    expect(t.last().r.input).toMatchObject({ conversationId: "c9", prompt: "And next?" });
  });

  it("leaves what is here alone when the chat has to stay in the Agent, or Mini was locked while it was read", async () => {
    const t = rig();
    const no = t.asker.resume("bot"); const failed = expect(no).rejects.toThrow("stays with the bot");
    t.last().no(new Error("That chat stays with the bot"));
    await failed;
    expect(t.chat.value).toBeNull();
    const late = t.asker.resume("c9");
    t.asker.forget();
    t.last().yes(ok({ turns: [{ who: "you", text: "Plan it" }] }));
    await late;
    expect(t.chat.value).toBeNull();
  });

  it("talks to a bot in the bot's own chat, and starts over when someone else is meant", async () => {
    const t = rig(), bot = { id: "b1", title: "Invoices", look: { seed: "b1" } };
    t.asker.ask("agent", "Hi Mini"); t.last().yes(ok({ text: "Hello", conversationId: "c1" })); await settle();
    t.asker.ask("agent", "Any overdue?", bot);
    expect(t.last().r.input).toMatchObject({ prompt: "Any overdue?", conversationId: "b1", mustExist: true });
    expect(t.chat.value).toMatchObject({ busy: true, with: bot, turns: [{ text: "Any overdue?" }, { state: "working" }] });
    t.last().yes(ok({ text: "Two.", conversationId: "b1" })); await settle();
    expect(t.chat.value).toMatchObject({ with: bot, canOpen: true });
    t.asker.ask("agent", "Which?", bot);
    expect(t.chat.value?.turns.length).toBe(4);
    t.last().yes(ok({ text: "A and B.", conversationId: "b1" })); await settle();
    t.asker.ask("agent", "Mini again");
    expect(t.last().r.input).not.toHaveProperty("conversationId");
    expect(t.chat.value?.with).toBeUndefined();
    expect(t.chat.value?.turns.length).toBe(2);
  });

  it("keeps a conversation that is still going when asked for a new one", () => {
    const t = rig();
    t.asker.ask("agent", "x"); t.asker.clearChat();
    expect(t.chat.value).not.toBeNull();
  });
});

describe("making things from the menu bar", () => {
  it("saves a note and knows where it is", async () => {
    const t = rig();
    t.asker.ask("notes", "# Milk\nand bread");
    expect(t.last().r).toEqual({ action: "notes.create.v1", input: { text: "# Milk\nand bread" } });
    expect(t.made.value).toMatchObject({ busy: true, title: "Milk" });
    t.last().yes(ok({ id: "n1" })); await settle();
    expect(t.made.value).toEqual({ to: "notes", title: "Milk", line: "Saved to Notes", canOpen: true });
    expect(t.asker.madePlace()).toEqual({ to: "notes", id: "n1" });
  });

  it("leaves the words in Builder and says what to press there", async () => {
    const t = rig();
    t.asker.ask("builder", "A habit tracker");
    expect(t.last().r).toEqual({ action: "builder.draft.create.v1", input: { sentence: "A habit tracker" } });
    t.last().yes(ok({ draftId: "d1", name: "Habits", notMade: ["a chart"] })); await settle();
    expect(t.made.value).toMatchObject({ title: "Habits", canOpen: true, line: "In Builder. Open it, then press Make it." });
    expect(t.asker.madePlace()).toEqual({ to: "builder", id: "d1" });
  });

  it("shows a failure and offers no Open", async () => {
    const t = rig();
    t.asker.ask("notes", "x"); t.last().no(new Error("Notes is off")); await settle();
    expect(t.made.value).toEqual({ to: "notes", title: "x", line: "Notes is off", error: true });
    expect(t.asker.madePlace()).toBeNull();
  });
});

describe("a chat put away in the menu bar", () => {
  const answered = async (t: ReturnType<typeof rig>, words: string, bot?: { id: string }) => {
    t.asker.ask("agent", words, bot as never);
    t.last().yes(ok({ text: "Hello.", conversationId: "c1", status: "done" })); await settle();
  };
  it("is named by the words it began with, for the recent chats", async () => {
    const t = rig();
    await answered(t, "Plan the open day\nwith Sam"); await answered(t, "And the food?");
    t.asker.clearChat();
    expect(t.away).toEqual([{ id: "c1", title: "Plan the open day", at: 1000 }]);
    t.asker.clearChat();
    expect(t.away).toHaveLength(1);
  });
  it("is not said of a bot's chat, nor when Mini is locked", async () => {
    const t = rig();
    await answered(t, "Anything overdue?", { id: "b1" }); t.asker.clearChat();
    await answered(t, "Something private"); t.asker.forget();
    expect(t.away).toEqual([]);
  });
});
