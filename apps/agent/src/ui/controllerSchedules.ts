import { readWorkspaceRules, withWorkspaceRules } from "../core/workspace-rules";
import { Scheduler, nextRun, scheduleExpression } from "../core/scheduler";
import { loadFileCommands } from "../core/file-commands";
import { expandSlashTemplate } from "../core/skills";
import { parseGoalCommand } from "../core/templates";
import { createGoal } from "../core/goal";
import { errMessage, loadEngine } from "../core/session";
import { stricterMode } from "../core/launch";
import { parseModelKey } from "../platform/common";
import { scheduleArgsFromHint } from "./bot";
import { looksOf } from "../core/bot-looks";
import { pendingWakes, readBotWakes } from "../core/bot-wakes";
import { readSettings } from "../core/settings";
import { scheduleTriggerOf } from "../core/bot-schedules";
import type { AgentPlatform, RunOptions } from "../core/types";
import type { AgentStore } from "../core/store";
import type { UiState } from "./uiState";
import type { Mini } from "@mini/sdk";
const partId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID()}`;
interface ScheduleHost {
  readonly state: UiState;
  readonly disposed: boolean;
  store: AgentStore;
  mini: Mini;
  platform: AgentPlatform;
  note(text: string): void;
  runOptions(id: string): RunOptions;
  refreshSchedules(): Promise<void>;
  reload(id: string): Promise<unknown>;
}
/**
 * Register every bot's schedules with Mini's host scheduler (the worker's `agent.bot.work.v1 {op: "schedules"}`), with this
 * device's offset from UTC: the host fires them from then on, window or not. Safe to repeat; an old host or a refused grant
 * only says so.
 */
export async function registerBotSchedules(mini: Pick<Mini, "invoke">): Promise<{ ok: boolean; schedules: { id: string; input?: { conversationId?: string; triggerId?: string }; nextAt?: number | null; queued?: number[] }[]; error?: string }> {
  try {
    const r = await mini.invoke("agent.bot.work.v1", { op: "schedules", tzOffsetMinutes: -new Date().getTimezoneOffset() });
    if (r.status !== "ok") return { ok: false, schedules: [], error: r.status === "denied" ? r.error.message : "Registering the bots' schedules waits for your OK in Requests." };
    const out = (r as { output?: { schedules?: unknown; failed?: { error?: string }[] } }).output;
    const schedules = Array.isArray(out?.schedules) ? (out.schedules as never[]) : [];
    // the others are registered; the host said why it did not take these
    if (out?.failed?.length) return { ok: false, schedules, error: `${out.failed.length} of the bots' schedules were not taken: ${out.failed[0]?.error ?? ""}` };
    return { ok: true, schedules };
  } catch (e) {
    return { ok: false, schedules: [], error: errMessage(e) };
  }
}

