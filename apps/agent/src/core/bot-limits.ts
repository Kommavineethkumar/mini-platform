// What a bot's settings may hold, the same wherever a bot is made or edited: Bot Studio (ui/bot.ts), the worker's
// `agent.bot.create.v1`, and team bots added from the Portal (apps/portal/src/bots.ts, which the Portal server caps
// tighter). Editing a bot made anywhere else must never drop one of its scopes or cut its role.
import { BOT_HUES, BOT_IDENTITY_LIMITS, botIconName, firstGrapheme } from "@mini/types";
import type { BotHandoffRule, BotIdentity, BotLook, BotPersonaPreset, BotTrigger, BotTriggerKind } from "./types";

/** How long a bot's name may be. */
export const BOT_NAME_MAX = 80;

export const BOT_LIMITS = {
  role: 500,
  instructions: 20_000,
  /** Action patterns a bot may be limited to, and the length of each. */
  scopes: 64,
  scope: 100,
  /** Skills a bot loads, and the length of each name. */
  skills: 32,
  skill: 300,
  triggers: 16,
  handoffs: 8,
  model: 200,
  triggerPrompt: 20_000,
  triggerLabel: 120,
  scheduleHint: 2000,
  eventTopic: 200,
  stopCondition: 2000,
  /** Keys of a trigger's payload filter, and the length of each key and value. */
  filterKeys: 32,
  filterKey: 200,
  filterValue: 500,
  handoffInstruction: 2000,
  handoffKeyword: 200,
  /** A handoff's prompt template (`{{output}}`, `{{bot.title}}`, `{{run.id}}`, `{{run.status}}`, `{{payload}}`). */
  handoffTemplate: 4000,
  /** Substrings a handoff's `whenContains` / `whenNotContains` may list, and the length of each. */
  handoffMatchers: 8,
  handoffMatcher: 200,
  /** An IANA time zone name (`America/Los_Angeles`). */
  timeZone: 64,
  id: 100,
  /** A bot's identity (tagline, about, greeting, starters, look seed): the numbers the Builder and the Portal also check against. */
  ...BOT_IDENTITY_LIMITS,
} as const;

/** Inclusive numeric bounds of a bot's run settings. */
export const BOT_BOUNDS = {
  maxSteps: { min: 1, max: 200 },
  /** 0 turns the limit off. */
  tokenBudget: { min: 0, max: 10_000_000 },
  /** 0 turns the limit off. */
  maxRunsPerHour: { min: 0, max: 120 },
  circuitThreshold: { min: 1, max: 20 },
  /** Bot-to-bot handoffs one chain may make; a rule may lower it, never raise it. */
  maxHops: { min: 1, max: 3 },
} as const;

export type BotBound = keyof typeof BOT_BOUNDS;

export const DEFAULT_CIRCUIT_THRESHOLD = 3;
export const MAX_HANDOFF_HOPS = BOT_BOUNDS.maxHops.max;
/** Alias of `MAX_HANDOFF_HOPS` under the name the v3 engine docs use. */
export const MAX_BOT_HANDOFF_HOPS = MAX_HANDOFF_HOPS;

export const BOT_PERSONAS: readonly BotPersonaPreset[] = ["concise", "thorough", "friendly", "skeptical", "custom"];
export const BOT_TRIGGER_KINDS: readonly BotTriggerKind[] = ["schedule", "event", "webhook", "heartbeat", "mention"];
const HANDOFF_ON: readonly BotHandoffRule["on"][] = ["always", "escalation", "keyword", "explicit"];
const HANDOFF_STATUS: readonly NonNullable<BotHandoffRule["whenStatus"]>[] = ["any", "success", "error"];

/** Whether `tz` names a time zone this runtime knows (`Intl.DateTimeFormat` accepts it). */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz.trim() || tz.length > BOT_LIMITS.timeZone) return false;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

/** `notes.*`, `teamboard.task.create.v1`, `mcp:github.search`, `*`: the alphabet the Portal accepts for team bots. */
const SCOPE_RE = /^[A-Za-z0-9._\-*:]+$/;
/** Ids of triggers and handoff rules, and the bots a rule points at. */
const ID_RE = /^[A-Za-z0-9._:-]+$/;

