// Portable bots: `.bot.json` packs (`mini.bot-pack/v2`) to export, share and import a set of bots with their triggers,
// handoffs between them, starter working memory and test cases, plus the curated starter archetypes. Import also takes
// the Builder's v1 packs (`mini.bot-pack/v1`) and single-bot v1 objects. Runtime state (health, dead letters, trigger
// counters, chats) is never exported and never imported. Pure.
import { BOT_PACK_FIELDS } from "./bot-fields";
import { BOT_LIMITS, checkBotBound, clampBotIdentity, heldPicture, isBotPersona, isBotScope, keepTriggerMakers, parseBotHandoffs, parseBotIdentity, parseBotSkills, parseBotTriggers, portableBotIdentity } from "./bot-limits";
import type { BotHandoffRule, BotIdentity, BotPackBotSpec, BotPackV2, BotTestCase, BotTrigger, Conversation, Mode, Thinking } from "./types";

export const BOT_PACK_SCHEMA = "mini.bot-pack/v2" as const;
export const BOT_PACK_V1_SCHEMA = "mini.bot-pack/v1" as const;
/** Bots one pack may hold. */
export const MAX_PACK_BOTS = 20;
/** Test cases kept per bot. */
export const MAX_BOT_TEST_CASES = 20;
const MAX_STARTER_STATE_BYTES = 4096;
const MAX_OUTPUT_SCHEMA_BYTES = 8192;
const MAX_SAMPLE_PAYLOAD_BYTES = 16 * 1024;
const MODES: readonly Mode[] = ["read", "ask", "full"];
const THINKING: readonly Thinking[] = ["off", "on", "hard"];

/** The bot settings a pack carries (and an import may change on an existing bot). Never runtime fields. */
export { BOT_PACK_FIELDS };

// ---------------------------------------------------------------- archetypes

const tc = (id: string, label: string, rest: Omit<BotTestCase, "id" | "label">): BotTestCase => ({ id, label, ...rest });

