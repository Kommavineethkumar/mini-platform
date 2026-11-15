// The Agent view's state, as the controller keeps it and the views read it: chats, runs, sessions, the Tasks view, the
// memory sheet, the open bot's responsibilities. Types and pure helpers only (the controller re-exports them).
import type { FollowUp, Queued, SessionState } from "../core/loop";
import type { MemoryContext, MemoryItem } from "../core/memory";
import type { ActionInfo, BudgetQuestion, ContextAttachment, ContextBreakdown, Conversation, ConversationSummary, DeadLetterEntry, InteractionMode, Mode, ModelInfo, PromptTemplate, QueuedMessage, Run, RunSummary, SkillInfo, Thinking } from "../core/types";
import type { EffortLevel } from "@mini/kit";
import type { BotRoutine, BotStatus } from "./bot";

export type { FollowUp, Queued, SessionState };

export interface AttachSource {
  kind: ContextAttachment["kind"];
  label: string;
  icon: string;
  action: string;
  needsPath?: boolean;
}

export interface QueuedTask {
  id: string;
  conversationId?: string;
  title: string;
  at: number;
  owner: string;
}

export interface DayUsage {
  /** Local calendar day, `YYYY-MM-DD`. */
  day: string;
  runs: number;
  tokens: number;
}

export interface MemorySheetState {
  open: boolean;
  loading: boolean;
  /** Everything the open chat can see (all states), plus other projects' items in this workspace. */
  items: MemoryItem[];
  /** Person-wide memory works on this host. */
  personWide: boolean;
  /** Where the sheet's "this chat / this project" refer to. */
  ctx: MemoryContext;
  error?: string;
  /** A refusal or an outcome worth saying ("Saved to this workspace instead"). */
  notice?: string;
  /** The last change that can be undone. */
  undo?: { id: string; text: string };
}

/** The open bot's responsibilities: Recipes routines that send it a message on a schedule. */
export interface RoutinesState {
  convId: string;
  loading: boolean;
  list: BotRoutine[];
  /** Recipes answered (it is installed and lets the Agent read its routines). */
  available: boolean;
  /** The routine an action is going for (Run now, Pause, Resume). */
  busy?: string;
  /** The outcome of the last action, in words. */
  notice?: string;
  error?: string;
}

/** Where "Save as recipe" put a run: in Recipes, in the Agent's own list (Recipes is not installed), or waiting for an OK. */
export interface SavedRecipe {
  where: "recipes" | "local" | "pending";
  title: string;
  recipeId?: string;
}

/** A first responsibility the blueprint suggests, shown once on the bot it made. */
export interface BotSuggestion {
  convId: string;
  when: string;
  prompt: string;
}

export interface ProjectChoice {
  workspace: string;
  workspaceName: string;
  org?: string;
  projects: { id: string; name: string }[];
}

/** What deleting a chat would remove, for its confirmation (DC3). */
export interface DeletePreview {
  /** Memory only this chat taught. */
  learned: MemoryItem[];
  /** Files the agent made that can be removed here, and files that stay (replaced something, or the app has no delete action). */
  removable: { title: string; app: string }[];
  kept: { title: string; app: string }[];
}

export interface DeleteChoices {
  /** Forget what only this chat taught (default: the setting). */
  forgetMemory?: boolean;
  /** Delete the files the agent made for it (default: no, they are the person's). */
  deleteFiles?: boolean;
}

export interface DeleteOutcome {
  forgotten: number;
  filesDeleted: number;
  filesAsked: number;
  filesKept: number;
}

export interface TasksState {
  loaded: boolean;
  runs: RunSummary[];
  queued: QueuedTask[];
  days: DayUsage[];
  totals: { runs: number; input: number; output: number };
  /** Runs the person asked to pause that have not reached their next step yet: shown as "Pausing…", not "Paused" (H3). */
  pausing: string[];
}

export interface SearchHit {
  id: string;
  title: string;
  excerpt?: string;
}

/** Which chats the navigator lists. */
export type ChatFilter = "all" | "bots" | "running" | "unread";
/** The inspector's tabs: the open run, the plan, changed files, what is in the context, the open bot. */
export type InspectorTab = "run" | "plan" | "files" | "context" | "bot";
/** Bot Studio's tabs. */
export type BotStudioTab = "overview" | "builder" | "triggers" | "playground" | "runs";

