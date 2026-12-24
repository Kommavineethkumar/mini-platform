// The Agent's widget actions on their own: a second, small worker (manifest `entry.widgetWorker`, docs/CONTRACT.md § 3.7). A worker
// call loads its whole file before it runs, and the 1.1 MB of worker.ts cost more than a widget's read does, several times a minute.
// worker.ts has these too, for a host that does not know the field. Import nothing here that a widget does not need.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { WidgetAvatar } from "@mini/types";
import { readBotRuntime } from "./core/bot-engine";
import { looksOf } from "./core/bot-looks";
import { isWaiting, readBotUpdates } from "./core/bot-updates";
import type { RemoteCommand } from "./core/control";
import { AgentStore, K } from "./core/store";
import type { KvStore } from "./core/types";
import { avatarOfLook, botsWidget, LIVE_READS, needsYouWidget, runsWidget, type AvatarLookup, type BroughtRow, type LiveRun } from "./core/widgets";
import { createWorkerPlatform } from "./platform/worker";

/** The "Agent runs" widget from the store: the list, and for the few runs that are going what each is on and whether it was asked to pause. */
export async function runsNow(input: { limit?: number } | undefined, ctx: WorkerCtx) {
  const kv = createWorkerPlatform(ctx).store, store = new AgentStore(kv);
  const [runs, faces] = await Promise.all([store.listRuns(), botAvatars(kv)]);
  const live = await Promise.all(runs.filter((r) => r.status === "running").slice(0, LIVE_READS).map(async (r): Promise<[string, LiveRun]> => {
    const [run, ctl] = await Promise.all([store.getRun(r.id, { readOnly: true }), kv.get<RemoteCommand>(K.ctl(r.id))]);
    return [r.id, { run, asked: ctl?.cmd }];
  }));
  return runsWidget(runs, input, Date.now(), faces, new Map(live));
}

/** Chat id to the bot's avatar, from one read of the bots (archived ones too: their runs keep their face). */
async function botAvatars(kv: KvStore): Promise<AvatarLookup> {
  const faces = new Map<string, WidgetAvatar>();
  for (const b of await readBotRuntime(kv, { includeDisabled: true })) {
    const face = avatarOfLook(b.look, b.id);
    if (face) faces.set(b.id, face);
  }
  return (id) => faces.get(id);
}

/** What the bots their person started have found and still wait with. */
async function broughtNow(store: AgentStore): Promise<BroughtRow[]> {
  const now = Date.now();
  const bots = (await store.listConversations()).filter((b) => b.bot && !b.archived && looksOf(b.botLooks));
  return (await Promise.all(bots.map(async (b) => (await readBotUpdates(store.kv, b.id).catch(() => [])).filter((u) => isWaiting(u, now)).map((u) => ({ botId: b.id, bot: b.title, id: u.id, title: u.title, at: u.showAt }))))).flat();
}

export default {
  async "agent.widget.runs.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    return runsNow(input, ctx);
  },

  async "agent.widget.needs.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    const store = new AgentStore(createWorkerPlatform(ctx).store);
    const waiting = (await store.listRuns()).filter((r) => r.status === "waiting").slice(0, 20);
    const runs = (await Promise.all(waiting.map((r) => store.getRun(r.id)))).filter((r): r is NonNullable<typeof r> => !!r);
    return needsYouWidget(runs, input, Date.now(), await botAvatars(store.kv), await broughtNow(store));
  },

  /** The Bots widget: every bot, archived ones last, those that need a look first. */
  async "agent.widget.bots.v1"(input: { limit?: number }, ctx: WorkerCtx) {
    return botsWidget(await readBotRuntime(createWorkerPlatform(ctx).store, { includeDisabled: true }), input);
  },
};
