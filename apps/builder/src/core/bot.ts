// The bot pack: a JSON file that describes the bots a team can set up from this app (persona, skills, triggers, handoffs).
// The field names are the ones Agent uses for a bot's triggers and handoff rules, so a pack can be copied across by hand.

export const TRIGGER_KINDS = ["schedule", "event", "webhook", "heartbeat", "mention"] as const;
export const HANDOFF_ON = ["always", "escalation", "keyword", "explicit"] as const;
export const PERSONA_PRESETS = ["concise", "thorough", "friendly", "skeptical", "custom"] as const;

export interface BotTriggerDef { id: string; kind: string; label: string; enabled: boolean; scheduleHint?: string }
export interface BotHandoffDef { id: string; on: string; target: string; keyword?: string; instruction?: string }
export interface BotDef {
  id: string;
  title: string;
  preset: string;
  instructions: string;
  skills: string[];
  triggers: BotTriggerDef[];
  handoffs: BotHandoffDef[];
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Read a bot pack. `problems` says, in words, everything that would stop someone setting the bots up. */
export function parseBotPack(text: string): { bots: BotDef[]; problems: string[] } {
  const problems: string[] = [];
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { return { bots: [], problems: [`The bot pack is not valid JSON: ${(e as Error).message}`] }; }
  const list = arr(rec(raw).bots);
  if (!list.length) return { bots: [], problems: ['The bot pack needs a "bots" list with at least one bot.'] };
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
    return { id, title: str(o.title), preset, instructions: str(persona.instructions), skills: arr(o.skills).map(String), triggers, handoffs };
  });
  return { bots, problems };
}
