// What Bot Studio 2.0 does beyond the controller's bot actions: the fleet's runtime state, packs in and out, sandbox
// test runs, the working memory a person may edit, saved test cases and the run ledger. Everything here goes through the
// controller's public store, SDK handle and init info, so the controller itself stays as it is.
import { readBotRuntime, type BotRuntimeState } from "../../core/bot-engine";
import { type BotVersion, readBotHistory } from "../../core/bot-history";
import { findBotRunEntry, listBotRunLedger, readBotRunPayload, rollupBotHealth } from "../../core/bot-ledger";
import { BotImportError, writeBotImport } from "../../core/bot-import";
import { BOT_LIMITS } from "../../core/bot-limits";
import { BOT_IMPORT_FIELDS, BOT_PACK_SCHEMA, MAX_BOT_TEST_CASES, duplicateBotPack, exportBotPack, importBotPack, slugifyBotTitle, type BotImportPlanEntry, type BotImportResult } from "../../core/bot-pack";
import { deleteBotMemoryEntry, patchBotMemoryObject, readBotMemoryDoc, setBotMemoryEntry } from "../../core/bot-state";
import type { SideSetup } from "../../core/bot-check";
import { runBotSandboxTest } from "../../core/bot-test";
import { outsideAgentOf } from "../../core/rehearsal";
import { stricterMode } from "../../core/guard";
import type { RunStamp } from "../../core/run-health";
import { readStamps } from "../../core/run-health-strip";
import { readSettings } from "../../core/settings";
import { parseModelKey } from "../../core/tools";
import type { AgentPlatform, BotHealth, BotMemoryDoc, BotMemoryEntry, BotPackV2, BotRunEntry, BotTestCase, BotTestInput, BotTestOutput, BotTrigger, Conversation, ModelInfo } from "../../core/types";
import { windowFor } from "../../platform/common";
import { createUiPlatform } from "../../platform/ui";
import type { Controller, UiState } from "../controller";
import { type BotDraft, archetypeSpec, draftCreate, freeTitle } from "./draft";

export type { BotImportPlanEntry, BotImportResult, BotRuntimeState };
export { BotImportError };

/** The largest pack the Studio reads, and the largest value one memory key holds (the worker's own limits). */
export const MAX_PACK_BYTES = 512 * 1024;
export const MAX_MEMORY_VALUE_BYTES = 16 * 1024;
/** A sandbox test stops a little before two minutes, so it can still say what it saw. */
export const BOT_TEST_LIMIT_MS = 110_000;

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error:\s*/, "");
/** Why a Studio save failed, in words. A bot whose record a run is holding says so, and where the hold is released. */
export const saveErrorText = (e: unknown, name: string) => {
  const m = errText(e);
  return /active or interrupted run/i.test(m) ? `${name} is busy right now. Save again when it is idle (or release its hold under Activity).` : m;
};
const bytes = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v) ?? "").byteLength;
const newId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
const packId = (prefix: string) => (prefix === "bot" ? `bot_${globalThis.crypto.randomUUID()}` : newId(prefix));

// ---------------------------------------------------------------- platform

const platforms = new WeakMap<Controller, AgentPlatform>();

/** A platform of the view's own for sandbox runs: it shows nothing and never lets a run go past its token budget. */
export function studioPlatform(c: Controller): AgentPlatform {
  let p = platforms.get(c);
  if (!p) {
    p = createUiPlatform({ mini: c.mini, token: c.init.token, hostUrl: c.init.hostUrl, onEvent: () => undefined, onBudget: async () => "stop" });
    platforms.set(c, p);
  }
  return p;
}

/** The chat list as stored now, after something here made or changed a bot. */
async function refreshList(c: Controller): Promise<void> {
  const convs = await c.store.listConversations().catch(() => undefined);
  if (convs) c.set({ convs });
}

/** The open chat's copy of fields this module just stored. */
function patchOpen(c: Controller, id: string, patch: Partial<Conversation>): void {
  if (c.state.conv?.id === id) c.set({ conv: { ...c.state.conv, ...patch } });
}

