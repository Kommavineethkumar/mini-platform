// The names of the loop's own tools, apart from their specs and handlers (core/virtual.ts), so a module that only
// needs a name does not load the loop's tool code.
export const TODO_TOOL = "todo";
export const TODO_UPDATE_TOOL = "todo_update";
export const PLAN_STEP_UPDATE = "plan_step_update";
/** The result held against the plan, one honest entry for each step (core/plan-check.ts). */
export const CHECK_PLAN = "check_plan";
/** The person said in words to go ahead with the plan they were shown (core/plan-first.ts). */
export const START_PLAN = "start_plan";
export const GOAL_GET = "goal_get";
export const GOAL_UPDATE = "goal_update";
export const GOAL_COMPLETE = "goal_complete";
export const ASK_TOOL = "ask_user";
/** Several changes, in one app or more, made all together or not at all (core/together.ts). */
export const CHANGE_TOGETHER = "change_together";
/** Labs (generative UI): show the person a surface in the chat (core/surface.ts). */
export const SHOW_UI_TOOL = "show_ui";
/** Labs (Projects): look up the names of the person's projects and of what is in one (core/project-names.ts). */
export const PROJECTS_LOOK = "projects_look";
/** Labs (Projects): a chat in one project asks another (core/project-ask.ts). */
export const PROJECT_ASK = "project_ask";
/** Look in the chats the team shared (core/team/look.ts). */
export const TEAM_CHATS = "team_chats";
/** One search over the person's apps (core/search-apps.ts). */
export const SEARCH_APPS = "search_apps";
export const DELEGATE_TOOL = "delegate";
export const DELEGATE_PARALLEL_TOOL = "delegate_parallel";
export const READ_OUTPUT_TOOL = "read_output";
export const ACTIVATE_TOOLS = "activate_tools";
/** Load only the tools that fit a few words (core/find-tools.ts), in place of a whole app's. */
export const FIND_TOOLS = "find_tools";
export const ESCALATE_MODEL = "escalate_model";
/** One script over many items, in place of a call for each (core/script.ts). */
export const RUN_SCRIPT = "run_script";
export const BOT_STATE_SET = "bot_state_set";
export const BOT_STATE_GET = "bot_state_get";
export const BOT_STATE_LIST = "bot_state_list";
export const BOT_STATE_DELETE = "bot_state_delete";
export const BOT_SEEN = "bot_seen";
/** Bot working-memory tools (`bot-mem:<id>`). */
export const BOT_MEMORY_TOOLS = new Set([BOT_STATE_GET, BOT_STATE_SET, BOT_STATE_LIST, BOT_STATE_DELETE, BOT_SEEN]);
/** The loop's own tools that only read: they may run in a parallel wave with other reads. */
export const READ_ONLY_VIRTUAL = new Set([BOT_STATE_GET, BOT_STATE_LIST, READ_OUTPUT_TOOL, GOAL_GET, PROJECTS_LOOK, TEAM_CHATS, SEARCH_APPS]);
/** The loop's own tools that only look or load: the same call with the same answer is no progress, however often it comes. */
export const LOOKS_AGAIN: ReadonlySet<string> = new Set([...READ_ONLY_VIRTUAL, FIND_TOOLS, ACTIVATE_TOOLS]);
/** Run health: the agent tells the person what got in its way (core/run-health-reports.ts). Never a tracked tool id. */
export const REPORT_ISSUE = "report_issue";
/**
 * The run's own notes about its work. Keeping them changes nothing the run is working on, so a checklist update
 * between two identical polls is not progress, and does not hide that the polls are going nowhere.
 */
/** Labs (Live board): the run draws its thinking on a Canvas board and answers people's edits there (core/liveboard/). */
export const BOARD_DRAW_TOOL = "board_draw";
export const BOARD_RESPOND_TOOL = "board_respond";
export const BOARD_EXPLAIN_TOOL = "board_explain";
/** The person asked in words for a drawing: moves a chat on Chat to Canvas, as its switch does. */
export const BOARD_OPEN_TOOL = "board_open";
export const BOARD_GATE_TOOL = "board_gate";
export const BOARD_TOOLS = new Set([BOARD_DRAW_TOOL, BOARD_RESPOND_TOOL, BOARD_EXPLAIN_TOOL, BOARD_OPEN_TOOL, BOARD_GATE_TOOL]);
/** The person's work panel, in a chat whose setup says how to work (core/harness/). */
export const WORK_NOTE = "work_note";
export const SELF_NOTE_TOOLS = new Set([WORK_NOTE, TODO_TOOL, TODO_UPDATE_TOOL, PLAN_STEP_UPDATE, CHECK_PLAN, GOAL_GET, GOAL_UPDATE, REPORT_ISSUE, ...BOARD_TOOLS]);
/**
 * What the run does to its own list, plan and goal, and to what it already holds (a result it read, its list of tools). Such a
 * step changes nothing and reaches nothing, in Mini or outside it. Nothing that starts a command, writes a bot's memory,
 * draws on a board or messages a sub-agent belongs here.
 */
