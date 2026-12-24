// The words every surface uses to say a bot's state and trouble: Fleet and its chip, the profile, the Dashboard widget.
// Pure, so `core/` (the widget) and `ui/` (the chat, Fleet, the profile) share one table; `ui/bot.ts` re-exports it.

/**
 * Why a bot is in the state its avatar draws: the finer reason its chat puts into words. Needs you: `answer` (it asked
 * a question), `approval` (an action waits for a yes), `budget`, `held` (the person paused it), `needs-you` (it waits
 * somewhere this view cannot see), `brought` (it looked around and found something). Going: `thinking`, `step` (on a tool, named in `activity`), `working` (going
 * somewhere else). `elsewhere` (its own turn is over and `count` pieces of work it handed on are going). Trouble: `circuit`, `retry` (`count` failed runs wait), `failed`. Off: `archived`, `triggers-off`.
 * At rest: `ready`, or `new` for a bot that has never run.
 */
export type BotStandingWhy =
  | "answer" | "approval" | "budget" | "held" | "needs-you" | "brought"
  | "thinking" | "step" | "working" | "looking" | "elsewhere"
  | "circuit" | "retry" | "failed"
  | "archived" | "triggers-off"
  | "ready" | "new";

const STANDING_WORDS: Record<Exclude<BotStandingWhy, "step" | "retry" | "elsewhere">, string> = {
  answer: "Needs your answer",
  approval: "Needs your approval",
  budget: "Reached its budget",
  held: "Paused by you",
  "needs-you": "Needs you",
  brought: "Has something for you",
  thinking: "Thinking",
  working: "Working",
  looking: "Looking around",
  circuit: "Stopped after repeated failures",
  failed: "Last run failed",
  archived: "Archived",
  "triggers-off": "Paused: its triggers are off",
  ready: "Ready",
  new: "No runs yet",
};

/** The words every surface uses to say a bot's trouble: Fleet and its chip, the profile, the Dashboard widget. `ui/bot.ts` re-exports them. */
export const failedRunsWait = (n: number): string => `${n} failed ${n === 1 ? "run waits" : "runs wait"} for a retry`;
export const failuresInARow = (n: number): string => `${n} failure${n === 1 ? "" : "s"} in a row`;

/** A bot's state in words: the line under its name in its chat, and the text beside its avatar while it works. Structural, so it takes a `BotStanding` or any `{ why, count?, activity? }`. */
export function botStateLine(st: { why: BotStandingWhy; count?: number; activity?: string }): string {
  if (st.why === "step") return st.activity ? `Working: ${st.activity}` : STANDING_WORDS.working;
  if (st.why === "retry") return failedRunsWait(st.count ?? 1);
  if (st.why === "elsewhere") {
    const n = st.count ?? 1;
    return `${n} ${n === 1 ? "task" : "tasks"} running`;
  }
  return STANDING_WORDS[st.why];
}