/** Ready-to-run starter bots: crisp instructions, least-privilege scopes, triggers, starter memory and test cases. */
export const BOT_ARCHETYPES: readonly BotPackBotSpec[] = [
  {
    slug: "morning-briefing",
    title: "Morning briefing",
    role: "Morning briefer",
    identity: {
      tagline: "What is due, what changed and what needs a decision",
      greeting: "I write one short morning briefing: what is due today, what changed overnight and what needs a decision. Ask me for one at any time.",
      starters: ["Write this morning's briefing", "What needs a decision today?", "What changed overnight?"],
    },
    persona: "concise",
    mode: "read",
    instructions: [
      "Write one short morning briefing.",
      "1. Read what changed since `lastBriefingAt` in your working memory: tasks, calendar, mail and notes you can read.",
      "2. Sections, in order, skipping empty ones: **Due today**, **Changed overnight**, **Needs a decision**.",
      "3. Each item: one line, the source in brackets, the owner when known.",
      "4. Save `lastBriefingAt` (ISO time) with bot_state_set. If nothing changed, finish with a quiet check.",
    ].join("\n"),
    limits: { maxSteps: 30, maxRunsPerHour: 4 },
    allowedActions: ["notes.create.v1"],
    triggers: [{ id: "weekday-mornings", kind: "schedule", label: "Weekday mornings", enabled: true, scheduleHint: "Every weekday at 08:00", missedPolicy: "run_once", limitPolicy: "skip" }],
    starterState: { lastBriefingAt: null, sections: ["Due today", "Changed overnight", "Needs a decision"] },
    samplePayload: { date: "2026-11-16", timezone: "UTC" },
    testCases: [
      tc("briefing-shape", "Writes the three sections without changing anything", { triggerId: "weekday-mornings", expect: { contains: ["due today"], noMutations: true, maxSteps: 30 } }),
    ],
  },
  {
    slug: "pr-diff-reviewer",
    title: "PR and diff reviewer",
    role: "Code reviewer",
    identity: {
      tagline: "Reviews a pull request or a diff and gives a verdict",
      greeting: "Paste a diff or send me a pull request and I review it: correctness first, then security, then clarity. Each finding has the file and line, why it matters and a fix. I do not rewrite your change.",
      starters: ["Review this diff", "What is the most serious problem here?", "Is this safe to merge?"],
    },
    persona: "skeptical",
    mode: "read",
    thinking: "on",
    instructions: [
      "Review the pull request or diff in the payload. Correctness first, then security, then clarity.",
      "Report findings by severity (critical, warning, suggestion); each with file:line, why it matters and a concrete fix.",
      "Do not rewrite the change. End with a one-line verdict: APPROVE, COMMENT or REQUEST_CHANGES.",
      "Also end with a fenced ```json block: {\"verdict\": \"...\", \"critical\": <count>}.",
    ].join("\n"),
    limits: { maxSteps: 40, maxRunsPerHour: 20 },
    allowedActions: [],
    triggers: [
      { id: "pr-opened", kind: "webhook", label: "Pull request opened or updated", enabled: true, filter: { action: "opened" }, prompt: "Review this pull request.\n\n{{payload}}", limitPolicy: "wait" },
      { id: "asked", kind: "mention", label: "Asked for a review", enabled: true, limitPolicy: "wait" },
    ],
    handoffs: [{ id: "critical-to-incident", targetSlug: "incident-responder", on: "always", whenJson: { verdict: "REQUEST_CHANGES" }, whenContains: ["critical"], template: "A review of {{bot.title}} found critical issues. Assess whether this is a live risk.\n\n{{output}}" }],
    starterState: { reviewed: [] },
    samplePayload: { action: "opened", number: 42, title: "Add retry to uploader", diff: "--- a/upload.ts\n+++ b/upload.ts\n@@ -1 +1,2 @@\n-retry()\n+retry(3)\n" },
    testCases: [
      tc("pr-review", "Reviews a small PR read-only", { triggerId: "pr-opened", payload: { action: "opened", number: 42, title: "Add retry", diff: "+retry(3)" }, expect: { noMutations: true, maxSteps: 40 } }),
      tc("pr-closed-ignored", "Ignores closed PRs", { triggerId: "pr-opened", payload: { action: "closed", number: 42 } }),
    ],
  },
  {
    slug: "board-inbox-triage",
    title: "Board and inbox triage",
    role: "Triager",
    identity: {
      tagline: "Labels, ranks and routes new board items and mail",
      greeting: "I triage new board items and inbox threads: a label, a priority from P0 to P3 with a reason, a likely owner and likely duplicates. I change the board only through the actions you allow, and propose the rest.",
      starters: ["Triage what is new", "Which items are P0 or P1?", "Find likely duplicates"],
    },
    persona: "thorough",
    mode: "ask",
    instructions: [
      "Triage each new board item or inbox thread you have not seen (use the `items` seen-set to skip repeats).",
      "For each: a label, a priority P0–P3 with one line of reasoning, a likely owner, and links to likely duplicates.",
      "Apply labels only through the board actions you are allowed; anything else, propose instead of doing.",
      "Close with a table: item | priority | owner | action taken.",
    ].join("\n"),
    limits: { maxSteps: 40, maxRunsPerHour: 6 },
    allowedActions: ["teamboard.task.update.v1", "teamboard.task.comment.v1"],
    triggers: [
      { id: "new-item", kind: "event", label: "New board item", enabled: true, eventTopic: "teamboard.task.created", limitPolicy: "wait" },
      { id: "hourly-sweep", kind: "schedule", label: "Hourly sweep in work hours", enabled: false, scheduleHint: "Every hour during work hours", missedPolicy: "skip", limitPolicy: "skip" },
    ],
    starterState: { priorities: ["P0", "P1", "P2", "P3"], defaultOwner: null },
    samplePayload: { task: { id: "T-101", title: "Login page 500s on Safari", labels: [] } },
    testCases: [tc("triage-one", "Triages one new task", { triggerId: "new-item", payload: { task: { id: "T-101", title: "Login page 500s on Safari" } }, expect: { contains: ["P"], maxSteps: 40 } })],
  },
  {
    slug: "ci-build-watchdog",
    title: "CI and build watchdog",
    role: "Build watchdog",
    identity: {
      tagline: "Finds the failing step and the likely cause of a broken build",
      greeting: "When a build fails I find the failing step and the most likely cause in the logs, and suggest an owner and a fix. When everything passes I stay quiet.",
      starters: ["Why did the last build fail?", "Explain this build log", "Who should look at this failure?"],
    },
    persona: "skeptical",
    mode: "read",
    instructions: [
      "When a build fails, find the failing step and the most likely cause from the logs in the payload.",
      "Report: what failed, likely cause (quote the decisive log line), suggested owner, suggested fix. Under 12 lines.",
      "If the same failure was reported in the last hour (working memory `lastFailure`), say so in one line and stop.",
      "Save `lastFailure` = {job, step, at} with bot_state_set. Stay silent (quiet check) when everything passes.",
    ].join("\n"),
    limits: { maxSteps: 25, maxRunsPerHour: 20, circuitThreshold: 5 },
    allowedActions: [],
    triggers: [{ id: "build-failed", kind: "webhook", label: "Build failed", enabled: true, filter: { "build.status": "fail*" }, prompt: "A build failed. Diagnose it.\n\n{{payload}}", limitPolicy: "wait" }],
    handoffs: [{ id: "escalate-incident", targetSlug: "incident-responder", on: "escalation", instruction: "The watchdog could not diagnose a failing build on {{run.status}}. Take over." }],
    starterState: { lastFailure: null },
    samplePayload: { build: { status: "failed", job: "test", step: "vitest", log: "FAIL test/upload.test.ts > retries 3 times" } },
    testCases: [
      tc("diagnose", "Diagnoses a failed build read-only", { triggerId: "build-failed", payload: { build: { status: "failed", job: "test", log: "FAIL upload.test.ts" } }, expect: { noMutations: true } }),
      tc("green-ignored", "Ignores a passing build", { triggerId: "build-failed", payload: { build: { status: "passed" } } }),
    ],
  },
  {
    slug: "research-scout",
    title: "Research scout",
    role: "Research scout",
    identity: {
      tagline: "Finds what is new on the topics you follow",
      greeting: "I search for new, credible developments on your topics and report only what is new since my last scan: a headline, the source and why it matters. Tell me which topics to follow.",
      starters: ["Scan my topics now", "Follow a new topic", "Which topics are you following?"],
    },
    persona: "thorough",
    mode: "read",
    thinking: "on",
    instructions: [
      "Search for new, credible developments on each topic in working memory `topics`.",
      "Prefer primary sources. Report only what is new since `lastScanAt`; skip anything in the `reported` seen-set.",
      "Each item: headline, source link, one line on why it matters. At most 7 items, most important first.",
      "Save `lastScanAt` and add reported URLs to the `reported` seen-set.",
    ].join("\n"),
    limits: { maxSteps: 50, maxRunsPerHour: 2 },
    allowedActions: ["notes.create.v1"],
    triggers: [{ id: "daily-scan", kind: "schedule", label: "Daily scan", enabled: true, scheduleHint: "Every day at 07:00", missedPolicy: "run_once", limitPolicy: "skip" }],
    handoffs: [{ id: "to-release-notes", targetSlug: "release-notes-drafter", on: "keyword", keyword: "release", instruction: "The scout spotted release news; check whether our notes need it." }],
    starterState: { topics: ["AI agents", "TypeScript"], lastScanAt: null },
    testCases: [tc("scan", "Scans its topics within its step limit", { triggerId: "daily-scan", expect: { maxSteps: 50 } })],
  },
  {
    slug: "release-notes-drafter",
    title: "Release notes drafter",
    role: "Release notes writer",
    identity: {
      tagline: "Drafts release notes from what was merged",
      greeting: "I draft release notes from the changes merged since the last tag, grouped into New, Improved, Fixed and Breaking, in plain words. I save the draft as a note and ask before publishing anything.",
      starters: ["Draft the notes for the next release", "What changed since the last tag?", "Are there breaking changes?"],
    },
    persona: "friendly",
    mode: "ask",
    instructions: [
      "Draft release notes from the merged changes since the tag in working memory `lastTag` (or the payload's range).",
      "Group into **New**, **Improved**, **Fixed**, **Breaking**; each line plain-language, user-facing, with the PR number.",
      "Leave out internal refactors. Save the draft as a note; ask before publishing anything.",
      "Save `lastTag` once the person confirms.",
    ].join("\n"),
    limits: { maxSteps: 40, maxRunsPerHour: 4 },
    allowedActions: ["notes.create.v1", "notes.update.v1"],
    triggers: [
      { id: "tag-pushed", kind: "webhook", label: "Release tag pushed", enabled: true, filter: { ref_type: "tag" }, limitPolicy: "wait" },
      { id: "asked", kind: "mention", label: "Asked for notes", enabled: true },
    ],
    starterState: { lastTag: null },
    samplePayload: { ref_type: "tag", ref: "v1.6.0", commits: [{ message: "feat: bot packs (#120)" }, { message: "fix: retry upload (#121)" }] },
    testCases: [tc("draft", "Drafts notes for a tag (write simulated)", { triggerId: "tag-pushed", payload: { ref_type: "tag", ref: "v1.6.0", commits: [{ message: "feat: packs (#120)" }] }, expect: { contains: ["new"] } })],
  },
  {
    slug: "incident-responder",
    title: "Incident responder",
    role: "Incident commander's aide",
    identity: {
      tagline: "Sizes up an alert and proposes the next three actions",
      greeting: "Hand me an alert and I decide its severity, say who and what is affected, name the likely cause and propose the next three actions with owners. I propose rollbacks; I never perform them.",
      starters: ["Assess this alert", "What should we tell users?", "Show the timeline so far"],
    },
    persona: "skeptical",
    mode: "ask",
    thinking: "hard",
    instructions: [
      "You are handed alerts and escalations. First decide severity (SEV1–SEV4) with one line of evidence.",
      "Then: impact (who, what, since when), the likely cause, the next three actions with owners, and what to tell users.",
      "Never run destructive actions. Propose rollbacks; do not perform them.",
      "Keep a timeline in working memory `timeline` (append entries with time and what happened).",
    ].join("\n"),
    limits: { maxSteps: 40, maxRunsPerHour: 30, circuitThreshold: 5 },
    allowedActions: ["notes.create.v1", "teamboard.task.create.v1"],
    triggers: [
      { id: "alert", kind: "webhook", label: "Alert fired", enabled: true, filter: { severity: "*" }, limitPolicy: "wait" },
      { id: "paged", kind: "mention", label: "Paged by a person", enabled: true, limitPolicy: "wait" },
    ],
    starterState: { timeline: [], severityScale: ["SEV1", "SEV2", "SEV3", "SEV4"] },
    samplePayload: { severity: "critical", service: "api", alert: "5xx rate above 5% for 10 minutes" },
    testCases: [tc("sev", "Assigns a severity to an alert", { triggerId: "alert", payload: { severity: "critical", service: "api", alert: "5xx above 5%" }, expect: { contains: ["sev"] } })],
  },
  {
    slug: "standup-checkin-prep",
    title: "Standup and check-in prep",
    role: "Standup prep",
    identity: {
      tagline: "Writes what you did, what is next and what is stuck, for your team meeting",
      greeting: "I prepare your standup in three short sections: yesterday, today and blockers, from your tasks, commits, calendar and notes. Anything overdue goes under blockers.",
      starters: ["Prepare my standup", "What is blocking me?", "Draft my check-in answers"],
    },
    persona: "concise",
    mode: "read",
    instructions: [
      "Prepare the person's standup: **Yesterday**, **Today**, **Blockers**, from their tasks, commits, calendar and notes.",
      "Three bullets per section at most; plain words, no ticket noise. Flag anything overdue under Blockers.",
      "If a check-in form is in the payload, draft its answers in the same voice.",
    ].join("\n"),
    limits: { maxSteps: 25, maxRunsPerHour: 4 },
    allowedActions: [],
    triggers: [
      { id: "before-standup", kind: "schedule", label: "Before standup", enabled: true, scheduleHint: "Every weekday at 09:30", missedPolicy: "skip", limitPolicy: "skip" },
      { id: "checkin-opened", kind: "event", label: "Check-in opened", enabled: false, eventTopic: "checkin.opened" },
    ],
    starterState: { standupTime: "09:30" },
    testCases: [tc("standup", "Writes the three sections", { triggerId: "before-standup", expect: { contains: ["yesterday", "today"], noMutations: true } })],
  },
];

