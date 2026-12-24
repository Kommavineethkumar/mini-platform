// Check another model on a chat before moving to it (run-health design, section 10b): the person's last messages are run
// again on the setting the chat has now and on the one they are thinking of, side by side, and nothing is changed.
//
// Both sides are run afresh, on the chat as it stood before each message, so the comparison is like for like. They run in the
// Bot Test Bench's sandbox (core/bot-test.ts): storage is copy-on-write, every action with a side effect is only simulated,
// memory is off, and nothing is asked or shown in the chat. An outside agent (Claude Code, Codex, Pi) does its own work with
// its own tools, which no sandbox here can hold back, so a check with one is refused.
import { sandboxPlatform, SandboxKv } from "./bot-test";
import { CHECK_LIMITS, type CheckSide, estimateRuns, runSide } from "./check-side";
import { usageCost, type PriceTable } from "./pricing";
import { loadEngine } from "./session";
import { K, TERMINAL } from "./store";
import { modelKey, parseModelKey } from "./tools";
import type { AgentPlatform, ContextAttachment, Conversation, ModelInfo, Run, RunOptions, Thinking } from "./types";

export { CHECK_LIMITS, type CheckSide, type CheckVerdict, verdictOf } from "./check-side";

export interface ChatSetting {
  /** `provider::id`. */
  model: string;
  thinking: Thinking;
}

export interface CheckMessage {
  itemId: string;
  text: string;
  run: Run;
}
export type NoCheck = "bot" | "no_messages" | "changes_files" | "local_agent";

/**
 * Whether a finished run wrote files or ran commands: a replay of what came next would read files the check never changed. An
 * outside agent's own steps carry no risk, so its kind of tool says it.
 */
export function changedFiles(run: Pick<Run, "steps" | "changeSet" | "bgTasks">): boolean {
  if (run.bgTasks?.length || (run.steps ?? []).some((s) => s.kind === "agent" && /^local_agent\.(?:edit|delete|move|execute)$/.test(s.action ?? ""))) return true;
  return run.changeSet !== undefined || (run.steps ?? []).some((s) => s.status === "ok" && s.risk !== undefined && s.risk !== "read" && /^(?:files|editor|terminal|git|execution)\./.test(s.action ?? ""));
}

/**
 * The messages a check runs again, newest last: the person's latest ones with a finished run of their own. A command or a
 * skill is left out (its text is read again as it is today), and so is a message whose run is gone.
 */
export function checkMessages(conv: Pick<Conversation, "items" | "bot" | "mailOf" | "workOf">, runs: Readonly<Record<string, Run | undefined>>, count: number = CHECK_LIMITS.default): { ok: true; messages: CheckMessage[] } | { ok: false; reason: NoCheck } {
  // A mail or task chat is a bot's work under its owner's rules, wherever it shows.
  if (conv.bot || conv.mailOf || conv.workOf) return { ok: false, reason: "bot" };
  const messages: CheckMessage[] = [];
  const most = Math.max(1, Math.min(CHECK_LIMITS.max, Math.floor(count)));
  for (let i = conv.items.length - 1; i > 0 && messages.length < most; i--) {
    const item = conv.items[i], before = conv.items[i - 1];
    if (item?.kind !== "run" || before?.kind !== "user") continue;
    const run = runs[item.runId];
    if (!run || !TERMINAL.has(run.status) || run.dryRun || before.text.trimStart().startsWith("/")) continue;
    if (changedFiles(run)) return { ok: false, reason: "changes_files" };
    messages.unshift({ itemId: before.id, text: before.text, run });
  }
  return messages.length ? { ok: true, messages } : { ok: false, reason: "no_messages" };
}

/** Why these two settings cannot be checked against each other, if so. */
export function settingRefusal(models: readonly ModelInfo[], ...settings: ChatSetting[]): NoCheck | undefined {
  return settings.some((s) => models.find((m) => modelKey(m) === s.model)?.providerKind === "local_agent") ? "local_agent" : undefined;
}

/** What the check may cost, from the tokens these messages used when they were first sent. Both sides are paid for. */
export function estimateCheck(messages: readonly CheckMessage[], now: ChatSetting, next: ChatSetting, prices: PriceTable): { usd: number; estimated: boolean } {
  return estimateRuns(messages.flatMap(({ run }) => [now, next].map((s) => ({ model: s.model, tokens: run.tokens }))), prices);
}

export interface ChatTestInput {
  /** The chat as it stood before the message (`rewindTo`). */
  conv: Conversation;
  text: string;
  attachments: ContextAttachment[];
  setting: ChatSetting;
  prices: PriceTable;
  contextWindow?: number;
}

/**
 * Run one message on one setting in the sandbox. A run that fails or takes longer than `sideMs` is a result, not an error; only
 * the caller's own Stop throws.
 */
export async function runChatSandboxTest(p: AgentPlatform, i: ChatTestInput, base: RunOptions, signal?: AbortSignal, sideMs: number = CHECK_LIMITS.sideMs): Promise<CheckSide> {
  const kv = new SandboxKv(p.store);
  // The message alone: a goal would drive more turns, and a plan or checklist from later in the chat is not of this moment.
  const { goal: _g, activePlan: _p, todo: _t, executionOwner: _o, ...chat } = JSON.parse(JSON.stringify(i.conv)) as Conversation;
  await kv.set(K.conv(chat.id), chat);
  await kv.delete(K.lock(chat.id));
  const { provider, model } = parseModelKey(i.setting.model);
  const { hooks: _h, control: _c, parent: _r, activePlan: _a, fallbackModel: _f, liveBoard: _b, onStainKept: _s, ...rest } = base;
  const options: RunOptions = {
    ...rest,
    provider, model, thinking: i.setting.thinking, contextWindow: i.contextWindow,
    dryRun: true, ephemeral: true, memory: false, rememberTasks: false, suggestSkills: false, typed: false, asked: false,
  };
  return runSide(p, async (stop) => {
    const { run } = await (await loadEngine()).runTurn(sandboxPlatform(p, kv), { text: i.text, attachments: i.attachments, conversationId: chat.id, mustExist: true, options, signal: stop });
    return { run, conv: chat as Conversation, usd: usageCost(model, run.tokens, i.prices).usd };
  }, signal, sideMs);
}
