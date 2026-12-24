// Headless actions for the Voice widgets. They read Voice's own settings and the keys it keeps in storage.kv.
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { MAIN_AGENT } from "./core/call";
import { changeMessage, MESSAGES_KEY, MESSAGE_TEXT_MAX, newMessageId, unheard, UNHEARD_MAX, updateMessages, type BoxStore } from "./core/messages";
import { READ_LIST_KEY } from "./core/readKept";
import { RECENT_KEY, readRecent } from "./core/recent";
import { messagesWidget } from "./messagesWidget";
import { keepsRecent, readingWidget, recentWidget, voiceWidget } from "./widgets";

export type VoiceActions = {
  "voice.widget.status.v1": { input: Record<string, never>; output: ReturnType<typeof voiceWidget> };
  "voice.widget.recent.v1": { input: Record<string, never>; output: ReturnType<typeof recentWidget> };
  "voice.widget.reading.v1": { input: Record<string, never>; output: ReturnType<typeof readingWidget> };
  "voice.widget.messages.v1": { input: Record<string, never>; output: ReturnType<typeof messagesWidget> };
  "voice.message.v1": { input: { text: string; from?: string }; output: { id: string } };
  "voice.message.send.v1": { input: { text: string }; output: { id: string } };
  "voice.message.heard.v1": { input: { id: string; heard?: boolean }; output: { changed: boolean } };
};

/** How long the widget waits for the Agent to name its bots before it shows "A bot you chose". */
export const BOT_NAMES_MS = 1500;

/** The names of the bots, by id, as the Agent lists them; empty when it cannot say in time. Never rejects. */
async function botNames(ctx: WorkerCtx): Promise<Record<string, string>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), BOT_NAMES_MS); });
    const r = await Promise.race([ctx.invoke<{ bots?: unknown }>("agent.bots.list.v1", { limit: 200, includeDisabled: true }), late]);
    const out: Record<string, string> = {};
    if (r && Array.isArray(r.bots)) {
      for (const b of r.bots as { id?: unknown; title?: unknown }[]) if (typeof b?.id === "string" && typeof b.title === "string" && b.title.trim()) out[b.id] = b.title;
    }
    return out;
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

const wrap = (value: unknown) => (value === undefined ? { present: false } : { present: true, value });
const boxOf = (ctx: WorkerCtx): BoxStore => ({
  get: async (key) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value,
  set: (key, value) => ctx.cap("storage.kv", "set", { key, value }),
  compareExchange: async (key, expected, replacement) => (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement) }))?.swapped === true,
});

/** Who a message is from. Only an agent run may name a bot, and only one that exists; what else it claims to be is shown as Mini. */
async function sender(ctx: WorkerCtx, from: string): Promise<{ botId: string; who: string }> {
  const main = { botId: "", who: "Mini" };
  if (ctx.actor.kind === "external") return { botId: "", who: ctx.actor.name.replace(/\s+/g, " ").trim().slice(0, 60) || "An agent" };
  const name = from.trim().toLowerCase();
  if (ctx.actor.kind !== "agent" || !name) return main;
  const bot = Object.entries(await botNames(ctx)).find(([, title]) => title.trim().toLowerCase() === name);
  return bot ? { botId: bot[0], who: bot[1].trim() } : main;
}

/** The person's own messages: only they leave one in their name or say what they have heard. */
function onlyThePerson(ctx: WorkerCtx): void {
  if (ctx.actor.kind !== "user" || ctx.task) throw Object.assign(new Error("Only the person can do this with their voice messages."), { code: "forbidden" });
}

export default defineWorker<VoiceActions>({
  async "voice.widget.status.v1"(_input, ctx) {
    const r = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: "voice.target" });
    return voiceWidget({ settings: ctx.settings, target: r?.value }, Date.now());
  },

  /** What was said lately, only while the person keeps it; with keeping off nothing is read. The Agent is asked only to name bots. */
  async "voice.widget.recent.v1"(_input, ctx) {
    if (!keepsRecent(ctx.settings)) return recentWidget({ settings: ctx.settings }, Date.now());
    const r = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: RECENT_KEY });
    const names = readRecent(r?.value).some((e) => e.botId) ? await botNames(ctx) : {};
    return recentWidget({ settings: ctx.settings, recent: r?.value, botNames: names }, Date.now());
  },

  async "voice.widget.reading.v1"(_input, ctx) {
    return readingWidget((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: READ_LIST_KEY }))?.value, Date.now());
  },

  /** A bot or an agent leaves the person a message. Nothing is spoken; Voice shows it, and says one came. */
  async "voice.message.v1"(input, ctx) {
    // Apps have notifications for this; here the person hears from the agents working for them.
    if (ctx.actor.kind === "app") throw Object.assign(new Error("Only a bot or an agent can leave a voice message."), { code: "forbidden" });
    const text = typeof input?.text === "string" ? input.text.trim().slice(0, MESSAGE_TEXT_MAX) : "";
    if (!text) throw Object.assign(new Error("A voice message needs some words."), { code: "invalid_input" });
    const from = await sender(ctx, typeof input.from === "string" ? input.from : "");
    const id = newMessageId();
    await updateMessages(boxOf(ctx), (list) => {
      if (list.filter((m) => m.state === "left" && unheard(m)).length >= UNHEARD_MAX) throw Object.assign(new Error(`The person has ${UNHEARD_MAX} messages they have not heard yet. Leave no more until they have.`), { code: "conflict" });
      return [{ id, ...from, text, at: Date.now(), state: "left" }, ...list];
    });
    return { id };
  },

  async "voice.widget.messages.v1"(_input, ctx) {
    return messagesWidget((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: MESSAGES_KEY }))?.value, Date.now());
  },

  /** The person leaves a typed message for the main Agent. The Voice session takes it from the list, as it does a spoken one (session/messenger.ts). */
  async "voice.message.send.v1"(input, ctx) {
    onlyThePerson(ctx);
    const text = typeof input?.text === "string" ? input.text.trim().slice(0, MESSAGE_TEXT_MAX) : "";
    if (!text) throw Object.assign(new Error("Write a few words first."), { code: "invalid_input" });
    const id = newMessageId();
    await updateMessages(boxOf(ctx), (list) => [{ id, botId: MAIN_AGENT.id, who: MAIN_AGENT.title, text, at: Date.now(), state: "waiting" }, ...list]);
    return { id };
  },

  async "voice.message.heard.v1"(input, ctx) {
    onlyThePerson(ctx);
    const id = typeof input?.id === "string" ? input.id : "";
    if (!id) throw Object.assign(new Error("id must be the id of a voice message."), { code: "invalid_input" });
    const heard = input.heard !== false;
    return { changed: await changeMessage(boxOf(ctx), id, (m) => (heard ? unheard(m) : !!m.heard), (m) => ({ ...m, heard })) };
  },
});