/** Every bot's stored record (a bot's mail and task chats included: they are bots' chats too). */
export const loadBots = async (c: Controller): Promise<Conversation[]> => {
  const list = (await c.store.listConversations()).filter((x) => x.bot);
  return (await Promise.all(list.map((x) => c.store.getConversation(x.id).catch(() => undefined)))).filter((x): x is Conversation => !!x?.bot);
};

// ---------------------------------------------------------------- fleet

/** One bot on the fleet page: its runtime state, and its triggers, so the page can say when it runs next. */
export interface FleetBot extends BotRuntimeState { triggers: BotTrigger[] }

/**
 * Every bot that is not archived, as the fleet sees it: circuit, paused, open dead letters, triggers switched on, and
 * the triggers themselves (the "Next run" column reads its schedules from them). A record that cannot be read has none.
 */
export async function loadFleet(c: Controller): Promise<FleetBot[]> {
  const [list, bots] = await Promise.all([readBotRuntime(c.store.kv), loadBots(c).catch(() => [] as Conversation[])]);
  const triggers = new Map(bots.map((b) => [b.id, b.botTriggers ?? []]));
  return list.map((b) => ({ ...b, triggers: triggers.get(b.id) ?? [] }));
}

// ---------------------------------------------------------------- packs

/** A pack's plan without importing it: what it would make or change, and the action scopes each bot would gain. */
export async function previewBotImport(c: Controller, pack: unknown): Promise<BotImportResult> {
  if (pack === undefined || pack === null || (typeof pack === "string" && !pack.trim())) return { ok: false, errors: ["Paste a .bot.json pack, or choose a file."] };
  if (bytes(pack) > MAX_PACK_BYTES) return { ok: false, errors: [`The pack must be at most ${MAX_PACK_BYTES / 1024} KB.`] };
  return importBotPack(pack, { existing: await loadBots(c), newId: packId });
}

export interface AppliedImport { imported: number; created: string[]; updated: string[]; seeded: string[]; warnings: string[] }

/**
 * Import a previewed pack: new bots are made, bots matched by title take the pack's settings. Starter memory only goes
 * into a bot that has none, so an import never overwrites what a bot learned.
 */
export async function applyBotImport(c: Controller, result: Extract<BotImportResult, { ok: true }>): Promise<AppliedImport> {
  const kv = c.store.kv;
  const out: AppliedImport = { imported: 0, created: [], updated: [], seeded: [], warnings: [...result.warnings] };
  // every bot of the pack or none: a bot that cannot be written (it is running, storage refused) undoes the ones before it
  const written = await writeBotImport({
    create: (conv) => c.store.saveConversation(conv),
    update: (id, fn) => c.store.withBotLock(id, () => c.store.modifyConversation(id, (cur) => (fn(cur) ? undefined : false)), true),
    remove: (id) => c.store.deleteConversation(id),
  }, result).catch(async (e: unknown) => {
    // bots the undo could not put back are in storage: the list shows them
    if (e instanceof BotImportError && e.left.length) await refreshList(c).catch(() => undefined);
    throw e;
  });
  out.created = written.created;
  out.updated = written.updated;
  out.imported = written.created.length + written.updated.length;
  const open = c.state.conv;
  if (open && written.updated.includes(open.id)) {
    const stored = await c.store.getConversation(open.id).catch(() => undefined);
    if (stored && c.state.conv?.id === open.id) c.set({ conv: { ...c.state.conv, ...Object.fromEntries(BOT_IMPORT_FIELDS.map((k) => [k, stored[k]])), title: stored.title } as Conversation });
  }
  for (const [botId, state] of Object.entries(result.starterStates)) {
    const doc = await readBotMemoryDoc(kv, botId);
    if (Object.keys(doc.keys).length) continue;
    await c.store.withBotLock(botId, () => patchBotMemoryObject(kv, botId, state), true).then(() => out.seeded.push(botId), () => undefined);
  }
  await refreshList(c);
  return out;
}

