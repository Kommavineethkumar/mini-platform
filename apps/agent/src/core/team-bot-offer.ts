// One of the team's published bots, suggested when the person keeps asking for the work it does (core/bot-offer.ts decides when
// a bot is offered at all). The portal lists only the bots this person may use (`GET /orgs/{o}/bots`); this file reads that
// answer, picks the one that does this work, and says in words what adding it means.
//
// Everything in it is another person's text: it is checked against the limits every bot is held to, shown as text, and never
// put in a prompt. What is added is exactly what was shown, through the action the Portal's own "Add to my agent" uses. Pure.
import { BOT_LIMITS, BOT_NAME_MAX, isBotScope, parseBotIdentity } from "./bot-limits";
import type { BotMatch, BotProposal } from "./bot-offer";
import { SAME_WORK } from "./bot-offer";
import { contentSet, overlap } from "./memory/text";
import { looksUnsafe } from "./skillDraft";
import { matchesAllowedAction } from "./tools";
import type { ActionInfo, BotIdentity, Conversation } from "./types";

/** A published bot as this file keeps it: only known fields, each inside the limits. */
export interface TeamBot {
  id: string;
  name: string;
  role: string;
  instructions: string;
  mode: "read" | "ask";
  /** Its published action patterns; empty when it was published without a limit. */
  scopes: string[];
  model?: string;
  scheduleHint?: string;
  identity?: BotIdentity;
  /** Who published it, and the organisation it is published in. */
  publisher?: string;
  org: string;
}

export interface TeamBotOffer {
  bot: TeamBot;
  /** What it may change things with, in words. `anything`: it was published without a limit. */
  uses: { anything: boolean; names: string[] };
}

/** At most this many of an answer's bots are looked at (the portal keeps 100 an organisation). */
const MAX_LISTED = 200;
const PUBLISHER_MAX = 80;
/** Words a team bot must share with the request: one shared word ("mail") says too little about a bot the person has never met. */
const SHARED_WORDS = 2;

/** Characters that turn text round or cannot be seen: instructions holding one would not read the way they run. */
const HIDDEN = /[\u202a-\u202e\u2066-\u2069\u{e0000}-\u{e007f}]/u;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** One line with no control or direction characters, cut to `max`: a name cannot break out of its sentence or turn it round. */
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim()].slice(0, max).join("").trim() : "");

/**
 * Whether an organisation shares bots, as `GET /orgs/{o}` says (`sharedBots`, the value in force). Anything but a plain yes, an
 * older portal's silence included, is no.
 */
export const sharesBots = (answer: unknown): boolean => isObj(answer) && isObj(answer.org) && answer.org.sharedBots === true;

/**
 * The bots in a `GET /orgs/{o}/bots` answer. One whose instructions or actions are over the limits or not what a bot may hold is
 * left out whole: cut instructions could say something else, and a dropped pattern could leave a bot with no limit at all.
 */
export function readTeamBots(answer: unknown, org: unknown): TeamBot[] {
  const out: TeamBot[] = [];
  for (const b of (isObj(answer) && Array.isArray(answer.bots) ? answer.bots : []).slice(0, MAX_LISTED)) {
    if (!isObj(b) || typeof b.id !== "string" || !b.id || typeof b.instructions !== "string") continue;
    const name = line(b.name, BOT_NAME_MAX), role = line(b.role, BOT_LIMITS.role), instructions = b.instructions.trim();
    const listed = b.allowedActions ?? [];
    if (!name || !instructions || instructions.length > BOT_LIMITS.instructions || HIDDEN.test(instructions) || looksUnsafe(`${name}\n${role}\n${instructions}`)) continue;
    if (!Array.isArray(listed) || listed.length > BOT_LIMITS.scopes || !listed.every(isBotScope)) continue;
    const model = typeof b.recommendedModel === "string" && b.recommendedModel.length <= BOT_LIMITS.model && !/\s/.test(b.recommendedModel) ? b.recommendedModel : "";
    const hint = line(b.scheduleHint, BOT_LIMITS.scheduleHint), tagline = line(b.tagline, BOT_LIMITS.tagline);
    // A look the Agent would refuse is left out alone: the bot then wears the face drawn from its own id.
    const look = parseBotIdentity({ look: b.look });
    const identity: BotIdentity = { ...(tagline ? { tagline } : {}), ...(look.ok && look.value?.look ? { look: look.value.look } : {}) };
    const publisher = isObj(b.createdByUser) ? line(b.createdByUser.name, PUBLISHER_MAX) : "";
    out.push({
      id: b.id, name, role, instructions, mode: b.defaultMode === "read" ? "read" : "ask", scopes: [...new Set(listed)], org: line(org, PUBLISHER_MAX),
      ...(model ? { model } : {}), ...(hint ? { scheduleHint: hint } : {}), ...(tagline || identity.look ? { identity } : {}), ...(publisher ? { publisher } : {}),
    });
  }
  return out;
}

