// The create flow's draft: one form state that a template, the person's typing and a drafted description all write
// to. Pure: what the draft shows as a bot before it exists, and what it turns into when "Create" is chosen.
import { botLook, botMark } from "@mini/kit";
import { botIconFor } from "@mini/types";
import { BOT_ARCHETYPES } from "../../core/bot-pack";
import { BOT_LIMITS, BOT_NAME_MAX, firstGrapheme } from "../../core/bot-limits";
import type { BotIdentity, BotLook, BotPackBotSpec, BotPersonaPreset, Conversation, Mode } from "../../core/types";
import { ALL_BLUEPRINTS, type BotExtrasInput, iconOfBot } from "../bot";

export const BLANK_TEMPLATE = "custom";
/** The id the draft is shown under before it has one of its own (a picture chosen for it is kept under this id). */
export const DRAFT_BOT_ID = "draft:new-bot";
const ARCHETYPE = "archetype:";
/** The template a ready-made bot is offered as. */
export const archetypeTemplate = (slug: string) => `${ARCHETYPE}${slug}`;
const MAX_NAME = BOT_NAME_MAX;

/** What a template sets. Every one of them can be typed over. */
interface TemplateValues {
  name: string;
  tagline: string;
  role: string;
  instructions: string;
  persona: BotPersonaPreset | "";
  mode: Mode;
  scopes: string[];
  greeting: string;
  starters: string[];
}

export interface BotTemplate {
  id: string;
  kind: "blank" | "blueprint" | "archetype";
  title: string;
  /** The line shown under the title. */
  tagline: string;
  /**
   * What a ready-to-run template brings besides its settings, in a few plain words ("Works on a schedule"): one line, so the cards keep one
   * height. The quietest line of its row; the rest of it is in the tooltip.
   */
  brings?: string;
  /** The same, exactly, for a tooltip ("1 trigger, 1 test case and starter memory"). */
  bringsDetail?: string;
  values: TemplateValues;
  /** A first responsibility to suggest once the bot exists. */
  checkIn?: { when: string; prompt: string };
}

const cut = (text: string, max: number) => text.trim().slice(0, max).trim();
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const listed = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]);

function values(from: { name: string; role?: string; instructions?: string; persona?: BotPersonaPreset; mode?: Mode; scopes?: readonly string[]; identity?: BotIdentity }): TemplateValues {
  return {
    name: from.name,
    tagline: from.identity?.tagline ?? "",
    role: from.role ?? "Assistant",
    instructions: from.instructions ?? "",
    persona: from.persona ?? "",
    mode: from.mode ?? "ask",
    scopes: [...(from.scopes ?? [])],
    greeting: from.identity?.greeting ?? "",
    starters: [...(from.identity?.starters ?? [])],
  };
}

/** The exact parts a ready-to-run template brings ("2 triggers, 1 test case and starter memory"). */
function bringsDetail(a: BotPackBotSpec): string | undefined {
  const parts = [
    ...(a.triggers?.length ? [count(a.triggers.length, "trigger")] : []),
    ...(a.testCases?.length ? [count(a.testCases.length, "test case")] : []),
    ...(a.starterState && Object.keys(a.starterState).length ? ["starter memory"] : []),
  ];
  return listed(parts);
}

/**
 * The same in a person's words (docs/dev/SIMPLE_FIRST.md, rule 4: plain words in front, exact words behind). Only the
 * triggers it starts with switched on count: a schedule "works on a schedule", an event or a call from another app
 * "works when something happens" (the words the Bots page uses for what a bot is); being asked by name is what every
 * bot does, so it is not said. Starter memory ("Remembers between runs") is said when nothing starts it by itself.
 */
export function bringsWords(a: Pick<BotPackBotSpec, "triggers" | "starterState">): string | undefined {
  const on = (a.triggers ?? []).filter((t) => t.enabled !== false);
  const when = [
    ...(on.some((t) => t.kind === "schedule" || t.kind === "heartbeat") ? ["on a schedule"] : []),
    ...(on.some((t) => t.kind === "event" || t.kind === "webhook") ? ["when something happens"] : []),
  ];
  if (when.length) return `Works ${when.join(" and ")}`;
  return a.starterState && Object.keys(a.starterState).length ? "Remembers between runs" : undefined;
}