export const isBotScope = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= BOT_LIMITS.scope && SCOPE_RE.test(v);
export const isBotPersona = (v: unknown): v is BotPersonaPreset => typeof v === "string" && (BOT_PERSONAS as readonly string[]).includes(v);
export const isBotTriggerKind = (v: unknown): v is BotTriggerKind => typeof v === "string" && (BOT_TRIGGER_KINDS as readonly string[]).includes(v);

/** The value as an integer inside its bound, or an error message when it is not a whole number in range. */
export function checkBotBound(kind: BotBound, v: unknown): { ok: true; value: number } | { ok: false; error: string } {
  const { min, max } = BOT_BOUNDS[kind];
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) return { ok: false, error: `${kind} must be a whole number from ${min} to ${max}` };
  return { ok: true, value: v };
}

/** The value clamped into its bound; `fallback` when it is not a finite number. For reading stored settings. */
export function clampBotBound(kind: BotBound, v: unknown, fallback: number): number {
  const { min, max } = BOT_BOUNDS[kind];
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : fallback;
  return Math.max(min, Math.min(max, n));
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const optStr = (o: Record<string, unknown>, k: string, max: number): Parsed<string | undefined> => {
  const v = o[k];
  if (v === undefined || v === null) return { ok: true, value: undefined };
  if (typeof v !== "string" || v.length > max) return { ok: false, error: `${k} must be text of at most ${max} characters` };
  const t = v.trim();
  return { ok: true, value: t || undefined };
};

/** Skill names a bot loads: trimmed, deduplicated, at most `BOT_LIMITS.skills`. */
export function parseBotSkills(v: unknown): Parsed<string[]> {
  if (!Array.isArray(v) || v.length > BOT_LIMITS.skills) return { ok: false, error: `skills must be a list of at most ${BOT_LIMITS.skills} names` };
  const out: string[] = [];
  for (const raw of v) {
    const s = typeof raw === "string" ? raw.trim().replace(/^\//, "") : "";
    if (!s || s.length > BOT_LIMITS.skill) return { ok: false, error: `each skill must be a name of 1 to ${BOT_LIMITS.skill} characters` };
    if (!out.includes(s)) out.push(s);
  }
  return { ok: true, value: out };
}

/**
 * A bot's triggers as given by a caller: known fields only, every text bounded, ids unique (made when missing).
 * Fields the engine keeps (`lastFiredAt`, `lastStatus`, `fireCount`) are never taken from the caller.
 */
export function parseBotTriggers(v: unknown, newId: (prefix: string) => string): Parsed<BotTrigger[]> {
  if (!Array.isArray(v) || v.length > BOT_LIMITS.triggers) return { ok: false, error: `triggers must be a list of at most ${BOT_LIMITS.triggers}` };
  const out: BotTrigger[] = [];
  for (const [i, raw] of v.entries()) {
    const at = `triggers[${i}]`;
    if (!isObj(raw)) return { ok: false, error: `${at} must be an object` };
    if (!isBotTriggerKind(raw.kind)) return { ok: false, error: `${at}.kind must be one of ${BOT_TRIGGER_KINDS.join(", ")}` };
    const id = optStr(raw, "id", BOT_LIMITS.id);
    if (!id.ok || (id.value && !ID_RE.test(id.value))) return { ok: false, error: `${at}.id must be letters, digits and . _ : - (at most ${BOT_LIMITS.id})` };
    const fields = {
      label: optStr(raw, "label", BOT_LIMITS.triggerLabel),
      scheduleHint: optStr(raw, "scheduleHint", BOT_LIMITS.scheduleHint),
      eventTopic: optStr(raw, "eventTopic", BOT_LIMITS.eventTopic),
      stopCondition: optStr(raw, "stopCondition", BOT_LIMITS.stopCondition),
      prompt: optStr(raw, "prompt", BOT_LIMITS.triggerPrompt),
    };
    for (const [k, f] of Object.entries(fields)) if (!f.ok) return { ok: false, error: `${at}.${k}: ${f.error}` };
    if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") return { ok: false, error: `${at}.enabled must be true or false` };
    if (raw.timeZone !== undefined && raw.timeZone !== null && raw.timeZone !== "" && !isValidTimeZone(raw.timeZone)) return { ok: false, error: `${at}.timeZone must be an IANA time zone name such as America/New_York` };
    const timeZone = raw.kind === "schedule" && isValidTimeZone(raw.timeZone) ? raw.timeZone.trim() : undefined;
    if (raw.missedPolicy !== undefined && !["skip", "once", "each", "run_once"].includes(raw.missedPolicy as string)) return { ok: false, error: `${at}.missedPolicy must be skip, once or each` };
    if (raw.missedCap !== undefined && (typeof raw.missedCap !== "number" || !Number.isInteger(raw.missedCap) || raw.missedCap < 1 || raw.missedCap > 100)) return { ok: false, error: `${at}.missedCap must be a whole number from 1 to 100` };
    if (raw.limitPolicy !== undefined && raw.limitPolicy !== "wait" && raw.limitPolicy !== "skip") return { ok: false, error: `${at}.limitPolicy must be wait or skip` };
    let filter: Record<string, string> | undefined;
    if (raw.filter !== undefined) {
      const entries = isObj(raw.filter) ? Object.entries(raw.filter) : undefined;
      if (!entries || entries.length > BOT_LIMITS.filterKeys || entries.some(([k, x]) => !k || k.length > BOT_LIMITS.filterKey || typeof x !== "string" || x.length > BOT_LIMITS.filterValue)) {
        return { ok: false, error: `${at}.filter must map at most ${BOT_LIMITS.filterKeys} payload paths to text values` };
      }
      if (entries.length) filter = Object.fromEntries(entries as [string, string][]);
    }
    const tid = id.value ?? newId("trg");
    if (out.some((t) => t.id === tid)) return { ok: false, error: `${at}.id ${tid} is used twice` };
    const val = (f: Parsed<string | undefined>) => (f.ok ? f.value : undefined);
    const label = val(fields.label);
    const scheduleHint = val(fields.scheduleHint);
    const eventTopic = val(fields.eventTopic);
    const stopCondition = val(fields.stopCondition);
    const prompt = val(fields.prompt);
    out.push({
      id: tid,
      kind: raw.kind,
      label: label ?? `${raw.kind[0]!.toUpperCase()}${raw.kind.slice(1)} trigger`,
      enabled: raw.enabled !== false,
      ...(scheduleHint ? { scheduleHint } : {}),
      ...(timeZone ? { timeZone } : {}),
      ...(eventTopic ? { eventTopic } : {}),
      ...(filter ? { filter } : {}),
      ...(stopCondition ? { stopCondition } : {}),
      ...(raw.missedPolicy ? { missedPolicy: raw.missedPolicy as BotTrigger["missedPolicy"] } : {}),
      ...(raw.missedPolicy === "each" && typeof raw.missedCap === "number" ? { missedCap: raw.missedCap } : {}),
      ...(raw.limitPolicy ? { limitPolicy: raw.limitPolicy as BotTrigger["limitPolicy"] } : {}),
      ...(prompt ? { prompt } : {}),
    });
  }
  return { ok: true, value: out };
}

/** Whether two triggers say the same (all but whether they are on, and what the engine counts on them). */
export function sameTriggerContent(a: BotTrigger, b: BotTrigger): boolean {
  const said = (t: BotTrigger) => JSON.stringify([t.kind, t.label, t.scheduleHint ?? "", t.timeZone ?? "", t.eventTopic ?? "", t.filter ?? {}, t.stopCondition ?? "", t.missedPolicy ?? "", t.missedCap ?? 0, t.limitPolicy ?? "", t.prompt ?? ""]);
  return said(a) === said(b);
}

/**
 * Triggers saved by the owner (Bot Studio, the owner's import): one that says what it said before keeps who made it
 * (`createdBy`), so saving a bot never makes an app's words the owner's; one the owner changed is the owner's from now on.
 */
export function keepTriggerMakers(next: BotTrigger[] | undefined, prior: readonly BotTrigger[] | undefined): BotTrigger[] | undefined {
  if (!next || !prior?.some((t) => t.createdBy)) return next;
  return next.map((t) => {
    const { createdBy: _c, ...plain } = t;
    const was = prior.find((p) => p.id === t.id);
    return was?.createdBy && sameTriggerContent(was, t) ? { ...plain, createdBy: was.createdBy } : plain;
  });
}

/** Triggers made by `by` (anyone but the owner), marked as theirs. */
export const markTriggerMaker = (list: BotTrigger[], by: string | undefined): BotTrigger[] => (by ? list.map((t) => ({ ...t, createdBy: by.slice(0, 120) })) : list);

/** A list of handoff output matchers (`whenContains` / `whenNotContains`): trimmed, deduplicated, bounded. */
function parseMatchers(v: unknown, at: string): Parsed<string[] | undefined> {
  if (v === undefined || v === null) return { ok: true, value: undefined };
  const list = typeof v === "string" ? [v] : v;
  if (!Array.isArray(list) || list.length > BOT_LIMITS.handoffMatchers) return { ok: false, error: `${at} must be a list of at most ${BOT_LIMITS.handoffMatchers} texts` };
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== "string" || raw.length > BOT_LIMITS.handoffMatcher) return { ok: false, error: `${at} entries must be text of at most ${BOT_LIMITS.handoffMatcher} characters` };
    const t = raw.trim();
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return { ok: true, value: out.length ? out : undefined };
}

/**
 * A bot's handoff rules as given by a caller. `maxHops` is held to `BOT_BOUNDS.maxHops`; a keyword rule needs its keyword.
 * `on: "success"` / `on: "error"` (as packs and hand-written JSON say it) become `{ on: "always", whenStatus }`.
 * Conditions (`whenContains`, `whenNotContains`, `whenJson`) and the prompt `template` are bounded like trigger filters.
 */
export function parseBotHandoffs(v: unknown, newId: (prefix: string) => string): Parsed<BotHandoffRule[]> {
  if (!Array.isArray(v) || v.length > BOT_LIMITS.handoffs) return { ok: false, error: `handoffs must be a list of at most ${BOT_LIMITS.handoffs}` };
  const out: BotHandoffRule[] = [];
  for (const [i, raw] of v.entries()) {
    const at = `handoffs[${i}]`;
    if (!isObj(raw)) return { ok: false, error: `${at} must be an object` };
    const target = typeof raw.targetBotId === "string" ? raw.targetBotId.trim() : "";
    if (!target || target.length > BOT_LIMITS.model || !ID_RE.test(target)) return { ok: false, error: `${at}.targetBotId must be a bot's conversation id` };
    let on: unknown = raw.on ?? "explicit";
    let whenStatus: unknown = raw.whenStatus;
    if (on === "success" || on === "error") {
      if (whenStatus !== undefined && whenStatus !== "any" && whenStatus !== on) return { ok: false, error: `${at}.whenStatus contradicts on: ${String(on)}` };
      whenStatus = on;
      on = "always";
    }
    if (!(HANDOFF_ON as readonly unknown[]).includes(on)) return { ok: false, error: `${at}.on must be one of ${[...HANDOFF_ON, "success", "error"].join(", ")}` };
    if (whenStatus !== undefined && !(HANDOFF_STATUS as readonly unknown[]).includes(whenStatus)) return { ok: false, error: `${at}.whenStatus must be one of ${HANDOFF_STATUS.join(", ")}` };
    const id = optStr(raw, "id", BOT_LIMITS.id);
    if (!id.ok || (id.value && !ID_RE.test(id.value))) return { ok: false, error: `${at}.id must be letters, digits and . _ : - (at most ${BOT_LIMITS.id})` };
    const title = optStr(raw, "targetBotTitle", BOT_LIMITS.triggerLabel);
    const keyword = optStr(raw, "keyword", BOT_LIMITS.handoffKeyword);
    const instruction = optStr(raw, "instruction", BOT_LIMITS.handoffInstruction);
    const template = optStr(raw, "template", BOT_LIMITS.handoffTemplate);
    for (const [k, f] of Object.entries({ targetBotTitle: title, keyword, instruction, template })) if (!f.ok) return { ok: false, error: `${at}.${k}: ${f.error}` };
    const kw = keyword.ok ? keyword.value : undefined;
    if (on === "keyword" && !kw) return { ok: false, error: `${at}.keyword is required when on is keyword` };
    if (raw.maxHops !== undefined && (typeof raw.maxHops !== "number" || !Number.isInteger(raw.maxHops) || raw.maxHops < 1)) return { ok: false, error: `${at}.maxHops must be a whole number of at least 1` };
    const contains = parseMatchers(raw.whenContains, `${at}.whenContains`);
    if (!contains.ok) return contains;
    const notContains = parseMatchers(raw.whenNotContains, `${at}.whenNotContains`);
    if (!notContains.ok) return notContains;
    let whenJson: Record<string, string> | undefined;
    if (raw.whenJson !== undefined && raw.whenJson !== null) {
      const entries = isObj(raw.whenJson) ? Object.entries(raw.whenJson) : undefined;
      if (!entries || entries.length > BOT_LIMITS.filterKeys || entries.some(([k, x]) => !k || k.length > BOT_LIMITS.filterKey || typeof x !== "string" || x.length > BOT_LIMITS.filterValue)) {
        return { ok: false, error: `${at}.whenJson must map at most ${BOT_LIMITS.filterKeys} result paths to text values` };
      }
      if (entries.length) whenJson = Object.fromEntries(entries as [string, string][]);
    }
    const rid = (id.ok ? id.value : undefined) ?? newId("hof");
    if (out.some((r) => r.id === rid)) return { ok: false, error: `${at}.id ${rid} is used twice` };
    const targetBotTitle = title.ok ? title.value : undefined;
    const instr = instruction.ok ? instruction.value : undefined;
    const tpl = template.ok ? template.value : undefined;
    out.push({
      id: rid,
      targetBotId: target,
      on: on as BotHandoffRule["on"],
      ...(whenStatus && whenStatus !== "any" ? { whenStatus: whenStatus as BotHandoffRule["whenStatus"] } : {}),
      ...(targetBotTitle ? { targetBotTitle } : {}),
      ...(kw ? { keyword: kw } : {}),
      ...(contains.value ? { whenContains: contains.value } : {}),
      ...(notContains.value ? { whenNotContains: notContains.value } : {}),
      ...(whenJson ? { whenJson } : {}),
      ...(instr ? { instruction: instr } : {}),
      ...(tpl ? { template: tpl } : {}),
      ...(raw.maxHops !== undefined ? { maxHops: clampBotBound("maxHops", raw.maxHops, MAX_HANDOFF_HOPS) } : {}),
    });
  }
  return { ok: true, value: out };
}

/** The shared rule for a look's mark, under the name this app's forms and tests already use. */
export { firstGrapheme };

const HUES = BOT_HUES;
const IDENTITY_TEXTS = [["tagline", BOT_LIMITS.tagline], ["about", BOT_LIMITS.about], ["greeting", BOT_LIMITS.greeting]] as const;

/** `look` with nothing absent or empty left in it; undefined when that leaves nothing. */
function tidyLook(look: BotLook): BotLook | undefined {
  const out: BotLook = {
    ...(look.seed ? { seed: look.seed } : {}),
    ...(look.hue !== undefined ? { hue: look.hue } : {}),
    ...(look.glyph ? { glyph: look.glyph } : {}),
    ...(look.icon ? { icon: look.icon } : {}),
    ...(look.picture ? { picture: true, ...(look.drawn ? { drawn: true } : {}) } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

/** `identity` with nothing absent or empty left in it; undefined when that leaves nothing. */
function tidyIdentity(identity: BotIdentity): BotIdentity | undefined {
  const look = identity.look ? tidyLook(identity.look) : undefined;
  const out: BotIdentity = {
    ...(identity.tagline ? { tagline: identity.tagline } : {}),
    ...(identity.about ? { about: identity.about } : {}),
    ...(identity.greeting ? { greeting: identity.greeting } : {}),
    ...(identity.starters?.length ? { starters: identity.starters } : {}),
    ...(look ? { look } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

function parseBotLook(v: unknown): Parsed<BotLook | undefined> {
  if (v === undefined || v === null) return { ok: true, value: undefined };
  if (!isObj(v)) return { ok: false, error: "identity.look must be an object" };
  const seed = optStr(v, "seed", BOT_LIMITS.lookSeed);
  if (!seed.ok) return { ok: false, error: `identity.look.${seed.error}` };
  const { hue, glyph, icon, picture, drawn } = v;
  if (hue !== undefined && hue !== null && !(typeof hue === "number" && Number.isInteger(hue) && hue >= 0 && hue < HUES))
    return { ok: false, error: `identity.look.hue must be a whole number from 0 to ${HUES - 1}` };
  if (glyph !== undefined && glyph !== null && typeof glyph !== "string")
    return { ok: false, error: "identity.look.glyph must be one character or emoji" };
  const mark = typeof glyph === "string" ? glyph.trim() : "";
  if (mark && firstGrapheme(mark) !== mark) return { ok: false, error: "identity.look.glyph must be one character or emoji" };
  if (picture !== undefined && picture !== null && typeof picture !== "boolean")
    return { ok: false, error: "identity.look.picture must be true or false" };
  if (icon !== undefined && icon !== null && icon !== "" && botIconName(icon) === undefined)
    return { ok: false, error: "identity.look.icon must be the name of a bot icon" };
  return {
    ok: true,
    value: tidyLook({
      seed: seed.value,
      hue: typeof hue === "number" ? hue : undefined,
      glyph: mark || undefined,
      icon: botIconName(icon),
      picture: picture === true,
      drawn: drawn === true,
    }),
  };
}

/**
 * A bot's identity as given by a caller: known fields only, every text trimmed and bounded, nothing empty kept. An
 * identity with nothing in it is no identity (`value` undefined), which is how a bot's identity is cleared.
 */
export function parseBotIdentity(v: unknown): Parsed<BotIdentity | undefined> {
  if (v === undefined || v === null) return { ok: true, value: undefined };
  if (!isObj(v)) return { ok: false, error: "identity must be an object" };
  const out: BotIdentity = {};
  for (const [key, max] of IDENTITY_TEXTS) {
    const text = optStr(v, key, max);
    if (!text.ok) return { ok: false, error: `identity.${text.error}` };
    out[key] = text.value;
  }
  if (v.starters !== undefined && v.starters !== null) {
    const list = v.starters;
    const bad = `identity.starters must be a list of at most ${BOT_LIMITS.starters} messages of at most ${BOT_LIMITS.starter} characters`;
    if (!Array.isArray(list) || list.length > BOT_LIMITS.starters) return { ok: false, error: bad };
    const starters: string[] = [];
    for (const raw of list) {
      if (typeof raw !== "string" || raw.length > BOT_LIMITS.starter) return { ok: false, error: bad };
      const s = raw.trim();
      if (s && !starters.includes(s)) starters.push(s);
    }
    out.starters = starters;
  }
  const look = parseBotLook(v.look);
  if (!look.ok) return look;
  out.look = look.value;
  return { ok: true, value: tidyIdentity(out) };
}

/**
 * A stored or imported identity made safe to show: what is too long is cut, what is the wrong shape is dropped. For
 * reading; `parseBotIdentity` is for writing, and the two agree on anything already within the limits.
 */
export function clampBotIdentity(v: unknown): BotIdentity | undefined {
  if (!isObj(v)) return undefined;
  const text = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max).trim() || undefined : undefined);
  const out: BotIdentity = {};
  for (const [key, max] of IDENTITY_TEXTS) out[key] = text(v[key], max);
  if (Array.isArray(v.starters)) {
    const starters: string[] = [];
    for (const raw of v.starters) {
      const s = text(raw, BOT_LIMITS.starter);
      if (s && !starters.includes(s) && starters.length < BOT_LIMITS.starters) starters.push(s);
    }
    out.starters = starters;
  }
  if (isObj(v.look)) {
    const { hue, glyph, icon, picture, drawn } = v.look;
    out.look = {
      seed: text(v.look.seed, BOT_LIMITS.lookSeed),
      // Any finite angle is a hue: 400.7 is 40 degrees, -30 is 330.
      hue: typeof hue === "number" && Number.isFinite(hue) ? ((Math.floor(hue) % HUES) + HUES) % HUES : undefined,
      glyph: typeof glyph === "string" ? firstGrapheme(glyph.trim()) || undefined : undefined,
      icon: botIconName(icon),
      picture: picture === true,
      drawn: drawn === true,
    };
  }
  return tidyIdentity(out);
}

/** Whether a bot has a picture of its own, and whether that is an icon drawn for it. */
export type HeldPicture = boolean | "drawn";
export const heldPicture = (look: BotLook | undefined): HeldPicture => (look?.picture ? (look.drawn ? "drawn" : true) : false);

/**
 * `identity` as it leaves one bot for another (in a pack): a copy that does not say a picture is stored, because the
 * picture stays with the bot it was given to. `picture` puts that back for a bot that has a picture of its own ("drawn": one that is an
 * icon drawn for it).
 */
export function portableBotIdentity(identity: BotIdentity | undefined, picture: HeldPicture = false): BotIdentity | undefined {
  if (!identity) return undefined;
  const { picture: _stays, drawn: _too, ...look } = identity.look ?? {};
  return tidyIdentity({
    ...identity,
    ...(identity.starters ? { starters: [...identity.starters] } : {}),
    look: { ...look, ...(picture ? { picture: true, ...(picture === "drawn" ? { drawn: true } : {}) } : {}) },
  });
}
