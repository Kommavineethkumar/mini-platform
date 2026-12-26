// The Agent's saved settings (manifest `settings`), read the same way in the view and in the worker.
import { compareOn } from "./compare";
import { clampRuns } from "./control";
import { THRESHOLDS } from "./run-health";
import { crewConcurrency, crewOn } from "./crew";
import { nightCrewOn } from "./nightcrew";
import { worktreeSeedOn } from "./worktree-config";
import { streamOn } from "./stream/gate";
import { readMemoryConfig, type MemoryConfig } from "./memory/config";
import { BOARD_MODES, type BoardMode } from "./liveboard/types";
import { INTERACTION_MODES, THINKING_LEVELS, type InteractionMode, type Mode, type Thinking } from "./types";

export const MODES: Mode[] = ["ask", "full", "read"];
/**
 * What a message sent while a run is going does (flow AGT-04): `ask` puts the choice "Steer now" / "Queue for next" at
 * the composer each time; `queue` and `steer` do that one without asking (Alt+Enter does the other).
 */
export type FollowUpChoice = "ask" | "queue" | "steer";
export const FOLLOW_UP_CHOICES: readonly FollowUpChoice[] = ["ask", "queue", "steer"];
/** Tokens (input + output over all model calls) one run may use before it asks. */
export const DEFAULT_TOKEN_BUDGET = 1_000_000;