/** Blank, then the blueprints (settings to start from), then the archetypes (ready to run, with triggers and tests). */
export const BOT_TEMPLATES: readonly BotTemplate[] = [
  ...ALL_BLUEPRINTS.filter((b) => b.id === BLANK_TEMPLATE).map((b): BotTemplate => ({ id: b.id, kind: "blank", title: "Blank", tagline: "Start from nothing", values: values(b) })),
  ...ALL_BLUEPRINTS.filter((b) => b.id !== BLANK_TEMPLATE).map((b): BotTemplate => ({
    id: b.id, kind: "blueprint", title: b.title, tagline: cut(b.identity?.tagline || b.blurb, BOT_LIMITS.tagline), values: values(b), ...(b.checkIn ? { checkIn: b.checkIn } : {}),
  })),
  ...BOT_ARCHETYPES.map((a): BotTemplate => {
    const extra = bringsWords(a);
    const exact = bringsDetail(a);
    return {
      id: archetypeTemplate(a.slug), kind: "archetype", title: a.title, tagline: cut(a.identity?.tagline || a.role || "Ready to run", BOT_LIMITS.tagline),
      values: values({ ...a, name: a.title, scopes: a.allowedActions ?? [] }), ...(extra ? { brings: extra } : {}), ...(exact ? { bringsDetail: exact } : {}),
    };
  }),
];

const BLANK = BOT_TEMPLATES[0] as BotTemplate;

export const templateById = (id: string): BotTemplate => BOT_TEMPLATES.find((t) => t.id === id) ?? BLANK;

/** What makes two templates the same choice to a person: the name they are listed under (case and spacing aside). */
export const templateKey = (t: Pick<BotTemplate, "title">): string => t.title.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Blueprints and archetypes that are the same job under two names (settings to start from, and the ready-to-run bot with
 * triggers and tests): listed side by side they read as near-duplicates, so each pair is one choice. Blueprint id first,
 * archetype template id second. Both stay reachable by id (`templateById`); the Fleet's ready-made list still offers
 * every archetype.
 */
export const TEMPLATE_PAIRS: readonly (readonly [blueprint: string, archetype: string])[] = [
  ["triage", archetypeTemplate("board-inbox-triage")],
  // Finding what broke in the tests or the build and the change behind it: the blueprint reads the terminal, the archetype a
  // failed build's payload. The workspace health check (`watcher`) is another job and stands on its own.
  ["watchdog", archetypeTemplate("ci-build-watchdog")],
  ["reviewer", archetypeTemplate("pr-diff-reviewer")],
  ["research", archetypeTemplate("research-scout")],
];

/** The choice a template is listed as: its name, or for the archetype of a pair, its blueprint's name. */
export function choiceKey(t: Pick<BotTemplate, "id" | "title">): string {
  const pair = TEMPLATE_PAIRS.find(([, archetype]) => archetype === t.id);
  const blueprint = pair ? BOT_TEMPLATES.find((x) => x.id === pair[0]) : undefined;
  return templateKey(blueprint ?? t);
}

/** The templates anyone could use, by the job they do, most useful first. The rest are mostly for people who write software. */
const EVERYDAY: readonly string[] = ["morning", "research", "triage", archetypeTemplate("standup-checkin-prep")].map((id) => choiceKey(templateById(id)));
/** Whether a template is one of the few anyone could use. */
export const isEveryday = (t: Pick<BotTemplate, "id" | "title">): boolean => EVERYDAY.includes(choiceKey(t));
/** Where a choice stands in the list: Blank, the ones anyone could use, then the rest as they come. */
const place = (t: BotTemplate): number => {
  if (t.kind === "blank") return -1;
  const at = EVERYDAY.indexOf(choiceKey(t));
  return at < 0 ? EVERYDAY.length : at;
};