// ---------------------------------------------------------------- export

export function slugifyBotTitle(title: string): string {
  return title.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 60) || "bot";
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const jsonBytes = (v: unknown) => {
  try {
    return new TextEncoder().encode(JSON.stringify(v) ?? "").byteLength;
  } catch {
    return Infinity;
  }
};
const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

function triggerSpec(t: BotTrigger): NonNullable<BotPackBotSpec["triggers"]>[number] {
  const { lastFiredAt: _a, lastStatus: _b, fireCount: _c, lastFireId: _d, ...rest } = t;
  return clone(rest);
}

/**
 * The bots as a `mini.bot-pack/v2` pack. Handoffs between bots of the pack point at each other by slug, so the pack
 * imports anywhere; a handoff to a bot outside it keeps its id. No health, dead letters, trigger counters or chat.
 */
export function exportBotPack(convs: Conversation[], opts: { states?: Record<string, Record<string, unknown>>; includeTests?: boolean; now?: number } = {}): BotPackV2 {
  const bots = convs.filter((c) => c?.bot);
  const slugs = new Map<string, string>();
  const used = new Set<string>();
  for (const c of bots) {
    const base = slugifyBotTitle(c.title);
    let slug = base;
    for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;
    used.add(slug);
    slugs.set(c.id, slug);
  }
  return {
    schema: BOT_PACK_SCHEMA,
    exportedAt: opts.now ?? Date.now(),
    bots: bots.map((c): BotPackBotSpec => {
      const limits: NonNullable<BotPackBotSpec["limits"]> = {
        ...(c.botMaxSteps !== undefined ? { maxSteps: c.botMaxSteps } : {}),
        ...(c.botTokenBudget !== undefined ? { tokenBudget: c.botTokenBudget } : {}),
        ...(c.botMaxRunsPerHour !== undefined ? { maxRunsPerHour: c.botMaxRunsPerHour } : {}),
        ...(c.botCircuitThreshold !== undefined ? { circuitThreshold: c.botCircuitThreshold } : {}),
      };
      const state = opts.states?.[c.id];
      // Cut to its limits on the way out, so a pack this app wrote is always one it will take back.
      const identity = portableBotIdentity(clampBotIdentity(c.botIdentity));
      return {
        slug: slugs.get(c.id)!,
        title: c.title,
        ...(identity ? { identity } : {}),
        ...(c.botRole ? { role: c.botRole } : {}),
        ...(c.botPersona ? { persona: c.botPersona } : {}),
        ...(c.botInstructions ? { instructions: c.botInstructions } : {}),
        ...(c.botMode ? { mode: c.botMode } : {}),
        ...(c.botModel ? { model: c.botModel } : {}),
        ...(c.botTriageModel ? { triageModel: c.botTriageModel } : {}),
        ...(c.botFallbackModel ? { fallbackModel: c.botFallbackModel } : {}),
        ...(c.botThinking ? { thinking: c.botThinking } : {}),
        ...(Object.keys(limits).length ? { limits } : {}),
        ...(c.botAllowedActions?.length ? { allowedActions: [...c.botAllowedActions] } : {}),
        ...(c.botSkills?.length ? { skills: [...c.botSkills] } : {}),
        ...(c.botScheduleHint ? { scheduleHint: c.botScheduleHint } : {}),
        ...(c.botTriggers?.length ? { triggers: c.botTriggers.map(triggerSpec) } : {}),
        ...(c.botHandoffs?.length
          ? {
              handoffs: c.botHandoffs.map((h) => {
                const { targetBotId, ...rest } = clone(h);
                const slug = slugs.get(targetBotId);
                return slug ? { ...rest, targetSlug: slug } : { ...rest, targetBotId };
              }),
            }
          : {}),
        ...(c.botOutputSchema ? { outputSchema: clone(c.botOutputSchema) } : {}),
        ...(state && Object.keys(state).length ? { starterState: clone(state) } : {}),
        ...(opts.includeTests !== false && c.botTestCases?.length ? { testCases: clone(c.botTestCases) } : {}),
      };
    }),
  };
}

