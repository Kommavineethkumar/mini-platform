// Stream companions, the view's side: who the companions are and what each is doing now (read from the Agent's own storage,
// as every Agent view reads its bots), the replies captured from their runs, adding one (the Agent's own `agent.bot.create.v1`),
// and waking them (the Agent's own `agent.bot.trigger.v1` with `event: "stream.sweep"`, see core/stream/wake.ts). Nothing here
// changes a bot's mode, rules or actions: a companion is made once with Notes reads only, and is managed in Bot Studio.
import type { BotAvatarState } from "@mini/kit";
import type { Mini } from "@mini/sdk";
import { botPictureSrc } from "@mini/types";
import { BOT_NAME_MAX } from "../../core/bot-limits";
import { AgentStore, K } from "../../core/store";
import { companionCreateInput, companionState, entryPayload, FOCUS_MAX, isCompanion, readReplies, REPLIES_KEY, STREAM_SWEEP_EVENT, type CompanionState, type StreamReply } from "../../core/stream/companions";
import type { StreamEntry } from "../../core/stream/entries";
import type { BotLook, Conversation, KvStore } from "../../core/types";
import { invokeAction, type Outcome, type StreamMini } from "./notes";

export type CompanionMini = StreamMini & Pick<Mini, "kv" | "cap"> & Partial<Pick<Mini, "ui">>;

/** One companion as the rail draws it. */
export interface CompanionView {
  id: string;
  name: string;
  focus?: string;
  look?: BotLook;
  /** The bot's own picture, when it has one. */
  src?: string;
  state: CompanionState;
  avatar: BotAvatarState;
}

const AVATAR: Record<CompanionState, BotAvatarState> = { Idle: "idle", Reading: "working", Thinking: "thinking", Writing: "working", Waiting: "needs-you", Paused: "paused" };

/** The Agent's storage in this workspace, as the view's other stores read it (ui/platform's `store`). */
export function companionKv(mini: CompanionMini): KvStore {
  const ws = mini.context?.workspace;
  return {
    get: (k) => mini.kv.get(k, ws),
    set: (k, v) => mini.kv.set(k, v, ws),
    delete: (k) => mini.kv.delete(k, ws),
    async compareExchange(key, expected, replacement) {
      const wrap = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });
      const r = await mini.cap<{ swapped: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement), ...(ws ? { expectedWorkspace: ws } : {}) });
      if (typeof r?.swapped !== "boolean") throw Object.assign(new Error("Host does not support atomic storage."), { code: "unsupported_atomic_response" });
      return r.swapped;
    },
  };
}

/** The companions, oldest first, each with its state now (its current run read only while it runs). */
export async function loadCompanions(kv: KvStore): Promise<CompanionView[]> {
  const store = new AgentStore(kv);
  const listed = (await store.listConversations()).filter((s) => s.bot && !s.mailOf && !s.workOf);
  const full = (await Promise.all(listed.map((s) => store.getConversation(s.id).catch(() => undefined)))).filter((c): c is Conversation => !!c && isCompanion(c));
  const out = await Promise.all(full.map(async (c) => {
    const run = c.lastStatus === "running" || c.lastStatus === "waiting" ? await store.getRun(c.lastRunId ?? "").catch(() => undefined) : undefined;
    const state = companionState(c, run);
    const look = c.botIdentity?.look;
    const src = look?.picture ? botPictureSrc(await kv.get<unknown>(K.botPicture(c.id)).catch(() => undefined)) : undefined;
    const view: CompanionView = { id: c.id, name: c.title, state, avatar: AVATAR[state] };
    if (c.botIdentity?.tagline) view.focus = c.botIdentity.tagline;
    if (look) view.look = look;
    if (src) view.src = src;
    return { view, at: c.createdAt };
  }));
  return out.sort((a, b) => a.at - b.at).map((x) => x.view);
}

/** The replies captured so far. */
export async function loadReplies(kv: KvStore): Promise<StreamReply[]> {
  return readReplies(await kv.get<unknown>(REPLIES_KEY));
}

/** What the add form says about a name or focus it cannot take, or null. */
export function checkCompanion(name: string, focus: string): string | null {
  const n = name.trim();
  if (!n) return "Give your companion a name.";
  if (n.length > BOT_NAME_MAX) return `A name can be up to ${BOT_NAME_MAX} characters.`;
  if (focus.trim().length > FOCUS_MAX) return `A focus can be up to ${FOCUS_MAX} characters.`;
  return null;
}

/** Ask the worker to keep its sweep schedule as it should be now (set while a companion is awake, gone otherwise). */
export async function registerSweep(mini: CompanionMini): Promise<void> {
  await invokeAction(mini, "agent.bot.work.v1", { op: "schedules", tzOffsetMinutes: -new Date().getTimezoneOffset() });
}

/** Make a companion. Its id when it was made. */
export async function addCompanion(mini: CompanionMini, name: string, focus: string, o: { onWaiting?: () => void } = {}): Promise<Outcome<string>> {
  const r = await invokeAction(mini, "agent.bot.create.v1", companionCreateInput(name, focus), o);
  if (r.kind !== "ok") return r;
  const id = r.value && typeof r.value === "object" ? (r.value as { conversationId?: unknown }).conversationId : undefined;
  if (typeof id !== "string") return { kind: "failed" };
  void registerSweep(mini).catch(() => undefined);
  return { kind: "ok", value: id };
}

/**
 * Wake every companion: for one entry just posted, or (no entry) for whatever is new since each one last looked. The worker
 * runs them one after another and keeps their replies; nothing waits for it here.
 */
export function wakeCompanions(mini: CompanionMini, entry?: Pick<StreamEntry, "id" | "body" | "createdAt">): void {
  void Promise.resolve()
    .then(() => mini.invoke("agent.bot.trigger.v1", { event: STREAM_SWEEP_EVENT, ...(entry ? { payload: entryPayload(entry) } : {}) }))
    .catch(() => undefined);
}

/** Open a companion in the Agent, in Bot Studio. */
export function manageCompanion(mini: CompanionMini, id: string): void {
  try {
    mini.ui?.openView({ view: "main", slot: "full-page", params: { conversationId: id, studio: true } } as never);
  } catch {
    // outside the shell
  }
}

/** What the add form says when making the companion did not work. */
export function addWords(kind: "missing" | "denied" | "failed" | "waiting"): string {
  switch (kind) {
    case "denied": return "Mini did not let the Agent add this companion.";
    case "waiting": return "Mini is asking whether the Agent may add this companion.";
    default: return "This companion could not be added just now. Try again in a moment.";
  }
}