/**
 * The templates as a list to choose from: each choice once, the ones anyone could use first. A blueprint and an archetype can share a name ("Morning
 * briefing" is both) or be one job under two names (`TEMPLATE_PAIRS`), and listing both read as the same template twice.
 * The first of a choice (the blueprint) keeps its place, unless `current` (the template a draft is on) is a later one of
 * that choice: then that one stands in its place, so the choice the draft is on is always listed. Every template is
 * still reachable by id (`templateById`).
 */
export function templateChoices(current?: string): BotTemplate[] {
  const chosen = current ? BOT_TEMPLATES.find((t) => t.id === current) : undefined;
  const chosenKey = chosen ? choiceKey(chosen) : undefined;
  const seen = new Set<string>();
  const out: BotTemplate[] = [];
  for (const t of BOT_TEMPLATES) {
    const key = choiceKey(t);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(chosen && chosenKey === key ? chosen : t);
  }
  return out.sort((a, b) => place(a) - place(b));
}

/** What an avatar shown for a template is drawn from: its own, the same every time. */
export const templateSeed = (id: string): string => `tpl:${id}`;

/**
 * How far apart (degrees round the colour wheel) a new bot's orb is kept from every existing bot's, so two bots do not
 * wear what reads as one orb (two cyans side by side). The kit's look is fixed per seed, and saved looks never change;
 * only a seed the app picks for a new bot moves on to a variant.
 */
export const HUE_GAP = 30;
/** Seed variants tried before taking the one farthest from the rest (a fleet of more than about 12 bots cannot keep every gap). */
const SEED_TRIES = 32;

const hueApart = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/** The hue each of these bots wears: its chosen colour, else its icon's own, else its seed's (the bot's id when it has no look). */
export function takenHues(bots: readonly ({ id: string } & Parameters<typeof iconOfBot>[0])[]): number[] {
  return bots.map((b) => {
    const look = b.botIdentity?.look;
    return botMark(look?.seed || b.id, look?.hue, iconOfBot(b)).hue;
  });
}

/**
 * `seed`, or the first of its variants (`seed~2`, `seed~3`, …) whose orb's hue is at least `HUE_GAP` from every hue in
 * `taken`. Deterministic: the same seed and bots give the same answer, and a seed already clear of them is kept as it
 * is. When none of the tries is clear (a crowded fleet), the one farthest from its nearest neighbour.
 */
export function distinctSeed(seed: string, taken: readonly number[]): string {
  if (!taken.length) return seed;
  let best = seed;
  let bestGap = -1;
  for (let i = 1; i <= SEED_TRIES; i++) {
    const candidate = i === 1 ? seed : `${seed}~${i}`;
    const hue = botMark(candidate, undefined, botIconFor({ seed: candidate })).hue;
    const gap = Math.min(...taken.map((h) => hueApart(hue, h)));
    if (gap >= HUE_GAP) return candidate;
    if (gap > bestGap) { best = candidate; bestGap = gap; }
  }
  return best;
}

export interface BotDraft extends TemplateValues {
  template: string;
  /** A short paragraph for its profile. No template writes one. */
  about: string;
  /** What the avatar is drawn from; "Shuffle" writes a new one. Until the person chooses a look, a template's own. */
  seed: string;
  hue?: number;
  glyph: string;
  /** The icon the person chose for it, by name; empty while it wears the one that goes with its job. */
  icon: string;
  /** A picture was chosen (it is kept beside the draft, and written once the bot exists). */
  picture: boolean;
  /** That picture is an icon drawn for it, shown in its own outline. */
  drawn: boolean;
  /** The draft's own random seed: what the face is drawn from on Blank while the person has not chosen a look. */
  ownSeed: string;
  /** The person chose the face (shuffled it, set its colour or mark, or a picture); a template change leaves it alone. */
  lookSet: boolean;
  model: string;
  triageModel: string;
  fallbackModel: string;
  /** The template fields the person typed themselves, in the order they first did. A template change leaves them alone. */
  edited: readonly DraftField[];
}