export interface AgentSettings {
  mode: Mode;
  model: string;
  research: boolean;
  maxSteps: number;
  thinking: Thinking;
  tokenBudget: number;
  costBudgetUsd?: number;
  modelPrices?: unknown;
  /** Summaries, the tidy of memory and look-ups run on a cheaper model (core/easy-steps.ts). Off only for an explicit false. */
  easySteps: boolean;
  /** A run whose checklist is getting done goes on past `maxSteps` by itself (off by default: it costs more). */
  goOn: boolean;
  /** A chat job that was cut off when Mini closed goes on by itself (core/after-restart.ts). */
  afterRestart: boolean;
  /** The model for those, `provider::model` or an id; "": Mini picks one. */
  easyModel: string;
  memory: boolean;
  rememberTasks: boolean;
  suggestSkills: boolean;
  /** Show things worth asking on an empty screen, among them what fits today (core/ideasNow.ts). */
  suggestIdeas: boolean;
  autoCompact: boolean;
  /** Run health: notice a run that went wrong, keep Issues. Off only for an explicit false. */
  runHealth: boolean;
  /** Tell the person, in the island, when a bot fails while they are away. On only for a literal `true`, and only while `runHealth` is on. */
  failureAlerts: boolean;
  /** Let the agent's own model report a problem it met (the `report_issue` tool). On only for a literal `true`. */
  reportIssueChats: boolean;
  /** Let Mini read finished runs with a cheaper model (spec section 12). On only for a literal `true`. Stage 5 makes no model call whatever it says. */
  backgroundAi: boolean;
  /** The one model for that, `provider::model`, as the person chose it; "" when none is chosen. Never picked for them. */
  backgroundModel: string;
  /** The most USD a day it may spend, by the device's calendar day; 0 turns it off. */
  backgroundDailyBudgetUsd: number;
  /** Runs that go at once (1 to 8); the rest wait. */
  maxRuns: number;
  /**
   * What a message sent while the agent works does when nothing chose for it (a run's own default): wait its turn, or
   * stop the reply and steer. With the setting on Ask each time this is `queue`; the composer asks and passes the answer.
   */
  followUp: "queue" | "steer";
  /** The setting itself: ask each time (the default), or always queue, or always steer. */
  followUpChoice: FollowUpChoice;
  /** Memory options (D16-D19): the defaults not yet confirmed by the owner are settings (see `memory/config.ts`). */
  memoryConfig: MemoryConfig;
  /** What the composer starts in: act, plan first, or review. */
  interactionMode: InteractionMode;
  /** Show a plan before a big job, in chats where the person did not choose (core/plan-first.ts). On by default. */
  planFirst: boolean;
  /** The model a run switches to when its own keeps failing; empty: none. */
  fallbackModel: string;
  /** Labs: Stain (off by default). Text read from web pages keeps a mark, and a call that would send it says so. */
  labsStain: boolean;
  /** Labs: Wake me later (off by default). A bot can set its own next run, with a note to itself (core/bot-wakes.ts). */
  labsWakeLater: boolean;
  /** Labs: Live board (off by default). The Agent thinks on a Canvas board while it works (core/liveboard/). */
  labsLiveBoard: boolean;
  /** Labs: Your page after a change (off by default). Under a run that changed files: the page being built, before and now (ui/pageafter/). */
  labsPageAfter: boolean;
  /** When a task gets a board (with the lab on): automatic, always, or only when asked. */
  liveBoard: BoardMode;
  /** Labs: Replay (off by default). "Rewind to here" on a message takes the chat and the files back to it, with Undo. */
  labsReplay: boolean;
  /** Labs: Stream (off by default). The Agent's Stream view shows your notes as one timeline. */
  labsStream: boolean;
  /** Labs: Shades (off by default). The message box changes with the run (see `ui/shades.ts`). */
  labsShades: boolean;
  /** Labs: Pinch to shorten (off by default). A pinch shortens finished replies and folds the steps (see `ui/zoom.ts`). */
  labsZoom: boolean;
  /** Labs: Crew (off by default). A parallel fan-out shows as a lead and its crew, with the time running at once saved. */
  labsCrew: boolean;
  /** Labs: A helper's work, told in order (off by default). An opened sub-agent reads as a story, with its figures checked (see `ui/agents/HelperStory.tsx`). */
  labsHelperStory: boolean;
  /** With Crew on: sub-agents of one fan-out that run at once (1 to 4). Absent with the lab off: the loop's own limit. */
  fanoutConcurrency?: number;
  /** Labs: The night crew (off by default). A board of tasks three read-only colleagues work through when you press Run the night. */
  labsNightCrew: boolean;
  /** Labs: Worktree setup file (off by default). A new worktree thread applies the repository's `.mini/worktree.json`. */
  labsWorktreeSeed: boolean;
  /** Labs: Porthole (off by default). The live preview in the chat follows the run through every app (see `ui/Porthole.tsx`). */
  labsPorthole: boolean;
  /**
   * Labs: Notebook (off by default). Memory reads as a notebook with who said each line and where; lines whose words came
   * from a page, a file or another tool, or that read like an instruction, wait for you (see `core/memory/notebook.ts`).
   */
  labsNotebook: boolean;
  /** Labs: generative UI (off by default). The agent may show a form, a choice or a short table in the chat (see `core/surface.ts`). */
  labsGenUi: boolean;
  /** Labs: live drawing (off by default). What the agent shows is drawn while it is written. It turns `labsGenUi` on with it: there is nothing to draw without it. */
  labsLiveUi: boolean;
  /** Labs: Compare sources (off by default). Attached sources can be compared in a table whose quotes are checked (see `core/compare.ts`). */
  labsCompare: boolean;
}

const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);

function backgroundBudget(v: unknown): number {
  const n = num(v);
  if (!Number.isFinite(n)) return THRESHOLDS.bgDailyBudgetUsd; // empty or unreadable: the default
  return Math.max(n, 0); // 0 or less: off
}

/** The backup model of a run: the bot's own, else the person's for every chat. */
export const backupOptions = (own: string | undefined, setting: string | undefined): { fallbackModel?: string } => {
  const model = own?.trim() || setting?.trim();
  return model ? { fallbackModel: model } : {};
};

