// What a bot's settings may hold, the same wherever a bot is made or edited: Bot Studio (ui/bot.ts), the worker's
// `agent.bot.create.v1`, and team bots added from the Portal (apps/portal/src/bots.ts, which the Portal server caps
// tighter). Editing a bot made anywhere else must never drop one of its scopes or cut its role.

export const BOT_LIMITS = {
  role: 500,
  instructions: 20_000,
  /** Action patterns a bot may be limited to, and the length of each. */
  scopes: 64,
  scope: 100,
} as const;

/** `notes.*`, `teamboard.task.create.v1`, `mcp:github.search`, `*`: the alphabet the Portal accepts for team bots. */
const SCOPE_RE = /^[A-Za-z0-9._\-*:]+$/;

export const isBotScope = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= BOT_LIMITS.scope && SCOPE_RE.test(v);