export type DraftField = keyof TemplateValues;
export type DraftPatch = Partial<Omit<BotDraft, "template" | "edited" | "hue" | "ownSeed" | "lookSet">> & { hue?: number | undefined };

/**
 * The part of a bot a person meets: its name, its lines, its first words and its face. A new bot's draft has one, and
 * an existing bot's profile is one while it is being edited.
 */
export type IdentityDraft = Pick<BotDraft, "name" | "tagline" | "about" | "greeting" | "starters" | "seed" | "hue" | "glyph" | "icon" | "picture" | "drawn">;
export type IdentityPatch = Partial<Omit<IdentityDraft, "hue">> & { hue?: number | undefined };

const TEMPLATE_FIELDS = ["name", "tagline", "role", "instructions", "persona", "mode", "scopes", "greeting", "starters"] as const satisfies readonly DraftField[];
const LOOK_FIELDS = ["seed", "hue", "glyph", "icon", "picture"] as const satisfies readonly (keyof BotDraft)[];
const same = (a: unknown, b: unknown) => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => x === b[i]) : a === b);
const copy = <T,>(v: T): T => (Array.isArray(v) ? ([...v] as T) : v);
const put = <K extends DraftField>(to: BotDraft, key: K, value: BotDraft[K]) => { to[key] = copy(value); };

/** A new draft. `taken` (the hues of the bots that exist, `takenHues`) keeps its own face apart from theirs. */
export function newDraft(seed: string, taken: readonly number[] = []): BotDraft {
  const own = distinctSeed(seed, taken);
  return { template: BLANK.id, about: "", seed: own, ownSeed: own, lookSet: false, glyph: "", icon: "", picture: false, drawn: false, model: "", triageModel: "", fallbackModel: "", edited: [], ...BLANK.values, scopes: [...BLANK.values.scopes], starters: [...BLANK.values.starters] };
}

/**
 * Start from another template: what the person typed stays, the rest follows the template. A face the person has not
 * chosen becomes the template's own, the one its row showed (Blank's is the draft's own random one), or, when a bot
 * that exists already wears a hue near it (`taken`), the template's next variant that does not.
 */
export function pickTemplate(d: BotDraft, id: string, taken: readonly number[] = []): BotDraft {
  const t = templateById(id);
  const next: BotDraft = { ...d, template: t.id };
  if (!d.lookSet) next.seed = t.kind === "blank" ? d.ownSeed : distinctSeed(templateSeed(t.id), taken);
  for (const k of TEMPLATE_FIELDS) if (!d.edited.includes(k)) put(next, k, t.values[k]);
  return next;
}

/**
 * The person's own change. A template field set to something new is theirs from then on. A new seed (Shuffle) is kept
 * apart from the hues in `taken`, as a new draft's own is.
 */
export function editDraft(d: BotDraft, patch: DraftPatch, taken: readonly number[] = []): BotDraft {
  const next: BotDraft = { ...d, ...(patch as Partial<BotDraft>) };
  if (patch.seed !== undefined && patch.seed !== d.seed) {
    next.seed = distinctSeed(patch.seed, taken);
    // Shuffle gives the colour with the seed, so that an icon with a colour of its own changes too.
    if (patch.hue !== undefined) next.hue = botLook(next.seed).hue;
  }
  if (patch.hue === undefined && "hue" in patch) delete next.hue;
  const edited = [...d.edited];
  for (const k of TEMPLATE_FIELDS) if (k in patch && !same(patch[k], d[k]) && !edited.includes(k)) edited.push(k);
  next.edited = edited;
  if (LOOK_FIELDS.some((k) => k in patch && patch[k] !== d[k])) next.lookSet = true;
  return next;
}

/**
 * A drafted description's values: they fill what the person has not typed and leave the rest (`kept` names what was
 * left). `over` fills those too, and they stop counting as typed.
 */