/** A ready-made bot could not be made because a bot already has its name; the person chooses what happens next. */
export class BotNameTaken extends Error {
  constructor(readonly title: string, readonly botId: string) {
    super(`A bot named "${title}" already exists.`);
    this.name = "BotNameTaken";
  }
}

/**
 * Make the bot a create-flow draft describes, open its chat and return its id. A draft from a ready-made bot goes in
 * as a one-bot pack, so its triggers, test cases and starter memory come with it; it is matched by the name the
 * person sees, never by the template it started from. When another bot has that name nothing is changed and
 * `BotNameTaken` is thrown, unless `taken` says what to do: "replace" gives that bot the draft's settings, "both"
 * makes a new bot under the first free name.
 */
export async function createBotFromDraft(c: Controller, d: BotDraft, taken?: "replace" | "both"): Promise<string> {
  const spec = archetypeSpec(d);
  if (!spec) {
    const x = draftCreate(d);
    return c.createBot(x.name, x.role, x.instructions, x.extras);
  }
  const plan = async (title: string) => {
    const result = await previewBotImport(c, { schema: BOT_PACK_SCHEMA, exportedAt: Date.now(), bots: [{ ...spec, title, slug: slugifyBotTitle(title) }] });
    if (!result.ok) throw new Error(result.errors.join(" "));
    const entry = result.plan[0];
    if (!entry) throw new Error("That template could not be read.");
    return { result, entry };
  };
  let next = await plan(spec.title);
  if (next.entry.action === "update" && taken !== "replace") {
    const bots = await loadBots(c);
    if (taken !== "both") throw new BotNameTaken(bots.find((b) => b.id === next.entry.botId)?.title ?? spec.title, next.entry.botId);
    next = await plan(freeTitle(spec.title, bots.map((b) => b.title)));
    if (next.entry.action !== "create") throw new Error("Could not find a free name. Rename the bot and try again.");
  }
  await applyBotImport(c, next.result);
  await c.open(next.entry.botId);
  return next.entry.botId;
}

/**
 * A second bot like this one, under a name of its own: the same settings, test cases and face (its picture too), an
 * empty chat and no memory. Its triggers come switched off, so nothing fires twice. Returns the new bot's id.
 */
export async function duplicateBot(c: Controller, id: string): Promise<string> {
  const conv = await c.store.getConversation(id).catch(() => undefined);
  if (!conv?.bot) throw new Error("Only a bot can be duplicated.");
  const result = await previewBotImport(c, duplicateBotPack(conv, (await loadBots(c)).map((b) => b.title), packId));
  if (!result.ok) throw new Error(result.errors.join(" "));
  const entry = result.plan[0];
  if (entry?.action !== "create") throw new Error("Could not name the copy. Rename the bot and try again.");
  await applyBotImport(c, result);
  // The copy is made; a picture that cannot be copied leaves it with the same artwork instead.
  if (conv.botIdentity?.look?.picture) await c.copyBotPicture(id, entry.botId).catch(() => false);
  return entry.botId;
}

/** Bots as a portable `mini.bot-pack/v2` pack. `includeState` adds each bot's working memory as its starter state. */
export async function exportBots(c: Controller, ids: readonly string[], o: { includeTests?: boolean; includeState?: boolean } = {}): Promise<BotPackV2> {
  const bots = (await Promise.all([...new Set(ids)].map((id) => c.store.getConversation(id).catch(() => undefined)))).filter((x): x is Conversation => !!x?.bot);
  if (!bots.length) throw new Error("Pick at least one bot to export.");
  let states: Record<string, Record<string, unknown>> | undefined;
  if (o.includeState) {
    states = {};
    for (const b of bots) {
      const doc = await readBotMemoryDoc(c.store.kv, b.id);
      const flat = Object.fromEntries(Object.entries(doc.keys).map(([k, e]) => [k, e.value]));
      if (Object.keys(flat).length && bytes(flat) <= 4096) states[b.id] = flat;
    }
  }
  return exportBotPack(bots, { ...(states ? { states } : {}), includeTests: o.includeTests !== false });
}

