// The Agent's widget actions on their own: a second, small worker (manifest `entry.widgetWorker`, docs/CONTRACT.md § 3.7). A worker
// call loads its whole file before it runs, and the 1.1 MB of worker.ts cost more than a widget's read does, several times a minute.
// worker.ts has these too, for a host that does not know the field. Import nothing here that a widget does not need.
import type { WorkerCtx } from "@mini/sdk/worker";
import { botIconFor, type WidgetAvatar } from "@mini/types";
import { readBotRuntime } from "./core/bot-engine";
import { clampBotIdentity } from "./core/bot-limits";
import { looksOf } from "./core/bot-looks";
import { isWaiting, readBotUpdates } from "./core/bot-updates";
import type { RemoteCommand } from "./core/control";
import { AgentStore, K } from "./core/store";
import type { Conversation, ConversationSummary, KvStore, Run } from "./core/types";
import { avatarOfLook, botsWidget, LIVE_READS, needsYouWidget, runsWidget, type AvatarLookup, type BroughtRow, type LiveRun } from "./core/widgets";
import { createWorkerPlatform } from "./platform/worker";

/** The "Agent runs" widget from the store: the list, and for the few runs that are going what each is on and whether it was asked to pause. */
export async function runsNow(input: { limit?: number } | undefined, ctx: WorkerCtx) {
  const kv = createWorkerPlatform(ctx).store, store = new AgentStore(kv);
  const runs = await store.listRuns();
  if (!runs.length) return runsWidget(runs, input, Date.now());
  const wantedBots = new Set<string>();
  for (const r of runs) wantedBots.add(r.conversationId);
  const running = runs.filter((r) => r.status === "running").slice(0, LIVE_READS);
  const loadLive = async (): Promise<[string, LiveRun][]> => {
    if (!running.length) return [];
    const keys: string[] = [];
    for (const r of running) keys.push(K.run(r.id), K.ctl(r.id));
    const batched = kv.getMany ? await kv.getMany(keys).catch(() => undefined) : undefined;
    if (batched && batched.length === keys.length) {
      return running.map((r, i) => {
        const rawRun = batched[i * 2];
        const run = rawRun && typeof rawRun === "object" && !("deleted" in (rawRun as Record<string, unknown>)) ? (rawRun as Run) : undefined;
        const ctl = batched[i * 2 + 1] as RemoteCommand | undefined;
        return [r.id, { run, asked: ctl?.cmd }];
      });
    }
    return Promise.all(running.map(async (r): Promise<[string, LiveRun]> => {
      const [run, ctl] = await Promise.all([store.getRun(r.id, { readOnly: true }), kv.get<RemoteCommand>(K.ctl(r.id))]);
      return [r.id, { run, asked: ctl?.cmd }];
    }));
  };
  const [faces, live] = await Promise.all([botAvatars(kv, wantedBots), loadLive()]);
  return runsWidget(runs, input, Date.now(), faces, new Map(live));
}

/**
 * Chat id to the bot's avatar (archived bots included so their runs keep their face).
 * Reads `botIdentity.look` straight from the compact `conversations` summary index without pulling DLQ
 * or megabyte-scale `conv:` transcripts; only falls back to `conv:` for legacy summaries lacking `botIdentity`.
 */
async function botAvatars(kv: KvStore, wantedIds?: ReadonlySet<string>, preloaded?: readonly ConversationSummary[]): Promise<AvatarLookup> {
  if (wantedIds && wantedIds.size === 0) return () => undefined;
  const store = new AgentStore(kv);
  const convs = preloaded ?? await store.listConversations();
  const faces = new Map<string, WidgetAvatar>();
  const legacyIds: string[] = [];
  // As the bots list has it (bot-engine.ts `botRuntimeOf`): with no icon of its own, the one for what the bot is for.
  const toWidgetAvatar = (c: { id: string; title: string; botRole?: string; botIdentity?: Conversation["botIdentity"] }) => {
    const identity = clampBotIdentity(c.botIdentity), own = identity?.look;
    const icon = own?.icon ?? botIconFor({ seed: own?.seed, title: c.title, role: c.botRole, tagline: identity?.tagline });
    return avatarOfLook({ ...own, seed: own?.seed ?? c.id, ...(icon ? { icon } : {}) } as Parameters<typeof avatarOfLook>[0], c.id);
  };
  for (const s of convs) {
    if (!s.bot || (wantedIds && !wantedIds.has(s.id))) continue;
    if (s.botIdentity !== undefined) {
      const face = toWidgetAvatar(s);
      if (face) faces.set(s.id, face);
    } else {
      legacyIds.push(s.id);
    }
  }
  if (legacyIds.length > 0) {
    const keys = legacyIds.map((id) => K.conv(id));
    const batched = kv.getMany ? await kv.getMany(keys).catch(() => undefined) : undefined;
    const rawList = batched && batched.length === keys.length && batched.some((v) => v && typeof v === "object")
      ? batched
      : await Promise.all(legacyIds.map((id) => store.getConversation(id)));
    for (let i = 0; i < legacyIds.length; i++) {
      const c = rawList[i] as Conversation | undefined;
      if (!c?.bot) continue;
      const face = toWidgetAvatar(c);
      if (face) faces.set(c.id, face);
    }
  }
  return (id) => faces.get(id);
}

/** What the bots their person started have found and still wait with. */
async function broughtNow(store: AgentStore, preloaded?: readonly ConversationSummary[]): Promise<BroughtRow[]> {
  const now = Date.now();
  const convs = preloaded ?? await store.listConversations();
  const bots = convs.filter((b) => b.bot && !b.archived && looksOf(b.botLooks));
  if (!bots.length) return [];
  return (await Promise.all(bots.map(async (b) => (await readBotUpdates(store.kv, b.id).catch(() => [])).filter((u) => isWaiting(u, now)).map((u) => ({ botId: b.id, bot: b.title, id: u.id, title: u.title, at: u.showAt }))))).flat();
}

export default {
  async "agent.widget.runs.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    return runsNow(input, ctx);
  },

  async "agent.widget.needs.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const kv = createWorkerPlatform(ctx).store, store = new AgentStore(kv);
    const [allRuns, convs] = await Promise.all([store.listRuns(), store.listConversations()]);
    const waiting = allRuns.filter((r) => r.status === "waiting").slice(0, 20);
    const wantedBots = new Set<string>();
    for (const r of waiting) wantedBots.add(r.conversationId);
    const loadWaitingRuns = async (): Promise<Run[]> => {
      if (!waiting.length) return [];
      const keys = waiting.map((r) => K.run(r.id));
      const batched = kv.getMany ? await kv.getMany(keys).catch(() => undefined) : undefined;
      if (batched && batched.length === keys.length) {
        const out: Run[] = [];
        for (const v of batched) {
          if (v && typeof v === "object" && !("deleted" in (v as Record<string, unknown>))) out.push(v as Run);
        }
        return out;
      }
      return (await Promise.all(waiting.map((r) => store.getRun(r.id, { readOnly: true })))).filter((r): r is NonNullable<typeof r> => !!r);
    };
    const [runs, faces, brought] = await Promise.all([loadWaitingRuns(), botAvatars(kv, wantedBots, convs), broughtNow(store, convs)]);
    return needsYouWidget(runs, input, Date.now(), faces, brought);
  },

  /** The Bots widget: every bot, archived ones last, those that need a look first. */
  async "agent.widget.bots.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    return botsWidget(await readBotRuntime(createWorkerPlatform(ctx).store, { includeDisabled: true }), input);
  },
};