export function fillDraft(d: BotDraft, patch: Partial<TemplateValues>, over = false): { draft: BotDraft; kept: DraftField[] } {
  const next: BotDraft = { ...d };
  const kept: DraftField[] = [];
  for (const k of TEMPLATE_FIELDS) {
    const v = patch[k];
    if (v === undefined) continue;
    if (d.edited.includes(k) && !over) { kept.push(k); continue; }
    put(next, k, v as BotDraft[typeof k]);
  }
  if (over) next.edited = d.edited.filter((k) => patch[k] === undefined);
  return { draft: next, kept };
}

const tooLong = (what: string, max: number) => `${what} can be up to ${max.toLocaleString()} characters.`;

/** Why an identity cannot be saved, in words; undefined when it can. Only the name is required. */
export function identityProblem(d: IdentityDraft): string | undefined {
  const name = d.name.trim();
  if (!name) return "Give your bot a name.";
  if (name.length > MAX_NAME) return tooLong("The name", MAX_NAME);
  if (d.tagline.trim().length > BOT_LIMITS.tagline) return tooLong("The tagline", BOT_LIMITS.tagline);
  if (d.about.trim().length > BOT_LIMITS.about) return tooLong("The about text", BOT_LIMITS.about);
  if (d.greeting.trim().length > BOT_LIMITS.greeting) return tooLong("The greeting", BOT_LIMITS.greeting);
  const starters = d.starters.map((t) => t.trim()).filter(Boolean);
  if (starters.length > BOT_LIMITS.starters) return `A bot can have up to ${BOT_LIMITS.starters} starters.`;
  if (starters.some((t) => t.length > BOT_LIMITS.starter)) return tooLong("A starter", BOT_LIMITS.starter);
  const glyph = d.glyph.trim();
  if (glyph && firstGrapheme(glyph) !== glyph) return "The avatar's mark is one character or emoji.";
  return undefined;
}

/** Why the draft cannot be created yet, in words; undefined when it can. Only the name is required. */
export function draftProblem(d: BotDraft): string | undefined {
  const name = d.name.trim();
  if (!name || name.length > MAX_NAME) return identityProblem(d);
  if (d.role.length > BOT_LIMITS.role) return tooLong("The role", BOT_LIMITS.role);
  if (d.instructions.length > BOT_LIMITS.instructions) return tooLong("The instructions", BOT_LIMITS.instructions);
  return identityProblem(d);
}

/** The identity as a bot's record holds it: trimmed, nothing empty kept. `picture` says whether to carry the picture's mark. */
function identityOf(d: IdentityDraft, picture: boolean): BotIdentity {
  const starters = d.starters.map((t) => t.trim()).filter(Boolean);
  const look: BotLook = { seed: d.seed, ...(d.hue !== undefined ? { hue: d.hue } : {}), ...(d.glyph.trim() ? { glyph: d.glyph.trim() } : {}), ...(d.icon ? { icon: d.icon } : {}), ...(picture && d.picture ? { picture: true, ...(d.drawn ? { drawn: true } : {}) } : {}) };
  return {
    ...(d.tagline.trim() ? { tagline: d.tagline.trim() } : {}),
    ...(d.about.trim() ? { about: d.about.trim() } : {}),
    ...(d.greeting.trim() ? { greeting: d.greeting.trim() } : {}),
    ...(starters.length ? { starters } : {}),
    look,
  };
}

/** A person's change to an identity. A colour set to nothing goes back to the seed's own. */
export function editIdentity(d: IdentityDraft, patch: IdentityPatch): IdentityDraft {
  const next: IdentityDraft = { ...d, ...(patch as Partial<IdentityDraft>) };
  if (patch.hue === undefined && "hue" in patch) delete next.hue;
  return next;
}

/** A bot's identity as its profile edits it. A bot that was given no look is drawn from its id, as its avatar is. */
export function profileDraft(bot: Pick<Conversation, "id" | "title" | "botIdentity">): IdentityDraft {
  const identity = bot.botIdentity ?? {};
  const look = identity.look ?? {};
  return {
    name: bot.title, tagline: identity.tagline ?? "", about: identity.about ?? "", greeting: identity.greeting ?? "", starters: [...(identity.starters ?? [])],
    seed: look.seed || bot.id, ...(look.hue !== undefined ? { hue: look.hue } : {}), glyph: look.glyph ?? "", icon: look.icon ?? "", picture: !!look.picture, drawn: !!look.picture && !!look.drawn,
  };
}

