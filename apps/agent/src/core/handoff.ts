import type { ConversationSummary, ModelMessage } from "./types";
import { sameWorkspace } from "./workspaceId";

export function botInScope(bot: ConversationSummary, scope: { workspace?: string; project?: string }) {
  return bot.bot && !bot.archived && (!bot.projectWorkspace || sameWorkspace(bot.projectWorkspace, scope.workspace))
    && (!bot.projectId || bot.projectId === scope.project);
}

/** Resolve only a direct, unambiguous request. Never put the bot directory or its titles into the model prompt. */
export function namedHandoffBot(prompt: string, list: readonly ConversationSummary[], scope: { workspace?: string; project?: string }) {
  const name = /^\s*(?:please\s+)?ask\s+(?:the\s+)?([^\r\n]{1,120}?)\s+bot\s+(?:for|to|about)\b/i.exec(prompt)?.[1].trim().toLowerCase();
  if (!name) return; // No named request.
  if (!scope.workspace) return null;
  const matches = list.filter(c => botInScope(c, scope) && typeof c.title === "string" && c.title.trim().toLowerCase() === name);
  if (matches.length === 1 && /^[\w-]{1,128}$/.test(matches[0].id)) return matches[0].id;
  return null; // Named, but unavailable or ambiguous.
}

// Keep “provide the bot only …” and “only provide the bot …” in sync.
const sharingAction = /(?:give|tell|send|share|pass(?:\s+along)?|forward|provide|include)\s+(?:(?:(?:with|to)\s+)?(?:(?:the|my|this)\s+)?(?:bot|agent|assistant|it|them)\s+)?/.source;
const limited = new RegExp(String.raw`\b(?:${sharingAction}(?:only|just)\s+|only\s+${sharingAction})(?!me\b)`, "i");
export const hasSharingLimit = (prompt: string) => limited.test(prompt);
const identifier = /^(?:[\w-]+\s+){0,4}(?:id|identifier|number|reference|code)(?:\s+and\s+(?:(?:the|a)\s+)?(?:request|question)\s+for\s+([\w -]+))?$/i;
const refs = (value: string) => value.match(/(?<![\w-])(?:[a-z][a-z0-9]*-\d+|#?\d+)(?![\w-])/gi) ?? [];

/** A narrow sharing instruction applies to both model-written fields. Rebuild the message
 * from the person's words and a verified reference, or ask for clarification. */
export function handoffPayload(prompt: string, task: string, contextSummary: string, history: () => readonly ModelMessage[]) {
  const limit = limited.exec(prompt);
  if (!limit) return { task, contextSummary };
  const restriction = prompt.slice(limit.index + limit[0].length);
  const quoted = /^["“]([^"”]{1,8000})["”]/.exec(restriction);
  if (quoted) return { task: quoted[1], contextSummary: "" };
  const clause = restriction.split(/[.!?](?=\s|$)|\n/, 1)[0].trim()
    .replace(/\s(?:with|to) the (?:bot|agent|assistant)$/i, "").trimEnd();
  if (refs(clause)[0] === clause) return { task: clause, contextSummary: "" };
  const allowed = identifier.exec(clause);
  if (!allowed) return;
  const proposed = new Set(refs(`${task} ${contextSummary}`));
  if (proposed.size !== 1) return;
  const [ref] = proposed;
  // Numbers elsewhere in this instruction may be exclusions. For an indirect reference
  // require a single candidate in prior visible chat, ignoring reasoning and tool payloads.
  if (refs(prompt).length) return;
  const visible = new Set<string>();
  for (const { content } of history()) {
    const texts = typeof content === "string" ? [content] : content.flatMap(b => b.type === "text" ? [b.text] : []);
    for (const value of texts) for (const id of refs(value)) visible.add(id);
    if (visible.size > 1) return;
  }
  if (visible.size !== 1 || !visible.has(ref)) return;
  return { task: allowed[1] ? `Provide ${allowed[1]} for ${ref}.` : ref, contextSummary: "" };
}
