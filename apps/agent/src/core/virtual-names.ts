// The names of the loop's own tools, apart from their specs and handlers (core/virtual.ts), so a module that only
// needs a name does not load the loop's tool code.
export const TODO_TOOL = "todo";
export const TODO_UPDATE_TOOL = "todo_update";
export const PLAN_STEP_UPDATE = "plan_step_update";
export const GOAL_GET = "goal_get";
export const GOAL_UPDATE = "goal_update";
export const GOAL_COMPLETE = "goal_complete";
export const ASK_TOOL = "ask_user";
/** Labs (generative UI): show the person a surface in the chat (core/surface.ts). */
export const SHOW_UI_TOOL = "show_ui";
export const DELEGATE_TOOL = "delegate";
export const DELEGATE_PARALLEL_TOOL = "delegate_parallel";
export const READ_OUTPUT_TOOL = "read_output";
export const ACTIVATE_TOOLS = "activate_tools";
export const ESCALATE_MODEL = "escalate_model";
export const BOT_STATE_SET = "bot_state_set";
export const BOT_STATE_GET = "bot_state_get";
export const BOT_STATE_LIST = "bot_state_list";
export const BOT_STATE_DELETE = "bot_state_delete";
export const BOT_SEEN = "bot_seen";
/** Bot working-memory tools (`bot-mem:<id>`). */
export const BOT_MEMORY_TOOLS = new Set([BOT_STATE_GET, BOT_STATE_SET, BOT_STATE_LIST, BOT_STATE_DELETE, BOT_SEEN]);
/** The loop's own tools that only read: they may run in a parallel wave with other reads. */
export const READ_ONLY_VIRTUAL = new Set([BOT_STATE_GET, BOT_STATE_LIST, READ_OUTPUT_TOOL, GOAL_GET]);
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
export const BOARD_TOOLS = new Set([BOARD_DRAW_TOOL, BOARD_RESPOND_TOOL, BOARD_EXPLAIN_TOOL]);
export const SELF_NOTE_TOOLS = new Set([TODO_TOOL, TODO_UPDATE_TOOL, PLAN_STEP_UPDATE, GOAL_GET, GOAL_UPDATE, REPORT_ISSUE, ...BOARD_TOOLS]);
export const FINISH_QUIET_CHECK = "finish_quiet_check";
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
