// The bot pack: a JSON file that describes the bots a team can set up from this app (persona, skills, triggers, handoffs).
// The field names are the ones Agent uses for a bot's triggers and handoff rules, so a pack can be copied across by hand.
import { BOT_HUES, BOT_IDENTITY_LIMITS, botIconName, isOneGrapheme } from "@mini/types";

export const TRIGGER_KINDS = ["schedule", "event", "webhook", "heartbeat", "mention"] as const;
export const HANDOFF_ON = ["always", "escalation", "keyword", "explicit"] as const;
export const PERSONA_PRESETS = ["concise", "thorough", "friendly", "skeptical", "custom"] as const;
/** What a bot may do on its own, as the Agent names it: look only, ask before acting, or act freely. */
export const BOT_MODES = ["read", "ask", "full"] as const;
/** The pack versions the Agent takes in. */
export const BOT_PACK_SCHEMAS = ["mini.bot-pack/v1", "mini.bot-pack/v2"] as const;
// The most a bot's identity may hold: the shared numbers the Agent checks against too, so a pack made here is one the
// Agent takes whole.
export const IDENTITY_LIMITS = { ...BOT_IDENTITY_LIMITS, hues: BOT_HUES } as const;

export interface BotTriggerDef { id: string; kind: string; label: string; enabled: boolean; scheduleHint?: string }
export interface BotHandoffDef { id: string; on: string; target: string; keyword?: string; instruction?: string }
/** How a bot looks: the seed its avatar is drawn from, an optional hue and an optional one-character mark. */
export interface BotLookDef { seed?: string; hue?: number; glyph?: string; icon?: string }
/** Who the bot is to the person meeting it. Display only; the Agent keeps it under the bot's `identity`. */
export interface BotIdentityDef { tagline?: string; about?: string; greeting?: string; starters?: string[]; look?: BotLookDef }
export interface BotDef {
  id: string;
  title: string;
  preset: string;
  instructions: string;
  skills: string[];
  triggers: BotTriggerDef[];
  handoffs: BotHandoffDef[];
  mode?: string;
  identity?: BotIdentityDef;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The identity of one bot: each part that is valid is kept, each that is not is left out and named in `problems`. */
function readIdentity(v: unknown, at: string, problems: string[]): BotIdentityDef | undefined {
  if (v === undefined || v === null) return undefined;
  if (!v || typeof v !== "object" || Array.isArray(v)) { problems.push(`${at}.identity must be an object.`); return undefined; }
  const o = rec(v);
  const out: BotIdentityDef = {};
  for (const key of ["tagline", "about", "greeting"] as const) {
    if (o[key] === undefined || o[key] === null) continue;
    const text = o[key];
    if (typeof text !== "string") problems.push(`${at}.identity.${key} must be text.`);
    else if (text.trim().length > IDENTITY_LIMITS[key]) problems.push(`${at}.identity.${key} is longer than ${IDENTITY_LIMITS[key]} characters.`);
    else if (text.trim()) out[key] = text.trim();
  }
  if (o.starters !== undefined && o.starters !== null) {
    const list = o.starters;
    if (!Array.isArray(list)) problems.push(`${at}.identity.starters must be a list of messages.`);
    else if (list.length > IDENTITY_LIMITS.starters) problems.push(`${at}.identity.starters can hold at most ${IDENTITY_LIMITS.starters} messages.`);
    else if (list.some((x) => typeof x !== "string" || x.length > IDENTITY_LIMITS.starter)) problems.push(`${at}.identity.starters must be messages of at most ${IDENTITY_LIMITS.starter} characters.`);
    else {
      const starters = [...new Set((list as string[]).map((x) => x.trim()).filter(Boolean))];
      if (starters.length) out.starters = starters;
    }
  }
  if (o.look !== undefined && o.look !== null) {
    if (!o.look || typeof o.look !== "object" || Array.isArray(o.look)) problems.push(`${at}.identity.look must be an object.`);
    else {
      const l = rec(o.look);
      const look: BotLookDef = {};
      if (l.seed !== undefined && l.seed !== null) {
        if (typeof l.seed !== "string" || l.seed.length > IDENTITY_LIMITS.lookSeed) problems.push(`${at}.identity.look.seed must be text of at most ${IDENTITY_LIMITS.lookSeed} characters.`);
        else if (l.seed.trim()) look.seed = l.seed.trim();
      }
      if (l.hue !== undefined && l.hue !== null) {
        if (typeof l.hue === "number" && Number.isInteger(l.hue) && l.hue >= 0 && l.hue < IDENTITY_LIMITS.hues) look.hue = l.hue;
        else problems.push(`${at}.identity.look.hue must be a whole number from 0 to ${IDENTITY_LIMITS.hues - 1}.`);
      }
      if (l.icon !== undefined && l.icon !== null) {
        const icon = botIconName(l.icon);
        if (icon) look.icon = icon;
        else problems.push(`${at}.identity.look.icon must be the name of a bot icon: one word in small letters.`);
      }
      if (l.glyph !== undefined && l.glyph !== null) {
        if (typeof l.glyph === "string" && isOneGrapheme(l.glyph.trim())) look.glyph = l.glyph.trim();
        else if (typeof l.glyph !== "string" || l.glyph.trim()) problems.push(`${at}.identity.look.glyph must be one character or emoji.`);
      }
      if (Object.keys(look).length) out.look = look;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Whether a handoff rule would fire for a test message, and why, by the rules the Agent follows (bot-engine.ts):
 * `always` fires, `explicit` is only ever the bot's own choice, `escalation` follows a run that needs a person, and
 * `keyword` follows an answer that mentions the keyword. No model runs here, so the test message stands in for the run
 * and the answer.
 */
export function handoffCheck(rule: BotHandoffDef, message: string): { fires: boolean; why: string } {
  const said = message.toLowerCase();
  switch (rule.on) {
    case "always": return { fires: true, why: "Always: hands over every time." };
    case "explicit": return { fires: false, why: "Explicit: only the bot itself decides to hand over, so a test message never does." };
    case "escalation": {
      const asks = /human|person|help|escalat/i.test(message);
      return { fires: asks, why: asks ? "Escalation: your message needs a person, so it hands over." : "Escalation: nothing here needs a person, so no handoff." };
    }
    case "keyword": {
      const word = rule.keyword?.trim().toLowerCase();
      const hit = !!word && said.includes(word);
      return { fires: hit, why: hit ? `Keyword "${rule.keyword}": mentioned, so it hands over.` : `Keyword "${rule.keyword ?? ""}": not mentioned, so no handoff.` };
    }
    default: return { fires: false, why: `${rule.on}: not a rule the Agent knows, so no handoff.` };
  }
}

/** Read a bot pack. `problems` says, in words, everything that would stop someone setting the bots up. */
export function parseBotPack(text: string): { bots: BotDef[]; problems: string[] } {
  const problems: string[] = [];
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { return { bots: [], problems: [`The bot pack is not valid JSON: ${(e as Error).message}`] }; }
  const schema = rec(raw).schema;
  if (schema === undefined) problems.push(`The bot pack needs a "schema" of ${BOT_PACK_SCHEMAS.join(" or ")}.`);
  else if (!(BOT_PACK_SCHEMAS as readonly unknown[]).includes(schema)) problems.push(`The bot pack schema "${String(schema).slice(0, 60)}" is not one this app knows: use ${BOT_PACK_SCHEMAS.join(" or ")}.`);
  const list = arr(rec(raw).bots);
  if (!list.length) return { bots: [], problems: [...problems, 'The bot pack needs a "bots" list with at least one bot.'] };
  const seen = new Set<string>();
  const bots = list.map((b, i): BotDef => {
    const o = rec(b);
    const at = `bots[${i}]`;
    const id = str(o.id).trim();
    if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(id)) problems.push(`${at}.id must be lowercase letters, digits and dashes.`);
    else if (seen.has(id)) problems.push(`${at}.id ${id} is used twice.`);
    seen.add(id);
    if (!str(o.title).trim()) problems.push(`${at}.title is required.`);
    const persona = rec(o.persona);
    const preset = str(persona.preset) || "custom";
    if (!(PERSONA_PRESETS as readonly string[]).includes(preset)) problems.push(`${at}.persona.preset must be one of ${PERSONA_PRESETS.join(", ")}.`);
    if (!str(persona.instructions).trim()) problems.push(`${at}.persona.instructions is required: it is what the bot is told to be.`);
    if (o.mode !== undefined && !(BOT_MODES as readonly unknown[]).includes(o.mode)) problems.push(`${at}.mode must be ${BOT_MODES.slice(0, -1).join(", ")} or ${BOT_MODES[BOT_MODES.length - 1]}.`);
    const identity = readIdentity(o.identity, at, problems);
    const triggers = arr(o.triggers).map((t, k): BotTriggerDef => {
      const x = rec(t);
      if (!str(x.id).trim()) problems.push(`${at}.triggers[${k}].id is required.`);
      if (!(TRIGGER_KINDS as readonly string[]).includes(str(x.kind))) problems.push(`${at}.triggers[${k}].kind must be one of ${TRIGGER_KINDS.join(", ")}.`);
      if (str(x.kind) === "schedule" && !str(x.scheduleHint).trim()) problems.push(`${at}.triggers[${k}] is a schedule and needs a scheduleHint, like "Weekdays at 09:00".`);
      return { id: str(x.id), kind: str(x.kind), label: str(x.label) || str(x.id), enabled: x.enabled === true, ...(str(x.scheduleHint) ? { scheduleHint: str(x.scheduleHint) } : {}) };
    });
    const handoffs = arr(o.handoffs).map((hd, k): BotHandoffDef => {
      const x = rec(hd);
      if (!str(x.id).trim()) problems.push(`${at}.handoffs[${k}].id is required.`);
      if (!(HANDOFF_ON as readonly string[]).includes(str(x.on))) problems.push(`${at}.handoffs[${k}].on must be one of ${HANDOFF_ON.join(", ")}.`);
      if (str(x.on) === "keyword" && !str(x.keyword).trim()) problems.push(`${at}.handoffs[${k}] hands over on a keyword and needs the keyword.`);
      return { id: str(x.id), on: str(x.on), target: str(x.targetBotTitle) || str(x.targetBotId) || "a person", ...(str(x.keyword) ? { keyword: str(x.keyword) } : {}), ...(str(x.instruction) ? { instruction: str(x.instruction) } : {}) };
    });
    return { id, title: str(o.title), preset, instructions: str(persona.instructions), skills: arr(o.skills).map(String), triggers, handoffs, ...((BOT_MODES as readonly unknown[]).includes(o.mode) ? { mode: o.mode as string } : {}), ...(identity ? { identity } : {}) };
  });
  return { bots, problems };
}
