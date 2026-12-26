// Direct bot pack import from Builder to Mini's Agent (`agent.bot.import.v1`), keeping Builder 100% loosely coupled:
// validates the `.bot.json` pack locally first, invokes Agent when installed, and degrades cleanly to a `.bot.json`
// download when Agent is absent, turned off, or refuses overwriting an existing bot.
import { parseBotPack } from "./bot";
import type { Draft } from "./types";

export const AGENT_BOT_IMPORT = "agent.bot.import.v1";

export interface BotImportHost {
  invoke(action: string, input: unknown): Promise<unknown>;
}

export type BotImportResult =
  | { ok: true; imported: number; titles: string[]; botIds: string[]; message: string }
  | {
      ok: false;
      fallback: "download" | "open-agent" | "fix";
      unavailable?: true;
      exists?: true;
      message: string;
    };

/** Whether this draft has a `.bot.json` pack that can be sent to Agent or downloaded. */
export function canSendBot(draft: Pick<Draft, "surfaces" | "files">): boolean {
  return draft.surfaces.includes("bot") && typeof draft.files.bot === "string" && draft.files.bot.trim().length > 0;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const errCode = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "");
const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e ?? ""));

/** Send a Builder `.bot.json` pack straight to Agent, or return plain-English fallback guidance. */
export async function sendBotToAgent(botJson: string, host: BotImportHost): Promise<BotImportResult> {
  const raw = typeof botJson === "string" ? botJson.trim() : "";
  if (!raw) {
    return { ok: false, fallback: "fix", message: "There is no bot pack to send yet." };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, fallback: "fix", message: `The bot pack is not valid JSON: ${errMessage(e)}` };
  }
  const schema = isObj(json) ? json.schema : undefined;
  let fallbackTitle = "Your bot";
  let fallbackCount = 1;
  if (schema === "mini.bot-pack/v2") {
    const bots = isObj(json) && Array.isArray(json.bots) ? json.bots.filter(isObj) : [];
    if (bots.length === 0) {
      return { ok: false, fallback: "fix", message: 'The bot pack needs a "bots" list with at least one bot.' };
    }
    fallbackCount = bots.length;
    if (typeof bots[0]?.title === "string" && bots[0].title.trim()) fallbackTitle = bots[0].title.trim();
  } else {
    const parsed = parseBotPack(raw);
    if (parsed.problems.length > 0 || parsed.bots.length === 0) {
      return {
        ok: false,
        fallback: "fix",
        message: parsed.problems[0] ?? "Fix the bot pack first before adding it to Agent.",
      };
    }
    fallbackCount = parsed.bots.length;
    if (parsed.bots[0]?.title) fallbackTitle = parsed.bots[0].title;
  }

  try {
    const answer = await host.invoke(AGENT_BOT_IMPORT, { pack: raw });
    if (!isObj(answer)) {
      return {
        ok: false,
        fallback: "download",
        message: "Agent answered something unexpected. Download the .bot.json file and import it on Agent's Bots page instead.",
      };
    }
    if (answer.ok !== true) {
      const errors = Array.isArray(answer.errors) ? answer.errors.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
      return {
        ok: false,
        fallback: "fix",
        message: errors[0] ?? "Agent could not import this bot pack. Check the Bot file and try again.",
      };
    }
    const plan = Array.isArray(answer.plan) ? answer.plan.filter(isObj) : [];
    const titles = plan.map((p) => (typeof p.title === "string" && p.title.trim() ? p.title.trim() : "")).filter(Boolean);
    const botIds = plan.map((p) => (typeof p.botId === "string" && p.botId.trim() ? p.botId.trim() : "")).filter(Boolean);
    const imported = typeof answer.imported === "number" && answer.imported > 0 ? Math.floor(answer.imported) : Math.max(1, titles.length || fallbackCount);
    const first = titles[0] ?? fallbackTitle;
    const message = imported === 1 ? `Added “${first}” to Agent.` : `Added ${imported} bots to Agent.`;
    return { ok: true, imported, titles, botIds, message };
  } catch (e) {
    const code = errCode(e);
    const msg = errMessage(e);
    if (code === "not_found" || code === "capability_not_granted" || code === "capability_not_declared") {
      return {
        ok: false,
        unavailable: true,
        fallback: "download",
        message: "Agent is not installed or turned off here. Download the .bot.json file to keep or import later.",
      };
    }
    const detail = (e as { detail?: { reason?: unknown } } | null)?.detail;
    if (code === "forbidden" && (detail?.reason === "owner_only" || /already here/i.test(msg))) {
      return {
        ok: false,
        exists: true,
        fallback: "open-agent",
        message: "A bot with this name is already in Agent. Download the .bot.json file and import it on Agent's Bots page to update it, or rename this bot.",
      };
    }
    return {
      ok: false,
      fallback: "download",
      message: "Couldn't reach Agent right now. Download the .bot.json file instead.",
    };
  }
}