/** Whether two identities would read and look the same once saved. */
export function sameIdentity(a: IdentityDraft, b: IdentityDraft): boolean {
  return a.name.trim() === b.name.trim() && JSON.stringify(identityOf(a, true)) === JSON.stringify(identityOf(b, true));
}

/** The bot as it would be with an edited profile, before that is saved. */
export function profileBot(bot: Conversation, d: IdentityDraft): Conversation {
  return { ...bot, title: d.name.trim(), botIdentity: identityOf(d, true) };
}

/** What saving a profile writes. The picture has its own action, so its mark is not set here. */
export function profileSave(d: IdentityDraft): { name: string; identity: BotIdentity } {
  return { name: d.name.trim(), identity: identityOf(d, false) };
}

/** The draft as the bot its chat will show, before it exists. Its face is the draft's look: the template's until the person chooses one. */
export function draftBot(d: BotDraft): Conversation {
  return {
    id: DRAFT_BOT_ID, bot: true, title: d.name.trim(), titleSet: true, createdAt: 0, updatedAt: 0, items: [], history: [],
    botRole: d.role.trim() || "Assistant", botInstructions: d.instructions, botMode: d.mode, botIdentity: identityOf(d, true),
  };
}

/** What a new bot is made from. The picture is not claimed here: it is written once the bot exists. */
export function draftCreate(d: BotDraft): { name: string; role: string; instructions: string; extras: BotExtrasInput & { identity?: BotIdentity; suggest?: { when: string; prompt: string } } } {
  const t = templateById(d.template);
  return {
    name: d.name.trim(),
    role: d.role.trim() || "Assistant",
    instructions: d.instructions,
    extras: {
      mode: d.mode, model: d.model, triageModel: d.triageModel, scopes: [...d.scopes],
      ...(d.persona ? { persona: d.persona } : {}),
      ...(d.fallbackModel.trim() ? { fallbackModel: d.fallbackModel } : {}),
      identity: identityOf(d, false),
      ...(t.checkIn ? { suggest: t.checkIn } : {}),
    },
  };
}

/** For a draft started from an archetype: the archetype with the draft laid over it (its triggers, tests and memory kept). */
export function archetypeSpec(d: BotDraft): BotPackBotSpec | undefined {
  if (!d.template.startsWith(ARCHETYPE)) return undefined;
  const base = BOT_ARCHETYPES.find((a) => a.slug === d.template.slice(ARCHETYPE.length));
  if (!base) return undefined;
  const { persona: _persona, model: _model, triageModel: _triage, fallbackModel: _fallback, ...rest } = structuredClone(base) as BotPackBotSpec;
  return {
    ...rest,
    title: d.name.trim(),
    role: d.role.trim() || "Assistant",
    instructions: d.instructions,
    mode: d.mode,
    allowedActions: [...d.scopes],
    ...(d.persona ? { persona: d.persona } : {}),
    ...(d.model.trim() ? { model: d.model.trim() } : {}),
    ...(d.triageModel.trim() ? { triageModel: d.triageModel.trim() } : {}),
    ...(d.fallbackModel.trim() ? { fallbackModel: d.fallbackModel.trim() } : {}),
    identity: identityOf(d, false),
  };
}

/** `title`, or the first of "title 2", "title 3" … that no listed bot already has (case does not tell names apart). */
export function freeTitle(title: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  const base = title.trim();
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const tail = ` ${n}`;
    const name = `${base.slice(0, MAX_NAME - tail.length).trimEnd()}${tail}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** Whether a new bot from this draft gets an icon drawn for it: one that no template and no choice of the person's gave a face. */
export const wantsDrawing = (d: BotDraft): boolean => !d.icon && !d.glyph.trim() && !d.picture && !botIconFor({ seed: d.seed });