/** What adding it gives `agent.bot.create.v1`: the same input the Portal's "Add to my agent" sends (apps/portal/src/bots.ts, `agentBotInput`). */
export function teamBotInput(b: TeamBot): Record<string, unknown> {
  return {
    title: b.name, botRole: b.role, botInstructions: b.instructions, botMode: b.mode,
    ...(b.model ? { botModel: b.model } : {}), ...(b.scopes.length ? { botAllowedActions: b.scopes } : {}),
    ...(b.scheduleHint ? { scheduleHint: b.scheduleHint } : {}), ...(b.identity ? { identity: b.identity } : {}),
  };
}

/** Its patterns in the words the actions have here. Reading is never limited by them, so only what changes something is named. */
function usesOf(scopes: readonly string[], actions: readonly ActionInfo[]): TeamBotOffer["uses"] {
  if (!scopes.length || scopes.includes("*")) return { anything: true, names: [] };
  const names = new Set<string>();
  for (const s of scopes) {
    for (const a of actions) {
      if (a.sideEffect === "none" || !matchesAllowedAction(a, [s])) continue;
      // `notes.*` is everything one app can do: its name says it better than twenty titles.
      names.add(/^[^.*]+\.\*$/.test(s) && a.appName ? `everything in ${a.appName}` : a.title?.trim() || a.id);
    }
  }
  return { anything: false, names: [...names] };
}

export interface TeamBotInput {
  /** The bot Mini would make for this work: what is asked, and the actions the earlier runs needed. */
  proposal: Pick<BotProposal, "prompt" | "scopes">;
  bots: readonly TeamBot[];
  actions: readonly ActionInfo[];
  mine: readonly Pick<Conversation, "id" | "title" | "botRole" | "botInstructions" | "archived">[];
}

const same = (a: string | undefined, b: string | undefined) => !!a?.trim() && a.trim().toLowerCase() === b?.trim().toLowerCase();

/** The team's bot that does this work and could do it here, the person's own copy of it when they have one, or nothing. */
export function teamBotFor(i: TeamBotInput): TeamBotOffer | BotMatch | undefined {
  const words = contentSet(i.proposal.prompt);
  const known = i.actions.filter((a) => i.proposal.scopes.includes(a.id));
  const best = i.bots
    .filter((b) => i.proposal.scopes.length === 0 || (b.mode === "ask" && (!b.scopes.length || known.every((a) => matchesAllowedAction(a, b.scopes)))))
    .map((b) => {
      const own = contentSet([b.name, b.role, b.identity?.tagline].filter(Boolean).join(" "));
      return { b, score: overlap(words, own), shared: [...own].filter((w) => words.has(w)).length };
    })
    .filter((x) => x.score >= SAME_WORK && x.shared >= SHARED_WORDS)
    .sort((a, z) => z.score - a.score || z.shared - a.shared)[0]?.b;
  if (!best) return undefined;
  const copy = i.mine.find((m) => same(m.botInstructions, best.instructions) || (same(m.title, best.name) && same(m.botRole, best.role)));
  // A copy they put away is an answer too: neither it nor the team's bot is brought up again.
  if (copy) return copy.archived ? undefined : { kind: "existing", id: copy.id, name: copy.title, prompt: i.proposal.prompt };
  return { bot: best, uses: usesOf(best.scopes, i.actions) };
}