/** A pack's file name: the bot's own for one bot, the workspace's for several. */
export function packFileName(pack: BotPackV2): string {
  return `${pack.bots.length === 1 ? pack.bots[0]!.slug : "bots"}.bot.json`;
}

/** Hand a pack to the browser as a file. False where the frame cannot download. */
export function downloadPack(pack: BotPackV2): boolean {
  try {
    const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = packFileName(pack);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- sandbox test bench

/** The model a sandbox test of this bot starts on: its check-in model, its own, else the one the person works with. */
const testModelKey = (s: Pick<UiState, "model">, conv: Pick<Conversation, "botTriageModel" | "botModel">): string | undefined =>
  conv.botTriageModel || conv.botModel || s.model || undefined;

/** The outside agent a test of this bot would start, which it cannot (core/rehearsal.ts); undefined when it can be tested. */
export const untestable = (s: Pick<UiState, "model" | "models">, conv: Conversation): ModelInfo | undefined => outsideAgentOf(s.models ?? [], testModelKey(s, conv));

/** The view's settings for a sandbox run of this bot. Its own mode, never looser than the mode the person works in. */
export function sandboxSetup(c: Controller, bot: Conversation, asked?: string): SideSetup {
  const s = c.state;
  const cfg = readSettings(c.mini.settings);
  const startModel = asked || testModelKey(s, bot) || cfg.model || undefined;
  const mainModel = bot.botModel ?? (s.model || cfg.model || undefined);
  const { provider, model } = parseModelKey(startModel);
  const stepCap = bot.botMaxSteps ? Math.max(1, Math.min(200, Math.floor(bot.botMaxSteps))) : Math.min(100, cfg.maxSteps);
  const fallbackModel = bot.botFallbackModel?.trim().slice(0, BOT_LIMITS.model) || s.fallbackModel || cfg.fallbackModel || undefined;
  return {
    startModel, mainModel,
    options: {
      mode: stricterMode(s.mode, bot.botMode ?? "read"),
      provider,
      model,
      primaryModel: mainModel,
      research: false,
      maxSteps: stepCap,
      thinking: bot.botThinking ?? s.thinking,
      contextWindow: windowFor(s.models, provider, model),
      tokenBudget: typeof bot.botTokenBudget === "number" ? bot.botTokenBudget : cfg.tokenBudget,
      costBudgetUsd: cfg.costBudgetUsd, modelPrices: cfg.modelPrices,
      autoCompact: cfg.autoCompact,
      memoryConfig: cfg.memoryConfig,
      context: { workspace: c.mini.context?.workspace, project: c.mini.context?.project, org: c.mini.context?.org },
      origin: "worker",
      ...(fallbackModel ? { fallbackModel } : {}),
    },
  };
}

/**
 * Run a bot once in the sandbox with the view's settings: nothing it writes leaves the sandbox, and nothing it would
 * send is sent. The bot's own mode, never looser than the mode the person works in.
 */
export async function runSandbox(c: Controller, conv: Conversation, input: Omit<BotTestInput, "botId">, signal?: AbortSignal): Promise<BotTestOutput> {
  const fresh = (await c.store.getConversation(conv.id).catch(() => undefined)) ?? conv;
  if (!fresh.bot) throw new Error("That bot does not exist.");
  const baseOpts = sandboxSetup(c, fresh, input.model?.trim()).options;
  const ac = new AbortController();
  const stop = () => ac.abort();
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted) ac.abort();
  const timer = setTimeout(stop, BOT_TEST_LIMIT_MS);
  try {
    return await runBotSandboxTest(studioPlatform(c), fresh, { ...input, botId: fresh.id }, baseOpts, ac.signal);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

/** Store a bot's test cases (at most 20) under its claim, and in the open chat's copy. */
export async function saveBotTestCases(c: Controller, botId: string, cases: BotTestCase[], reviewed: readonly BotTestCase[]): Promise<BotTestCase[]> {
  const next = cases.slice(0, MAX_BOT_TEST_CASES);
  await c.store.withBotLock(botId, async () => {
    const current = await c.store.getConversation(botId);
    if (!current?.bot) throw new Error("This bot is no longer available.");
    if (JSON.stringify(current.botTestCases ?? []) !== JSON.stringify(reviewed)) {
      throw new Error("The saved test cases changed. Reopen Test Bench and review them before making this change.");
    }
    if (!await c.store.updateConversation(botId, { botTestCases: next.length ? next : undefined })) {
      throw new Error("This bot is no longer available.");
    }
  }, true);
  patchOpen(c, botId, { botTestCases: next.length ? next : undefined });
  await refreshList(c);
  return next;
}

/** A test case from what the bench holds now. Its id is kept when it replaces one of the same label. */
export function testCaseOf(label: string, input: Omit<BotTestInput, "botId">, expect: BotTestCase["expect"], existing: readonly BotTestCase[] = []): BotTestCase {
  const name = label.trim().slice(0, 120);
  const was = existing.find((t) => t.label === name);
  const payload = typeof input.payload === "string" ? (input.payload.trim() ? (JSON.parse(input.payload) as Record<string, unknown>) : undefined) : input.payload;
  return {
    id: was?.id ?? newId("case"),
    label: name,
    ...(input.triggerId ? { triggerId: input.triggerId } : {}),
    ...(input.kind ? { kind: input.kind } : {}),
    ...(input.event?.trim() ? { event: input.event.trim().slice(0, 120) } : {}),
    ...(input.prompt?.trim() ? { prompt: input.prompt.trim().slice(0, BOT_LIMITS.triggerPrompt) } : {}),
    ...(payload ? { payload } : {}),
    ...(expect && Object.keys(expect).length ? { expect } : {}),
  };
}

// ---------------------------------------------------------------- working memory

const assertIdle = (c: Controller, botId: string) => {
  if (c.state.sessions[botId]?.running) throw new Error("Wait for the bot to finish its run before changing its memory.");
};

export function readBotMemory(c: Controller, botId: string): Promise<BotMemoryDoc> {
  return readBotMemoryDoc(c.store.kv, botId);
}

/** A memory value as typed: JSON when it reads as JSON, otherwise the text itself. */
export function parseMemoryValue(text: string): unknown {
  const t = text.trim();
  if (!t) return "";
  try {
    return JSON.parse(t) as unknown;
  } catch {
    return text;
  }
}

/** Set one key of a bot's working memory (`bot-mem:<id>`). Refused while the bot runs: its run would write over it. */
/**
 * `slot` (Customs, round sixty-three) names which of a key's values the person edits, by the Room it is kept in ("" for the
 * shared one); the value keeps that Room. Without it, the key's newest value, as before.
 */
export async function setBotMemory(c: Controller, botId: string, key: string, value: unknown, kind?: BotMemoryEntry["kind"], slot?: string): Promise<BotMemoryDoc> {
  assertIdle(c, botId);
  const k = key.trim();
  if (!k || k.length > 120) throw new Error("A memory key is 1 to 120 characters.");
  if (value === null || value === undefined) throw new Error("Enter a value, or delete the key.");
  if (bytes(value) > MAX_MEMORY_VALUE_BYTES) throw new Error(`One value holds at most ${MAX_MEMORY_VALUE_BYTES / 1024} KB.`);
  return c.store.withBotLock(botId, () => setBotMemoryEntry(c.store.kv, botId, k, value, { ...(kind ? { kind } : {}), ...(slot !== undefined ? { slot } : {}) }), true);
}

/** Delete a key, or with `slot` only its value kept in that Room ("" the shared one); `expectedEntry` is what was shown. */
export async function deleteBotMemory(c: Controller, botId: string, key: string, expectedEntry: string, slot?: string): Promise<BotMemoryDoc> {
  assertIdle(c, botId);
  await c.store.withBotLock(botId, () => deleteBotMemoryEntry(c.store.kv, botId, key, undefined, expectedEntry, slot !== undefined ? { slot } : {}), true);
  return readBotMemory(c, botId);
}

// ---------------------------------------------------------------- run ledger

export interface BotLedger { entries: BotRunEntry[]; health: BotHealth; stamps: ReadonlyMap<string, RunStamp>; versions: readonly BotVersion[] }

/** A bot's run ledger, newest first (dry runs included), its health rolled up from it, and the stamps and versions that say which version ran each run. */
export async function loadBotLedger(c: Controller, conv: Pick<Conversation, "id" | "botHealth">, limit = 50): Promise<BotLedger> {
  const all = await listBotRunLedger(c.store.kv, conv.id, { limit: 200, includeDryRun: true });
  // The stamps are only read while Run health is on (an older controller that cannot say counts as on).
  const [stamps, versions] = await Promise.all([
    c.healthOn?.() === false ? new Map<string, RunStamp>() : readStamps(c.store.kv, all.map((e) => e.runId)),
    readBotHistory(c.store.kv, conv.id).catch(() => [] as BotVersion[]),
  ]);
  return { entries: all.slice(0, limit), health: rollupBotHealth(conv.botHealth, all.filter((e) => !e.dryRun)), stamps, versions };
}

/** What a past run was fired with, to put on the Test Bench: its trigger or event, its exact payload when kept, its prompt. */
export async function ledgerTestInput(c: Controller, conv: Conversation, runId: string): Promise<{ input: Omit<BotTestInput, "botId">; exact: boolean }> {
  const entry = await findBotRunEntry(c.store.kv, conv.id, runId);
  if (!entry) throw new Error("That run is not in the bot's ledger.");
  const payload = entry.payloadRef ? await readBotRunPayload(c.store.kv, entry.runId) : undefined;
  const hasTrigger = !!entry.triggerId && !!conv.botTriggers?.some((t) => t.id === entry.triggerId);
  const event = entry.source.startsWith("event:") ? entry.source.slice("event:".length) : undefined;
  const prompt = hasTrigger ? undefined : (await c.store.getRun(entry.runId).catch(() => undefined))?.prompt?.trim();
  return {
    input: {
      ...(hasTrigger ? { triggerId: entry.triggerId } : event ? { event } : {}),
      ...(payload ? { payload } : {}),
      ...(prompt ? { prompt: prompt.slice(0, BOT_LIMITS.triggerPrompt) } : {}),
    },
    exact: !entry.payloadRef || payload !== undefined,
  };
}

/** Fire a past run again, as it was (`agent.bot.replay.v1`). A dry run writes and sends nothing. */
export async function replayBotRun(c: Controller, botId: string, runId: string, dryRun: boolean): Promise<string> {
  const res = await c.mini.invoke("agent.bot.replay.v1", { botId, runId, dryRun });
  if (res.status === "pending") return "Waiting for your OK in Requests to replay it.";
  if (res.status !== "ok") throw new Error(res.error?.message ?? "The run could not be replayed.");
  const out = (res.output ?? {}) as { status?: string; exact?: boolean; reason?: string };
  const how = out.exact === false ? " (its payload is no longer kept, so the trigger's own was used)" : "";
  return `${dryRun ? "Dry-run replay" : "Replay"} ${out.status ? `ended: ${out.status}` : "started"}${how}.`;
}

/** The `agent.bot.trigger.v1` call that fires a trigger, as JSON to copy into a recipe, a webhook or another app. */
export function triggerSnippet(botId: string, t: { id: string; kind: string; eventTopic?: string; filter?: Record<string, string> }): string {
  const sample = t.filter && Object.keys(t.filter).length ? Object.fromEntries(Object.entries(t.filter).map(([k, v]) => [k, v.replace(/\*/g, "")])) : undefined;
  return JSON.stringify({
    action: "agent.bot.trigger.v1",
    input: {
      botId,
      triggerId: t.id,
      ...(t.kind === "event" && t.eventTopic ? { event: t.eventTopic } : {}),
      ...(sample ? { payload: sample } : {}),
      idempotencyKey: "<unique-per-firing>",
    },
  }, null, 2);
}
