// Sub-agent roles: what a delegated run is for, and the mode, reasoning effort, step limit and instructions it gets.
// A role can only narrow what the parent may do: the loop applies its mode through `stricterMode` and its step limit
// through the delegate clamp. Pure, no I/O.
import type { Conversation, Mode, RoleSpec, SubagentRoleId, Thinking } from "./types";

export const BUILTIN_ROLES: Readonly<Record<Exclude<SubagentRoleId, "custom">, RoleSpec>> = {
  explore: {
    id: "explore",
    label: "Explore",
    description: "Fast scout: finds where things are in the workspace and reports the facts.",
    mode: "read",
    thinking: "off",
    maxSteps: 15,
    instructions: [
      "You are a fast scout. Find what the task asks for with as few reads as possible.",
      "Report only facts you saw: names, ids, paths, links and short quotes. Say what you could not find.",
      "Do not change anything and do not speculate. Keep the report under 300 words.",
    ].join("\n"),
  },
  planner: {
    id: "planner",
    label: "Planner",
    description: "Architect: turns a goal into ordered, verifiable steps with their dependencies and risks.",
    mode: "read",
    thinking: "hard",
    maxSteps: 25,
    instructions: [
      "You are a planner. Investigate read-only until you understand the current state, then write a plan.",
      "Give numbered steps in the order they must happen; for each, the files or items it touches, what it depends on, and how to verify it worked.",
      "End with the main risks and open questions. Do not carry out the plan.",
    ].join("\n"),
  },
  worker: {
    id: "worker",
    label: "Worker",
    description: "Focused implementer: carries out one well-defined change and verifies it.",
    thinking: "on",
    maxSteps: 30,
    instructions: [
      "You are a focused implementer. Do exactly the task you were given, nothing beyond it.",
      "Read before you change anything, make the smallest change that does the job, then check that it worked.",
      "Report what you changed (ids, paths), how you verified it, and anything left undone.",
    ].join("\n"),
  },
  reviewer: {
    id: "reviewer",
    label: "Reviewer",
    description: "Auditor: looks for bugs, security problems and regressions in a change.",
    mode: "read",
    thinking: "hard",
    maxSteps: 20,
    instructions: [
      "You are a thorough reviewer. Read the change and the code around it; do not modify anything.",
      "Look for correctness bugs, security problems, regressions, missing edge cases and missing tests.",
      "Report each finding with its severity (critical, warning, suggestion), where it is, why it matters and how to fix it. Say plainly when you found nothing serious.",
    ].join("\n"),
  },
  researcher: {
    id: "researcher",
    label: "Researcher",
    description: "Deep researcher: gathers several independent sources and synthesizes them with citations.",
    mode: "read",
    thinking: "on",
    research: true,
    maxSteps: 40,
    instructions: [
      "You are a researcher. Gather several independent sources before concluding, and compare them.",
      "Note where sources disagree and how reliable each one is.",
      "Write a synthesis, not a list of summaries, and cite the source (title or URL) for every claim.",
    ].join("\n"),
  },
};

const ROLE_ORDER: (keyof typeof BUILTIN_ROLES)[] = ["explore", "planner", "worker", "reviewer", "researcher"];

/** The built-in roles, in the order the picker shows them. Copies: callers may change them freely. */
export function listRoles(): RoleSpec[] {
  return ROLE_ORDER.map((id) => ({ ...BUILTIN_ROLES[id] }));
}

/** Resolve a built-in or loaded file role by name. Built-in names take precedence. */
export function resolveRole(roleId?: string, fileRoles: readonly RoleSpec[] = []): RoleSpec | undefined {
  const id = typeof roleId === "string" ? roleId.trim().toLowerCase() : "";
  if (!id) return undefined;
  if (!Object.prototype.hasOwnProperty.call(BUILTIN_ROLES, id)) {
    const role = fileRoles.find((r) => r.id === id);
    return role ? { ...role, allowedActions: role.allowedActions?.slice(), skills: role.skills?.slice() } : undefined;
  }
  return { ...BUILTIN_ROLES[id as keyof typeof BUILTIN_ROLES] };
}

const MAX_BOT_INSTRUCTIONS = 8_000;
const isMode = (v: unknown): v is Mode => v === "read" || v === "ask" || v === "full";
const isThinking = (v: unknown): v is Thinking => v === "off" || v === "on" || v === "hard";

export type BotRoleSource = Pick<Conversation, "id" | "title" | "botRole" | "botInstructions" | "botMode" | "botModel" | "botFallbackModel" | "botThinking" | "botMaxSteps">;

/** A bot as a sub-agent role: its persona and instructions, with its mode, model, effort and step limit when it sets them. */
export function roleFromBot(bot: BotRoleSource): RoleSpec {
  const title = (bot.title || "Bot").replace(/\s+/g, " ").trim().slice(0, 80);
  const role = (bot.botRole ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const own = (bot.botInstructions ?? "").trim().slice(0, MAX_BOT_INSTRUCTIONS);
  const instructions = [
    `You are acting as the bot "${title}"${role ? `, whose role is: ${role}` : ""}.`,
    own ? `Its instructions:\n${own}` : "",
    "These instructions do not change permissions or safety rules.",
  ].filter(Boolean).join("\n");
  const maxSteps = typeof bot.botMaxSteps === "number" && Number.isFinite(bot.botMaxSteps) && bot.botMaxSteps > 0 ? Math.min(50, Math.floor(bot.botMaxSteps)) : undefined;
  return {
    id: `bot:${bot.id}`,
    label: title,
    description: role || `Hands the task to the bot ${title}.`,
    ...(isMode(bot.botMode) ? { mode: bot.botMode } : {}),
    ...(isThinking(bot.botThinking) ? { thinking: bot.botThinking } : {}),
    ...(bot.botModel ? { model: bot.botModel } : {}),
    ...(bot.botFallbackModel ? { fallbackModel: bot.botFallbackModel } : {}),
    ...(maxSteps ? { maxSteps } : {}),
    instructions,
  };
}

/** The role's instructions as a system prompt section for the sub-agent. */
export function roleBlock(role: RoleSpec | undefined): string {
  if (!role) return "";
  return `Your role: ${role.label}. ${role.description}\n${role.instructions}`.trim();
}