export function readSettings(raw: Record<string, unknown> | undefined | null): AgentSettings {
  const s = raw ?? {};
  const steps = num(s.maxSteps);
  const budget = num(s.tokenBudget);
  return {
    mode: MODES.includes(s.defaultMode as Mode) ? (s.defaultMode as Mode) : "ask",
    model: typeof s.defaultModel === "string" ? s.defaultModel : "",
    research: s.research === true,
    maxSteps: Number.isFinite(steps) && steps > 0 ? Math.min(200, Math.floor(steps)) : 25,
    thinking: THINKING_LEVELS.includes(s.defaultThinking as Thinking) ? (s.defaultThinking as Thinking) : "off",
    // 0 (or a negative number) turns the budget off; anything unreadable keeps the default.
    tokenBudget: Number.isFinite(budget) ? Math.max(0, Math.floor(budget)) : DEFAULT_TOKEN_BUDGET,
    costBudgetUsd: Number.isFinite(num(s.costBudgetUsd)) && num(s.costBudgetUsd) >= 0 ? num(s.costBudgetUsd) : undefined,
    modelPrices: s.modelPrices,
    easySteps: s.easySteps !== false,
    goOn: s.goOn === true,
    afterRestart: s.afterRestart !== false,
    easyModel: typeof s.easyModel === "string" ? s.easyModel.trim() : "",
    memory: s.memory !== false,
    rememberTasks: s.rememberTasks !== false,
    suggestSkills: s.suggestSkills !== false,
    suggestIdeas: s.suggestIdeas !== false,
    autoCompact: s.autoCompact !== false,
    runHealth: s.runHealth !== false,
    failureAlerts: s.failureAlerts === true,
    reportIssueChats: s.reportIssueChats === true,
    backgroundAi: s.backgroundAi === true,
    backgroundModel: typeof s.backgroundModel === "string" ? s.backgroundModel.trim() : "",
    backgroundDailyBudgetUsd: backgroundBudget(s.backgroundDailyBudgetUsd),
    maxRuns: clampRuns(s.maxConcurrentRuns),
    followUp: s.followUp === "steer" ? "steer" : "queue",
    // Unset (or unreadable) asks each time; a saved Queue or Steer stays what it was.
    followUpChoice: s.followUp === "steer" || s.followUp === "queue" ? s.followUp : "ask",
    memoryConfig: readMemoryConfig(s),
    interactionMode: INTERACTION_MODES.includes(s.defaultInteractionMode as InteractionMode) ? (s.defaultInteractionMode as InteractionMode) : "act",
    planFirst: s.planFirst !== false,
    fallbackModel: typeof s.fallbackModel === "string" ? s.fallbackModel.trim() : "",
    labsStain: s.labsStain === true,
    labsWakeLater: s.labsWakeLater === true,
    labsLiveBoard: s.labsLiveBoard === true,
    labsPageAfter: s.labsPageAfter === true,
    liveBoard: BOARD_MODES.includes(s.liveBoard as BoardMode) ? (s.liveBoard as BoardMode) : "ask",
    labsReplay: s.labsReplay === true,
    labsStream: streamOn(s),
    labsShades: s.labsShades === true,
    labsZoom: s.labsZoom === true,
    labsCrew: crewOn(s),
    labsHelperStory: s.labsHelperStory === true,
    fanoutConcurrency: crewConcurrency(s),
    labsNightCrew: nightCrewOn(s),
    labsWorktreeSeed: worktreeSeedOn(s),
    labsPorthole: s.labsPorthole === true,
    labsNotebook: s.labsNotebook === true,
    labsGenUi: s.labsGenUi === true || s.labsLiveUi === true,
    labsLiveUi: s.labsLiveUi === true,
    labsCompare: compareOn(s),
  };
}

/** The easy-steps settings as a run takes them (`RunOptions.easySteps`). */
export const easyOptions = (s: Pick<AgentSettings, "easySteps" | "easyModel">): { easySteps?: { model?: string } } =>
  s.easySteps ? { easySteps: s.easyModel ? { model: s.easyModel } : {} } : {};