export async function startControllerScheduler(h: ScheduleHost): Promise<Scheduler | undefined> {
  // Show legacy stored bot triggers as rows (they fire on the host now, registered just below).
  const stored = await h.store.listSchedules();
  const known = new Set(stored.map(s => s.id));
  let scheduled = false;
  for (const summary of h.state.convs.filter(c => c.bot)) {
    let chat = await h.store.getConversation(summary.id);
    // a `/schedule` typed in the bot's chat before its schedules were the host's: it becomes one of its triggers (same id)
    const orphans = stored.filter(s => s.bot && s.chatId === summary.id && !chat?.botTriggers?.some(t => t.id === s.id));
    if (chat?.bot && orphans.length) {
      try {
        chat = await h.store.modifyConversation(summary.id, c => { c.botTriggers = [...(c.botTriggers ?? []), ...orphans.filter(s => !c.botTriggers?.some(t => t.id === s.id)).map(scheduleTriggerOf)]; }) ?? chat;
      } catch (e) { h.note(errMessage(e)); }
    }
    // a bot its person started looks by itself: its times are the host's too
    scheduled ||= !!looksOf(chat?.botLooks);
    // and one that asked to be woken while Mini was closed for days is asked for again (core/bot-wakes.ts)
    scheduled ||= readSettings(h.mini.settings).labsWakeLater && await readBotWakes(h.platform.store, summary.id).then((l) => pendingWakes(l).length > 0, () => false);
    for (const trigger of chat?.botTriggers ?? []) {
      scheduled ||= trigger.kind === "schedule";
      if (trigger.kind !== "schedule" || known.has(trigger.id)) continue;
      try {
        const args = scheduleArgsFromHint(trigger.scheduleHint ?? trigger.label);
        if (!args) continue;
        const expression = scheduleExpression(args);
        await h.store.saveSchedule({ id: trigger.id, chatId: summary.id, bot: true, expression, prompt: trigger.prompt ?? "Do your scheduled check-in.", enabled: trigger.enabled, timeZone: trigger.timeZone, nextRunAt: nextRun(expression, trigger.lastFiredAt ?? chat?.createdAt ?? Date.now(), trigger.timeZone) });
      } catch (e) { h.note(errMessage(e)); }
    }
  }
  if (h.disposed) return;
  // a bot made or changed while no view was open, or before its schedules were the host's: registered now
  if (scheduled) {
    const registered = await registerBotSchedules(h.mini);
    if (!registered.ok && registered.error) h.note(`Bot schedules: ${registered.error}`);
    if (h.disposed) return;
  }
  const scheduler = new Scheduler({
    list: () => h.store.listSchedules(),
    save: async (schedule, expected) => { const saved = await h.store.saveSchedule(schedule, expected); await h.refreshSchedules(); return saved; },
    busy: async id => !!h.state.sessions[id]?.running || ["running", "waiting"].includes((await h.store.getConversation(id))?.lastStatus ?? ""),
    run: async schedule => {
      const chat = await h.store.getConversation(schedule.chatId);
      if (h.disposed) return;
      // (a chat the person just deleted can still come back: its schedule waits, and goes at its next time if the chat did)
      if (!chat) { if (!(await h.store.isLeaving(schedule.chatId))) await h.store.deleteSchedule(schedule.id); return; }
      // a bot's schedule is the host's (it goes through the bot's work gate in the worker), never fired from a view
      if (chat.bot) return;
      let text = schedule.prompt;
      const files = await loadFileCommands(h.platform, { mode: h.state.mode, task: "Scheduled commands", rules: withWorkspaceRules(chat.permissionRules, await readWorkspaceRules(h.platform.store)), scope: { ...h.runOptions(chat.id).context, project: chat.projectId ?? h.mini.context?.project } });
      if (h.disposed) return;
      const expanded = expandSlashTemplate(text, files.commands);
      if (expanded) text = expanded.text;
      const goal = parseGoalCommand(text);
      if (goal) {
        if (goal.kind === "create") {
          const created = createGoal({ objective: goal.objective, criteria: goal.criteria, now: Date.now(), newId: partId });
          if ("error" in created) throw new Error(created.error);
          await h.store.modifyConversation(chat.id, c => { c.goal = created.goal; c.goalRevision = globalThis.crypto.randomUUID(); });
          text = goal.objective;
        } else {
          await h.store.modifyConversation(chat.id, c => {
            if (goal.kind === "clear") delete c.goal;
            else if (c.goal && goal.kind !== "show") c.goal = { ...c.goal, status: goal.kind === "pause" ? "paused" : "active", updatedAt: Date.now() };
            c.goalRevision = globalThis.crypto.randomUUID();
          });
          return;
        }
      }
      const options = h.runOptions(chat.id);
      options.cause = { kind: "schedule", ref: schedule.id, text: schedule.expression };
      if (expanded?.template.mode) options.mode = stricterMode(options.mode, expanded.template.mode);
      if (expanded?.template.model) Object.assign(options, parseModelKey(expanded.template.model));
      const engine = await loadEngine();
      if (h.disposed) return;
      await engine.runTurn(h.platform, { text, conversationId: chat.id, mustExist: true, options });
      if (!h.disposed && h.state.conv?.id === chat.id) await h.reload(chat.id);
    },
    error: e => h.note(errMessage(e)),
  });
  await h.refreshSchedules();
  // Disposed while loading: never start timers or runs for a controller that is gone.
  if (h.disposed) return undefined;
  scheduler.start();
  return scheduler;
}
