// The menu bar's box, the main shell's side: ask Mini's agent and keep the conversation, start an app draft in the Builder, save a note.
// Each is an action those apps already offer, run through the host as the person (its rules and approvals apply), so nothing here can do
// more than the command bar can. An answer can take minutes: the press is taken at once and what happens next is published in the glance
// model. Pure of signals and of the host: glanceBoot.ts hands both in.
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import { closeOpenMarks, GLANCE_TURNS_MAX, type GlanceAskTo, type GlanceBot, type GlanceChat, type GlanceMade, type GlanceTurn } from "./glanceChat";
import { markOf, type GlanceFile } from "./glanceFiles";
import { parseAgentCard } from "./runCard";

export const ASK_ACTION: Record<GlanceAskTo, string> = { agent: "agent.ask.v1", builder: "builder.draft.create.v1", notes: "notes.create.v1" };
export const CHAT_READ = "agent.conversations.read.v1";
export const RUN_GET = "agent.run.get.v1";
export const RUN_STEER = "agent.run.steer.v1";
export const RUN_CANCEL = "agent.run.cancel.v1";
/** How often a run going from here is asked where it is. Only while one is. */
export const ASK_POLL_MS = 700;
export const ASK_WORDS = {
  thinking: "Thinking…", writing: "Writing…", waiting: "Waiting for your answer", stopping: "Stopping…", stopped: "Stopped.", empty: "The agent gave no answer.",
  failed: "That did not work.", approval: "This needs your approval first. It is under Needs you.",
} as const;

export interface AskDeps {
  invoke(r: InvokeRequest): Promise<InvokeResponse>;
  now(): number;
  /** Letters and digits, lower case, at least 12: the tail of a run id (`^run_[a-z0-9]{12,60}$`). */
  newId(): string;
  every(ms: number, fn: () => void): () => void;
  /** The name of the app an action belongs to, for "Using Notes". */
  appOfAction(action: string): string | undefined;
  explain(e: unknown): string;
  chat: { value: GlanceChat | null };
  made: { value: GlanceMade | null };
  /** A chat with Mini was put away here; the Agent keeps it, and may not have listed it yet. Not said of a bot's chat, or on a lock. */
  putAway?(chat: { id: string; title: string; at: number }): void;
}