export interface UiState {
  ready: boolean;
  convs: ConversationSummary[];
  conv?: Conversation;
  runs: Record<string, Run>;
  /** The open chat's session (or the new chat's). */
  session: SessionState;
  /** Every session that is running or waiting, by chat id (H3: several run at once). */
  sessions: Record<string, SessionState>;
  /** The limit on runs at once, how many go now, how many wait. */
  slots: { limit: number; running: number; queued: number };
  tasks: TasksState;
  search: { query: string; hits: SearchHit[] | null };
  showArchived: boolean;
  /** The chat whose name is being edited in the list. */
  renaming?: string;
  models: ModelInfo[];
  modelsLoaded: boolean;
  modelsError?: string;
  actions: ActionInfo[];
  mode: Mode;
  model: string;
  research: boolean;
  attachments: ContextAttachment[];
  /** Text another view asked us to put in the composer; `n` changes on every hand-off so the composer notices. */
  prefill?: { text: string; n: number };
  failedSend?: Queued;
  attaching?: string;
  error?: string;
  /** A short result line ("Summarized 12 earlier messages."), cleared by the next send. */
  info?: string;
  workspaceName?: string;
  thinking: Thinking;
  /** The composer's effort step; `thinking` follows it (Low is off, Medium on, High and Max hard). */
  effort: EffortLevel;
  skills: SkillInfo[];
  compacting: boolean;
  /** A run reached its token budget and waits for the person. */
  budgetAsk?: BudgetQuestion;
  memory: MemorySheetState;
  /** Real workspaces and projects a chat can be scoped to (the project picker). Null until loaded, or when the host cannot list them. */
  contexts: ProjectChoice[] | null;
  /** Ensemble (2×2 verify): the next message is answered by two teams of two and compared (`team:`). */
  ensemble: boolean;
  /** The open bot's lock and deletion claims, as last checked (the recovery banner reads them). */
  botStatus?: BotStatus;
  routines?: RoutinesState;
  botSuggestion?: BotSuggestion;
  /** Bots whose suggested schedule the person put off with "Not now" (this session). */
  suggestionDismissed?: string[];
  // ---- v2: modes, navigation, the queue behind a run, templates, Bot Studio
  /** What the next message does: act, plan first, or review (the open chat's, or the setting for a new chat). */
  interactionMode: InteractionMode;
  /** The model a run switches to when its own keeps failing (the setting; a bot may have its own). Empty: none. */
  fallbackModel: string;
  chatFilter: ChatFilter;
  paletteOpen: boolean;
  shortcutsOpen: boolean;
  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  studioOpen: boolean;
  /** The bot Bot Studio shows (absent: a new bot). */
  studioBotId?: string;
  studioTab: BotStudioTab;
  /** The messages waiting behind each chat's run, by chat id (from the sessions' `queue` events). */
  queuedMessages: Record<string, QueuedMessage[]>;
  /** Prompt templates: the person's saved ones first, then the built-in ones. */
  templates: PromptTemplate[];
  /** Failed bot runs kept for a retry, as last loaded (one bot's, or all). */
  deadLetters: DeadLetterEntry[];
  /**
   * Dead letters an older version kept and not yet imported, over the whole workspace (every bot), counted on their own:
   * `deadLetters` is capped and may be one bot's, so it cannot say whether there is anything to import.
   */
  legacyDeadLetters?: number;
  /** The run Bot Studio's playground started last, and whether it is still going. */
  playgroundRunId?: string;
  playgroundRunning?: boolean;
}

export interface ContextMeter {
  used: number;
  window: number;
  /** 0..1+ */
  ratio: number;
  estimated: boolean;
  /** At or past the point where the next message compacts automatically. */
  near: boolean;
  /** Where the tokens go, when the last run worked it out. */
  breakdown?: ContextBreakdown;
}


const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Runs of the last seven days (today included) by day, oldest first, and their totals. Sub-agent runs are not in the index. */
export function usageLast7Days(runs: readonly RunSummary[], now: number): { days: DayUsage[]; totals: TasksState["totals"] } {
  const days: DayUsage[] = [];
  for (let i = 6; i >= 0; i--) days.push({ day: dayKey(now - i * 86_400_000), runs: 0, tokens: 0 });
  const totals = { runs: 0, input: 0, output: 0 };
  for (const r of runs) {
    const d = days.find((x) => x.day === dayKey(r.startedAt));
    if (!d) continue;
    d.runs++;
    d.tokens += r.tokens.inputTokens + r.tokens.outputTokens;
    totals.runs++;
    totals.input += r.tokens.inputTokens;
    totals.output += r.tokens.outputTokens;
  }
  return { days, totals };
}