export const UPKEEP_TOOLS: ReadonlySet<string> = new Set([WORK_NOTE, TODO_TOOL, TODO_UPDATE_TOOL, PLAN_STEP_UPDATE, CHECK_PLAN, START_PLAN, GOAL_GET, GOAL_UPDATE, GOAL_COMPLETE, READ_OUTPUT_TOOL, ACTIVATE_TOOLS]);
export const FINISH_QUIET_CHECK = "finish_quiet_check";
/** A bot looking around by itself brings its person one thing (core/bot-updates.ts). */
export const BRING_UPDATE = "bring_update";
export const KEEP_JOB = "keep_job";
/** Labs (Wake me later): a bot's own run sets, lists or cancels its next runs (core/bot-wakes.ts). */
export const WAKE_SET = "bot_wake_set";
export const WAKE_LIST = "bot_wake_list";
export const WAKE_CANCEL = "bot_wake_cancel";
export const WAKE_TOOLS = new Set([WAKE_SET, WAKE_LIST, WAKE_CANCEL]);
export const SUBMIT_PLAN = "submit_plan";
export const SUBMIT_REVIEW = "submit_review";
/** Plan mode: propose a same-project task graph (core/task-graph.ts) for the person to preview and run. */
export const SUBMIT_TASK_GRAPH = "submit_task_graph";
export const HANDOFF_TOOL = "handoff_to_bot";
export const MAIL_SEND_TOOL = "mail_send";
/** A lead bot hands part of its task to another of its owner's bots, as a subtask (core/work.ts). */
export const TASK_ASSIGN_TOOL = "task_assign";

/** What a person reads for one of the loop's own tools, wherever a step has only its name to go by. */
const OWN_TOOL_TITLES: Readonly<Record<string, string>> = {
  [WORK_NOTE]: "Write in the work panel",
  [TODO_TOOL]: "Update the checklist", [TODO_UPDATE_TOOL]: "Update the checklist", [PLAN_STEP_UPDATE]: "Update the plan", [CHECK_PLAN]: "Check the result against the plan", [START_PLAN]: "Start the plan",
  [GOAL_GET]: "Check the goal", [GOAL_UPDATE]: "Update the goal", [GOAL_COMPLETE]: "Finish the goal",
  [ASK_TOOL]: "Ask you a question", [CHANGE_TOGETHER]: "Make changes together", [SHOW_UI_TOOL]: "Show a card", [PROJECTS_LOOK]: "Look at the names in your projects", [PROJECT_ASK]: "Ask another project", [TEAM_CHATS]: "Look in shared chats", [SEARCH_APPS]: "Search your apps", [DELEGATE_TOOL]: "Start a helper", [DELEGATE_PARALLEL_TOOL]: "Start helpers",
  [READ_OUTPUT_TOOL]: "Read the full result", [ACTIVATE_TOOLS]: "Look up more tools", [FIND_TOOLS]: "Look up more tools", [ESCALATE_MODEL]: "Switch to the main model", [RUN_SCRIPT]: "Do many small steps",
  [BOT_STATE_SET]: "Save a note for next time", [BOT_STATE_GET]: "Read its notes", [BOT_STATE_LIST]: "Read its notes", [BOT_STATE_DELETE]: "Remove a note", [BOT_SEEN]: "Mark as seen",
  [REPORT_ISSUE]: "Report an issue", [BOARD_DRAW_TOOL]: "Draw on the board", [BOARD_RESPOND_TOOL]: "Answer on the board", [BOARD_OPEN_TOOL]: "Move to the canvas", [BOARD_GATE_TOOL]: "Wait at a stop point", [FINISH_QUIET_CHECK]: "Finish the check", [BRING_UPDATE]: "Tell you about it", [KEEP_JOB]: "Keep the steps of a job",
  [WAKE_SET]: "Set the next run", [WAKE_LIST]: "List the next runs", [WAKE_CANCEL]: "Cancel the next run",
  [SUBMIT_PLAN]: "Propose a plan", [SUBMIT_REVIEW]: "Give the review", [SUBMIT_TASK_GRAPH]: "Propose tasks",
  [HANDOFF_TOOL]: "Hand over to a bot", [MAIL_SEND_TOOL]: "Send mail", [TASK_ASSIGN_TOOL]: "Assign a subtask",
  bash_background: "Run a command in the background", task_output: "Read a background command", task_wait: "Wait for a background command", task_kill: "Stop a background command",
  agent_status: "Check on a helper", agent_cancel: "Stop a helper", agent_send: "Message a helper", agent_wait: "Wait for a helper",
};

/** The words for a tool named `name`: its own title when it is one of the loop's, else the name with its marks as spaces ("made_up_tool" reads "Made up tool"). */
export function toolNameWords(name: string): string {
  const own = Object.hasOwn(OWN_TOOL_TITLES, name) ? OWN_TOOL_TITLES[name] : undefined;
  if (own) return own;
  if (!/^[a-z0-9]+(?:[_.-]+[a-z0-9]+)+$/i.test(name)) return name;
  const words = name.replace(/[_.-]+v\d+$/i, "").replace(/[_.-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

/** A step's title in words. A run recorded before the loop titled its own tools' steps holds the bare tool name ("todo"), with no action. */
export function stepTitleWords(step: { kind?: string; action?: string; title: string }): string {
  return step.kind === "tool" && !step.action ? toolNameWords(step.title) : step.title;
}

/** Whether a step is the run's own upkeep (`UPKEEP_TOOLS`), by the loop's mark, or for an older record by its bare tool name. */
export function isUpkeepStep(step: { kind: string; action?: string; title?: string; virtualKind?: string }): boolean {
  return step.kind === "tool" && (step.virtualKind === "upkeep" || (!step.action && !!step.title && UPKEEP_TOOLS.has(step.title)));
}