export interface Asker {
  /**
   * `bot`: the person's own bot the message is for; its chat is the one the Agent keeps for it. `files` go to the Agent only, once: the
   * conversation here keeps their names.
   */
  ask(to: GlanceAskTo, text: string, bot?: GlanceBot, files?: readonly GlanceFile[]): void;
  stop(): void;
  /** Go on in one of the Agent's chats: its newest turns are shown and the next message goes to it. Rejects when it has to stay there. */
  resume(id: string): Promise<void>;
  /** Hands words to the run that is going, which takes them at its next step. Rejects when it is over or stopping. */
  steer(text: string): Promise<void>;
  clearChat(): void;
  clearMade(): void;
  /** Mini was locked: what was asked and answered here is not kept on. A run going keeps going, in the Agent. */
  forget(): void;
  /** Where Open goes: the conversation in the Agent, the draft in the Builder, the note in Notes. */
  chatPlace(): { conversationId: string } | null;
  madePlace(): { to: "builder" | "notes"; id: string } | null;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
/** The first line of a note, without its Markdown mark, as Notes titles it. */
const firstLine = (t: string) => (t.split("\n").find((l) => l.trim()) ?? "").replace(/^#{1,6}\s+/, "").trim();

export function createAsker(d: AskDeps): Asker {
  let conversationId = "";
  /** The words the conversation here began with. */
  let began = "";
  let madeId = "";
  let runId = "";
  let turnId = "";
  let stopping = false;
  /** Bumped by clear and forget: an answer to a conversation that was put away changes nothing. */
  let era = 0, madeEra = 0;
  let unpoll: (() => void) | null = null;
  const endPoll = () => { unpoll?.(); unpoll = null; };

  const patch = (over: Partial<GlanceTurn>, busy: boolean) => {
    const c = d.chat.value;
    if (!c) return;
    d.chat.value = {
      turns: c.turns.map((t) => (t.id === turnId ? { ...t, ...over } : t)), at: d.now(), ...(busy ? { busy: true } : {}),
      ...(conversationId ? { canOpen: true as const } : {}), ...(c.with ? { with: c.with } : {}),
    };
  };
  /** What was written before the person's last words to the run, which stays above them. */
  let before = "";
  const settle = (over: { text: string; state: "done" | "stopped" | "error" }) => {
    endPoll();
    runId = "";
    stopping = false;
    patch({ ...over, line: undefined, done: undefined, total: undefined }, false);
  };

  const poll = async (at: number, id: string) => {
    const r = await d.invoke({ action: RUN_GET, input: { task: id, card: true, live: true } }).catch(() => null);
    if (at !== era || id !== runId || !unpoll || stopping || r?.status !== "ok") return;
    const conv = str(rec(r.output).conversationId);
    if (conv && !d.chat.value?.with) conversationId = conv;
    const card = parseAgentCard(r.output);
    if (!card) return;
    const step = card.current >= 0 ? card.steps[card.current]?.title : "";
    const app = card.lastAction && !card.private ? d.appOfAction(card.lastAction) : undefined;
    const had = d.chat.value?.turns.find((t) => t.id === turnId)?.text ?? "";
    // Until the run has taken the words sent into it, it still writes what stands above them.
    const wrote = str(rec(r.output).soFar);
    const text = (before && wrote.startsWith(before) ? "" : wrote) || had;
    const next: Partial<GlanceTurn> = {
      text,
      state: card.waiting ? "waiting" : "working",
      line: card.waiting ? ASK_WORDS.waiting : step || (text !== had ? ASK_WORDS.writing : app ? `Using ${app}…` : ASK_WORDS.thinking),
      ...(card.steps.length ? { done: card.done, total: card.total } : { done: undefined, total: undefined }),
    };
    const cur = d.chat.value?.turns.find((t) => t.id === turnId);
    if (cur && cur.text === next.text && cur.state === next.state && cur.line === next.line && cur.done === next.done && cur.total === next.total && d.chat.value?.canOpen === (conversationId ? true : undefined)) return;
    patch(next, true);
  };

  const askAgent = async (text: string, bot?: GlanceBot, files: readonly GlanceFile[] = []) => {
    if (d.chat.value?.busy) return;
    // Someone else is meant now: what is on screen stays in the Agent, and this starts with an empty window.
    if (d.chat.value && d.chat.value.with?.id !== bot?.id) putAway();
    if (bot) conversationId = bot.id;
    if (!d.chat.value) began = firstLine(text);
    const at = era, id = `run_${d.newId()}`;
    runId = id; turnId = `t_${id}`; stopping = false; before = "";
    const turns: GlanceTurn[] = [
      ...(d.chat.value?.turns ?? []), { id: `q_${id}`, who: "you", text, ...(files.length ? { files: files.map(markOf) } : {}) },
      { id: turnId, who: "mini", text: "", state: "working", line: ASK_WORDS.thinking },
    ];
    d.chat.value = { turns: turns.slice(-GLANCE_TURNS_MAX), busy: true, at: d.now(), ...(conversationId ? { canOpen: true as const } : {}), ...(bot ? { with: bot } : {}) };
    endPoll();
    unpoll = d.every(ASK_POLL_MS, () => { void poll(at, id); });
    try {
      const r = await d.invoke({ action: ASK_ACTION.agent, input: { prompt: text, runId: id, live: true, ...(conversationId ? { conversationId } : {}), ...(bot ? { mustExist: true } : {}), ...(files.length ? { attachments: files } : {}) } });
      if (at !== era || id !== runId) return;
      if (r.status === "pending") return settle({ text: ASK_WORDS.approval, state: "error" });
      if (r.status === "denied") return settle({ text: str(r.error?.message) || ASK_WORDS.failed, state: "error" });
      const out = rec(r.output);
      if (str(out.conversationId) && !bot) conversationId = str(out.conversationId);
      const said = str(out.text);
      if (out.status === "stopped") return settle({ text: said || ASK_WORDS.stopped, state: "stopped" });
      settle(said ? { text: said, state: out.status === "error" ? "error" : "done" } : { text: ASK_WORDS.empty, state: "error" });
    } catch (e) {
      if (at !== era || id !== runId) return;
      if (stopping) return settle({ text: ASK_WORDS.stopped, state: "stopped" });
      settle({ text: d.explain(e) || ASK_WORDS.failed, state: "error" });
    }
  };

  const make = async (to: "builder" | "notes", text: string) => {
    if (d.made.value?.busy) return;
    const at = ++madeEra;
    madeId = "";
    d.made.value = { to, title: firstLine(text), busy: true, line: to === "builder" ? "Starting a draft…" : "Saving…" };
    const fail = (line: string) => { d.made.value = { to, title: firstLine(text), line: line || ASK_WORDS.failed, error: true }; };
    try {
      const r = await d.invoke({ action: ASK_ACTION[to], input: to === "builder" ? { sentence: text } : { text } });
      if (at !== madeEra) return;
      if (r.status === "pending") return fail(ASK_WORDS.approval);
      if (r.status === "denied") return fail(str(r.error?.message));
      const out = rec(r.output);
      if (to === "notes") {
        madeId = str(out.id);
        d.made.value = { to, title: firstLine(text), line: "Saved to Notes", ...(madeId ? { canOpen: true as const } : {}) };
        return;
      }
      madeId = str(out.draftId);
      d.made.value = {
        to, title: str(out.name) || firstLine(text),
        // The words wait in Builder's box; what a plain template would have left out of them says nothing about the app that is built.
        line: "In Builder. Open it, then press Make it.",
        ...(madeId ? { canOpen: true as const } : {}),
      };
    } catch (e) {
      if (at === madeEra) fail(d.explain(e));
    }
  };

  const resume = async (id: string) => {
    if (d.chat.value?.busy) throw new Error(ASK_WORDS.failed);
    const at = era;
    const r = await d.invoke({ action: CHAT_READ, input: { id, turns: true } }).catch((e: unknown) => { throw new Error(d.explain(e) || ASK_WORDS.failed); });
    // Another message was sent, or Mini was locked, while it was read.
    if (at !== era || d.chat.value?.busy) return;
    if (r.status !== "ok") throw new Error(ASK_WORDS.failed);
    const got = rec(r.output).turns;
    const turns = (Array.isArray(got) ? got : []).flatMap((x, i): GlanceTurn[] => {
      const t = rec(x), text = str(t.text);
      return text && (t.who === "you" || t.who === "mini") ? [{ id: `r_${id}_${i}`, who: t.who, text, ...(t.who === "mini" ? { state: "done" as const } : {}) }] : [];
    });
    if (!turns.length) throw new Error(ASK_WORDS.failed);
    putAway();
    conversationId = id;
    d.chat.value = { turns: turns.slice(-GLANCE_TURNS_MAX), at: d.now(), canOpen: true };
  };
  const steer = async (text: string) => {
    const at = era, id = runId;
    const late = "Mini is just finishing. This goes next.";
    if (!id || stopping || !d.chat.value?.busy) throw new Error(late);
    const r = await d.invoke({ action: RUN_STEER, input: { task: id, text, id: `steer_${d.newId()}` } });
    if (r.status !== "ok" || rec(r.output).steered !== true) throw new Error(late);
    const chat = d.chat.value;
    if (at !== era || !chat) return;
    // What was written so far stays, then their words, then what the run makes of them.
    const i = chat.turns.findIndex((t) => t.id === `t_${id}`);
    const now = chat.turns[i];
    if (!now || !chat.busy) return;
    before = now.text;
    const turns: GlanceTurn[] = [
      ...chat.turns.slice(0, i),
      ...(before ? [{ id: `b_${d.newId()}`, who: "mini" as const, text: closeOpenMarks(before), state: "done" as const }] : []),
      { id: `q_${d.newId()}`, who: "you", text },
      { ...now, text: "", line: ASK_WORDS.thinking },
    ];
    d.chat.value = { ...chat, turns: turns.slice(-GLANCE_TURNS_MAX), at: d.now() };
  };
  const clearChat = () => { era++; endPoll(); conversationId = ""; began = ""; runId = ""; turnId = ""; stopping = false; d.chat.value = null; };
  const putAway = () => {
    const c = d.chat.value;
    if (c && !c.with && conversationId && began) d.putAway?.({ id: conversationId, title: began, at: c.at });
    clearChat();
  };
  const clearMade = () => { madeEra++; madeId = ""; d.made.value = null; };
  return {
    ask(to, text, bot, files) { if (to === "agent") void askAgent(text, bot, files); else void make(to, text); },
    stop() {
      const id = runId;
      if (!id || stopping) return;
      stopping = true;
      patch({ state: "working", line: ASK_WORDS.stopping }, true);
      // The run ends at its next step and the ask above answers; a Stop the host refused lets the run show its steps again.
      void d.invoke({ action: RUN_CANCEL, input: { task: id } }).then((r) => { if (r.status !== "ok" && id === runId) stopping = false; }, () => { if (id === runId) stopping = false; });
    },
    resume,
    steer,
    clearChat() { if (!d.chat.value?.busy) putAway(); },
    clearMade() { if (!d.made.value?.busy) clearMade(); },
    forget() { clearChat(); clearMade(); },
    chatPlace: () => (conversationId ? { conversationId } : null),
    madePlace: () => (madeId && d.made.value ? { to: d.made.value.to, id: madeId } : null),
  };
}