/** The longest name a bot is given when it is made (the create form's limit). */
const MAX_COPY_TITLE = 80;

/** A name for a copy of `title` that no bot in `taken` has: "X copy", then "X copy 2", "X copy 3". */
function copyTitle(title: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  for (let n = 1; ; n++) {
    const tail = n === 1 ? " copy" : ` copy ${n}`;
    const name = `${title.trim().slice(0, MAX_COPY_TITLE - tail.length).trimEnd()}${tail}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/**
 * A pack that makes a second bot like `conv`: its settings, test cases and face under a name no bot in `taken` has.
 * Its triggers are switched off under ids of their own (`newId`), so nothing fires twice until someone turns them
 * on. A bot that never chose a face is drawn from its id, so the copy is given that id as its seed and looks the
 * same. No chat, memory, health or picture: a pack has none of them.
 */
export function duplicateBotPack(conv: Conversation, taken: readonly string[], newId: (prefix: string) => string, now = Date.now()): BotPackV2 {
  if (!conv.bot) throw new Error("Only a bot can be duplicated.");
  const [spec] = exportBotPack([conv], { now }).bots;
  if (!spec) throw new Error("Only a bot can be duplicated.");
  const title = copyTitle(conv.title, taken);
  const identity: BotIdentity = { ...spec.identity, look: { ...spec.identity?.look, seed: spec.identity?.look?.seed || conv.id } };
  return {
    schema: BOT_PACK_SCHEMA,
    exportedAt: now,
    bots: [{
      ...spec,
      slug: slugifyBotTitle(title),
      title,
      identity,
      ...(spec.triggers ? { triggers: spec.triggers.map((t) => ({ ...t, id: newId("trg"), enabled: false })) } : {}),
    }],
  };
}

// ---------------------------------------------------------------- import

export interface BotImportPlanEntry {
  slug: string;
  action: "create" | "update";
  botId: string;
  title: string;
  /** Action patterns the bot gains: all of them for a new bot, those it did not have for an existing one. */
  addedScopes: string[];
  /** The pack carries an identity for this bot, which replaces the one an existing bot has (its picture stays). */
  identity?: true;
}

export type BotImportResult =
  | { ok: true; plan: BotImportPlanEntry[]; conversations: Conversation[]; starterStates: Record<string, Record<string, unknown>>; warnings: string[] }
  | { ok: false; errors: string[] };

type RawHandoff = Record<string, unknown> & { targetSlug?: unknown; targetBotId?: unknown };

/** One Builder v1 bot (`{ id, title, persona: { preset, instructions }, skills, mode, triggers, handoffs }`) as a v2 spec. */
function fromV1(raw: Record<string, unknown>): Record<string, unknown> {
  const persona = raw.persona;
  const presetOf = isObj(persona) ? persona.preset : persona;
  const name = [raw.title, raw.name, raw.id].find((x) => typeof x === "string" && x.trim()) as string | undefined;
  const instructions = [raw.instructions, isObj(persona) ? persona.instructions : undefined, raw.botInstructions].find((x) => typeof x === "string" && x.trim());
  return {
    ...raw,
    slug: typeof raw.slug === "string" && raw.slug.trim() ? raw.slug : slugifyBotTitle(typeof raw.id === "string" && raw.id.trim() ? raw.id : name ?? "bot"),
    title: name,
    persona: isBotPersona(presetOf) ? presetOf : undefined,
    ...(instructions ? { instructions } : {}),
  };
}

/** The raw bot entries of a pack, whichever shape it has. */
function rawBotsOf(raw: unknown, errors: string[]): { bots: Record<string, unknown>[]; v1: boolean } {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      errors.push("The pack is not valid JSON.");
      return { bots: [], v1: false };
    }
  }
  if (!isObj(value)) {
    errors.push("The pack must be a JSON object.");
    return { bots: [], v1: false };
  }
  if (value.schema === BOT_PACK_SCHEMA || value.schema === BOT_PACK_V1_SCHEMA) {
    if (!Array.isArray(value.bots) || !value.bots.length) errors.push("The pack has no bots.");
    else if (value.bots.length > MAX_PACK_BOTS) errors.push(`A pack holds at most ${MAX_PACK_BOTS} bots.`);
    else if (!value.bots.every(isObj)) errors.push("Every bot of the pack must be an object.");
    else return { bots: value.bots as Record<string, unknown>[], v1: value.schema === BOT_PACK_V1_SCHEMA };
    return { bots: [], v1: false };
  }
  if (value.schema !== undefined && value.schema !== "mini.bot/v1") {
    errors.push(`Unknown pack schema ${String(value.schema).slice(0, 60)}: expected ${BOT_PACK_SCHEMA}.`);
    return { bots: [], v1: false };
  }
  if (typeof value.name === "string" || typeof value.id === "string" || typeof value.title === "string") return { bots: [value], v1: true };
  errors.push(`The pack must be ${BOT_PACK_SCHEMA} (or a Builder .bot.json).`);
  return { bots: [], v1: false };
}

function parseTestCases(v: unknown, at: string, warnings: string[]): BotTestCase[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) {
    warnings.push(`${at}.testCases is not a list; left out.`);
    return undefined;
  }
  const out: BotTestCase[] = [];
  for (const [i, raw] of v.slice(0, MAX_BOT_TEST_CASES).entries()) {
    if (!isObj(raw) || typeof raw.label !== "string" || !raw.label.trim()) {
      warnings.push(`${at}.testCases[${i}] has no label; left out.`);
      continue;
    }
    const id = typeof raw.id === "string" && /^[A-Za-z0-9._:-]{1,100}$/.test(raw.id) ? raw.id : `case-${i + 1}`;
    if (out.some((c) => c.id === id)) continue;
    const expectRaw = isObj(raw.expect) ? raw.expect : undefined;
    const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string" && !!s.trim()).slice(0, 20).map((s) => s.slice(0, 500)) : undefined);
    const expect: NonNullable<BotTestCase["expect"]> = {
      ...(strs(expectRaw?.contains)?.length ? { contains: strs(expectRaw?.contains) } : {}),
      ...(strs(expectRaw?.notContains)?.length ? { notContains: strs(expectRaw?.notContains) } : {}),
      ...(typeof expectRaw?.maxSteps === "number" && expectRaw.maxSteps >= 0 ? { maxSteps: Math.floor(expectRaw.maxSteps) } : {}),
      ...(expectRaw?.noMutations === true ? { noMutations: true } : {}),
    };
    const payload = isObj(raw.payload) || typeof raw.payload === "string" ? raw.payload : undefined;
    if (payload !== undefined && jsonBytes(payload) > MAX_SAMPLE_PAYLOAD_BYTES) warnings.push(`${at}.testCases[${i}].payload is over 16 KB; left out.`);
    out.push({
      id,
      label: raw.label.trim().slice(0, 120),
      ...(typeof raw.triggerId === "string" && raw.triggerId ? { triggerId: raw.triggerId.slice(0, BOT_LIMITS.id) } : {}),
      ...(typeof raw.kind === "string" && ["schedule", "event", "webhook", "heartbeat", "mention"].includes(raw.kind) ? { kind: raw.kind as BotTestCase["kind"] } : {}),
      ...(typeof raw.event === "string" && raw.event ? { event: raw.event.slice(0, 120) } : {}),
      ...(typeof raw.prompt === "string" && raw.prompt.trim() ? { prompt: raw.prompt.slice(0, BOT_LIMITS.triggerPrompt) } : {}),
      ...(payload !== undefined && jsonBytes(payload) <= MAX_SAMPLE_PAYLOAD_BYTES ? { payload: clone(payload as BotTestCase["payload"]) } : {}),
      ...(Object.keys(expect).length ? { expect } : {}),
    });
  }
  return out;
}

interface ValidatedBot {
  slug: string;
  title: string;
  fields: Partial<Pick<Conversation, (typeof BOT_PACK_FIELDS)[number]>>;
  rawHandoffs: RawHandoff[];
  starterState?: Record<string, unknown>;
  /** Absent when the pack carries none (or an empty one), which leaves an existing bot's identity as it is. */
  identity?: BotIdentity;
}

function validateBot(raw: Record<string, unknown>, at: string, newId: (p: string) => string, errors: string[], warnings: string[]): ValidatedBot | undefined {
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 120) : "";
  if (!title) {
    errors.push(`${at}.title is required`);
    return undefined;
  }
  const slugRaw = typeof raw.slug === "string" && raw.slug.trim() ? raw.slug.trim() : slugifyBotTitle(title);
  const slug = slugifyBotTitle(slugRaw);
  const before = errors.length;
  const fail = (msg: string) => errors.push(`${at} (${title}): ${msg}`);
  const fields: ValidatedBot["fields"] = {};
  const str = (k: string, max: number): string | undefined => {
    const v = raw[k];
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v !== "string" || v.length > max) {
      fail(`${k} must be text of at most ${max} characters`);
      return undefined;
    }
    return v.trim() || undefined;
  };
  const role = str("role", BOT_LIMITS.role);
  const instructions = str("instructions", BOT_LIMITS.instructions);
  const model = str("model", BOT_LIMITS.model);
  const triageModel = str("triageModel", BOT_LIMITS.model);
  const fallbackModel = str("fallbackModel", BOT_LIMITS.model);
  const scheduleHint = str("scheduleHint", BOT_LIMITS.scheduleHint);
  if (role) fields.botRole = role;
  if (instructions) fields.botInstructions = instructions;
  if (model) fields.botModel = model;
  if (triageModel) fields.botTriageModel = triageModel;
  if (fallbackModel) fields.botFallbackModel = fallbackModel;
  if (scheduleHint) fields.botScheduleHint = scheduleHint;
  if (raw.mode !== undefined) {
    if (!MODES.includes(raw.mode as Mode)) fail("mode must be read, ask or full");
    else fields.botMode = raw.mode as Mode;
  }
  if (raw.thinking !== undefined) {
    if (!THINKING.includes(raw.thinking as Thinking)) fail("thinking must be off, on or hard");
    else fields.botThinking = raw.thinking as Thinking;
  }
  if (raw.persona !== undefined && raw.persona !== null) {
    if (!isBotPersona(raw.persona)) fail("persona must be concise, thorough, friendly, skeptical or custom");
    else fields.botPersona = raw.persona;
  }
  const limits = isObj(raw.limits) ? raw.limits : {};
  for (const [field, kind] of [["botMaxSteps", "maxSteps"], ["botTokenBudget", "tokenBudget"], ["botMaxRunsPerHour", "maxRunsPerHour"], ["botCircuitThreshold", "circuitThreshold"]] as const) {
    const v = limits[kind] ?? raw[kind];
    if (v === undefined) continue;
    const checked = checkBotBound(kind, v);
    if (!checked.ok) fail(checked.error);
    else fields[field] = checked.value;
  }
  if (raw.allowedActions !== undefined) {
    const list = Array.isArray(raw.allowedActions) ? raw.allowedActions.map((x) => (typeof x === "string" ? x.trim() : x)) : undefined;
    if (!list || list.length > BOT_LIMITS.scopes || !list.every(isBotScope)) fail(`allowedActions must be at most ${BOT_LIMITS.scopes} action patterns`);
    else if (list.length) fields.botAllowedActions = [...new Set(list as string[])];
  }
  if (raw.skills !== undefined) {
    const skills = parseBotSkills(raw.skills);
    if (!skills.ok) fail(skills.error);
    else if (skills.value.length) fields.botSkills = skills.value;
  }
  if (raw.triggers !== undefined) {
    const triggers = parseBotTriggers(raw.triggers, newId);
    if (!triggers.ok) fail(triggers.error);
    else if (triggers.value.length) fields.botTriggers = triggers.value;
  }
  if (raw.outputSchema !== undefined) {
    if (!isObj(raw.outputSchema) || jsonBytes(raw.outputSchema) > MAX_OUTPUT_SCHEMA_BYTES) warnings.push(`${at}.outputSchema must be a JSON object of at most 8 KB; left out.`);
    else fields.botOutputSchema = clone(raw.outputSchema);
  }
  const tests = parseTestCases(raw.testCases, at, warnings);
  if (tests?.length) fields.botTestCases = tests;
  let starterState: Record<string, unknown> | undefined;
  if (raw.starterState !== undefined && raw.starterState !== null) {
    if (!isObj(raw.starterState) || jsonBytes(raw.starterState) > MAX_STARTER_STATE_BYTES) warnings.push(`${at}.starterState must be a JSON object of at most 4 KB; left out.`);
    else if (Object.keys(raw.starterState).length) starterState = clone(raw.starterState);
  }
  for (const stale of ["health", "botHealth", "deadLetters", "dlq", "items", "history"]) if (raw[stale] !== undefined) warnings.push(`${at}.${stale} is runtime state and was not imported.`);
  const rawHandoffs = raw.handoffs === undefined ? [] : Array.isArray(raw.handoffs) ? raw.handoffs.filter(isObj) as RawHandoff[] : (fail("handoffs must be a list"), []);
  // A pack never says a picture is stored: the picture is not in it.
  const parsedIdentity = parseBotIdentity(raw.identity);
  if (!parsedIdentity.ok) fail(parsedIdentity.error);
  const identity = parsedIdentity.ok ? portableBotIdentity(parsedIdentity.value) : undefined;
  if (errors.length > before) return undefined;
  return { slug, title, fields, rawHandoffs, ...(starterState ? { starterState } : {}), ...(identity ? { identity } : {}) };
}

/**
 * Plan (and build) the import of a pack: `mini.bot-pack/v2`, a Builder `mini.bot-pack/v1` pack, or one Builder v1 bot.
 * A bot whose title or slug matches an existing bot updates it (its chat, health and counters stay); any other is made
 * new. Handoffs naming a bot of the pack by `targetSlug` (or by its slug as `targetBotId`) point at that bot's real id
 * after import; handoffs to bots that exist nowhere are dropped with a warning. Everything is checked with the same
 * limits Bot Studio uses; nothing is imported when anything is invalid.
 */
export function importBotPack(raw: unknown, opts: { existing: Conversation[]; newId: (prefix: string) => string; now?: number }): BotImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { bots: rawBots, v1 } = rawBotsOf(raw, errors);
  if (errors.length) return { ok: false, errors };
  const now = opts.now ?? Date.now();
  const existingBots = opts.existing.filter((c) => c?.bot);
  const validated: ValidatedBot[] = [];
  for (const [i, entry] of rawBots.entries()) {
    const spec = v1 || isObj(entry.persona) || (entry.title === undefined && typeof entry.name === "string") ? fromV1(entry) : entry;
    const bot = validateBot(spec, `bots[${i}]`, opts.newId, errors, warnings);
    if (bot) validated.push(bot);
  }
  const slugCount = new Map<string, number>();
  for (const b of validated) slugCount.set(b.slug, (slugCount.get(b.slug) ?? 0) + 1);
  for (const [slug, n] of slugCount) if (n > 1) errors.push(`The slug ${slug} is used by ${n} bots of the pack.`);
  if (errors.length) return { ok: false, errors };

  // Pass 1: a real id for every bot of the pack (an existing bot's when it matches).
  const plan: BotImportPlanEntry[] = [];
  const idBySlug = new Map<string, string>();
  const claimed = new Set<string>();
  for (const b of validated) {
    const match = existingBots.find((c) => !claimed.has(c.id) && (c.title.trim().toLowerCase() === b.title.toLowerCase() || slugifyBotTitle(c.title) === b.slug));
    if (match) claimed.add(match.id);
    const botId = match?.id ?? opts.newId("bot");
    idBySlug.set(b.slug, botId);
    const scopes = b.fields.botAllowedActions ?? [];
    const had = new Set(match?.botAllowedActions ?? []);
    plan.push({ slug: b.slug, action: match ? "update" : "create", botId, title: b.title, addedScopes: match ? scopes.filter((s) => !had.has(s)) : [...scopes], ...(b.identity ? { identity: true as const } : {}) });
    if (match && !match.botAllowedActions?.length && scopes.length) warnings.push(`${b.title}: the existing bot had no action limits; the pack limits it to ${scopes.length} pattern${scopes.length === 1 ? "" : "s"}.`);
  }

  // Pass 2: handoffs to real ids, then the conversations.
  const existingIds = new Set(existingBots.map((c) => c.id));
  const conversations: Conversation[] = [];
  const starterStates: Record<string, Record<string, unknown>> = {};
  for (const [i, b] of validated.entries()) {
    const entry = plan[i]!;
    const resolved: Record<string, unknown>[] = [];
    for (const h of b.rawHandoffs) {
      const slugRef = typeof h.targetSlug === "string" && h.targetSlug.trim() ? slugifyBotTitle(h.targetSlug) : undefined;
      const idRef = typeof h.targetBotId === "string" ? h.targetBotId.trim() : "";
      const target = (slugRef && idBySlug.get(slugRef)) || (idRef && idBySlug.get(slugifyBotTitle(idRef))) || (idRef && existingIds.has(idRef) ? idRef : undefined);
      if (!target) {
        warnings.push(`${b.title}: the handoff to ${slugRef ?? (idRef || "(no bot)")} names no bot of the pack or the workspace; left out.`);
        continue;
      }
      const { targetSlug: _s, ...rest } = h;
      const title = typeof h.targetBotTitle === "string" ? h.targetBotTitle : validated.find((x) => idBySlug.get(x.slug) === target)?.title ?? existingBots.find((c) => c.id === target)?.title;
      resolved.push({ ...rest, targetBotId: target, ...(title ? { targetBotTitle: title } : {}) });
    }
    let handoffs: BotHandoffRule[] = [];
    if (resolved.length) {
      const parsed = parseBotHandoffs(resolved, opts.newId);
      if (!parsed.ok) {
        errors.push(`${b.title}: ${parsed.error}`);
        continue;
      }
      handoffs = parsed.value.filter((r) => {
        if (r.targetBotId !== entry.botId) return true;
        warnings.push(`${b.title}: a handoff to itself was left out.`);
        return false;
      });
    }
    const fields = { ...b.fields, ...(handoffs.length ? { botHandoffs: handoffs } : {}) };
    const prior = existingBots.find((c) => c.id === entry.botId);
    if (prior) {
      const next: Conversation = clone(prior);
      for (const k of BOT_PACK_FIELDS) delete (next as unknown as Record<string, unknown>)[k];
      Object.assign(next, clone(fields));
      // A trigger the bot already had keeps its counters, and who made it while it says the same.
      if (next.botTriggers && prior.botTriggers) {
        next.botTriggers = keepTriggerMakers(next.botTriggers, prior.botTriggers)!.map((t) => {
          const old = prior.botTriggers!.find((o) => o.id === t.id);
          return old ? { ...t, ...(old.lastFiredAt ? { lastFiredAt: old.lastFiredAt } : {}), ...(old.lastStatus ? { lastStatus: old.lastStatus } : {}), ...(old.fireCount ? { fireCount: old.fireCount } : {}) } : t;
        });
      }
      // The pack's identity replaces the bot's whole, except the picture, which is the bot's own and is not in a pack.
      if (b.identity) next.botIdentity = portableBotIdentity(b.identity, heldPicture(prior.botIdentity?.look));
      next.title = b.title;
      next.updatedAt = now;
      conversations.push(next);
    } else {
      conversations.push({ id: entry.botId, title: b.title, createdAt: now, updatedAt: now, items: [], history: [], bot: true, titleSet: true, ...clone(fields), ...(b.identity ? { botIdentity: b.identity } : {}) });
    }
    if (b.starterState) starterStates[entry.botId] = b.starterState;
  }
  if (errors.length) return { ok: false, errors };
  if (v1) warnings.push("Imported from a Builder v1 pack: check each bot's triggers before turning them on.");
  return { ok: true, plan, conversations, starterStates, warnings };
}

/** What an import may change on a bot that is already here: the settings a pack carries, and the bot's identity. */
export const BOT_IMPORT_FIELDS = [...BOT_PACK_FIELDS, "botIdentity"] as const satisfies readonly (keyof Conversation)[];

/**
 * Writes one planned update onto the bot's record as it is stored now, which may be newer than the copy the import was
 * planned against. Every setting a pack carries is replaced, or removed when the pack has none. The identity is replaced
 * only when the pack carried one, and a picture the bot has now stays its own. The chat, health and counters are not
 * touched.
 */
export function applyImportedBot(cur: Conversation, planned: Conversation, entry: BotImportPlanEntry, now = Date.now()): void {
  const target = cur as unknown as Record<string, unknown>;
  const source = planned as unknown as Record<string, unknown>;
  for (const k of BOT_PACK_FIELDS) {
    if (source[k] === undefined) delete target[k];
    else target[k] = source[k];
  }
  if (entry.identity) {
    const identity = portableBotIdentity(planned.botIdentity, heldPicture(cur.botIdentity?.look));
    if (identity) cur.botIdentity = identity;
    else delete cur.botIdentity;
  }
  cur.title = planned.title;
  cur.updatedAt = now;
}

/** An archetype as a one-bot v2 pack (Bot Studio's "start from an archetype"). */
export function archetypePack(slug: string, now = Date.now()): BotPackV2 | undefined {
  const spec = BOT_ARCHETYPES.find((a) => a.slug === slug);
  return spec ? { schema: BOT_PACK_SCHEMA, exportedAt: now, bots: [clone(spec)] } : undefined;
}

/** Every archetype as one pack (their handoffs resolve to each other on import). */
export function allArchetypesPack(now = Date.now()): BotPackV2 {
  return { schema: BOT_PACK_SCHEMA, exportedAt: now, bots: clone(BOT_ARCHETYPES as BotPackBotSpec[]) };
}
