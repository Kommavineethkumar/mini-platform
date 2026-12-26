// First-week steps (flow ONB-23, the pure half): what this device remembers about a person's first seven days and which single
// step, if any, the empty command bar suggests. No DOM, no signals, no clock: callers pass `now`. state/firstWeek.ts is the live half.

/** localStorage: per device, never synced and never sent anywhere. */
export const FIRST_WEEK_KEY = "mini.firstWeek.v1";

/** A week, and no longer: after it the suggestions never show again. */
export const WEEK_MS = 7 * 86_400_000;
const DAY_MS = 86_400_000;

/** The useful ones first: each of those is only suggested once it would do something, so a new person meets the last two first. */
export const WEEK_STEP_IDS = ["beside", "arrangement", "pin", "import", "model"] as const;
export type WeekStepId = (typeof WEEK_STEP_IDS)[number];
export const isWeekStepId = (v: unknown): v is WeekStepId => typeof v === "string" && (WEEK_STEP_IDS as readonly string[]).includes(v);

export interface WeekStep { title: string; sub: string; keywords: string[]; icon: string }

/** The words of each step. Plain: no codenames, no ids. */
export const WEEK_STEPS: Record<WeekStepId, WeekStep> = {
  beside: { title: "Put two apps side by side", sub: "The last two you used, next to each other, with Undo", keywords: ["split", "side by side", "two apps", "beside", "panes"], icon: "columns" },
  arrangement: { title: "Save these panes", sub: "One press in the sidebar brings them back", keywords: ["layout", "save", "arrangement", "panes"], icon: "layers" },
  pin: { title: "Pin the apps you use most", sub: "They lead the sidebar, with Undo", keywords: ["pin", "sidebar", "favourites", "favorites", "apps"], icon: "pin" },
  import: { title: "Move in your bookmarks", sub: "Bring them over from another browser, one box at a time", keywords: ["bookmarks", "import", "moving", "another browser", "chrome", "safari", "firefox", "move in"], icon: "box" },
  model: { title: "Connect a model", sub: "So the Agent can answer. Opens Settings › Agent › Models", keywords: ["model", "api key", "agent", "ai", "provider", "ollama", "anthropic", "openai", "connect"], icon: "key" },
};

export interface WeekMemory {
  /** When the first week began (ms since the epoch), or null before the shell first ran here. */
  since: number | null;
  /** Someone who already used Mini before this existed: they never get the week. */
  retired: boolean;
  /** Steps that were done. */
  done: WeekStepId[];
  /** Steps put off with "Not now". They stay hidden for good on this device. */
  skipped: WeekStepId[];
}

export const EMPTY_WEEK: WeekMemory = { since: null, retired: false, done: [], skipped: [] };

const ids = (v: unknown): WeekStepId[] => (Array.isArray(v) ? WEEK_STEP_IDS.filter((id) => v.includes(id)) : []);

/** What was stored, or the empty week when nothing (or nothing readable) was. */
export function parseWeek(raw: string | null | undefined): WeekMemory {
  if (!raw) return EMPTY_WEEK;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return EMPTY_WEEK; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return EMPTY_WEEK;
  const o = v as Record<string, unknown>;
  const since = typeof o.since === "number" && Number.isFinite(o.since) && o.since > 0 ? o.since : null;
  return { since, retired: o.retired === true, done: ids(o.done), skipped: ids(o.skipped) };
}

export const serializeWeek = (m: WeekMemory): string => JSON.stringify({ since: m.since, retired: m.retired, done: m.done, skipped: m.skipped });

/**
 * The first call starts the week at `now`, or retires it for someone who already uses Mini. A stamp more than a day in the
 * future (the clock was wrong) is rewritten to `now` so the week cannot hide forever. Otherwise the same object.
 */
export function stampWeek(m: WeekMemory, now: number, alreadyUsingMini: boolean): WeekMemory {
  if (m.retired) return m;
  if (m.since === null) return alreadyUsingMini ? { ...m, retired: true } : { ...m, since: now };
  return m.since > now + DAY_MS ? { ...m, since: now } : m;
}

/** True during the seven days from the stamp. */
export const weekOpen = (m: WeekMemory, now: number): boolean => !m.retired && m.since !== null && now >= m.since && now - m.since < WEEK_MS;

const add = (list: WeekStepId[], id: WeekStepId): WeekStepId[] => WEEK_STEP_IDS.filter((x) => x === id || list.includes(x));

/** `m` with `id` done (the same object when it already was). */
export const markWeekDone = (m: WeekMemory, id: WeekStepId): WeekMemory => (m.done.includes(id) ? m : { ...m, done: add(m.done, id) });

/** `m` with `id` put off for good (the same object when it already was). */
export const skipWeekStep = (m: WeekMemory, id: WeekStepId): WeekMemory => (m.skipped.includes(id) ? m : { ...m, skipped: add(m.skipped, id) });

export interface WeekContext {
  /** Settings › General › Show tips is off. */
  tipsOff: boolean;
  /** Moving day is on and the Browser app is installed, so the import page is not a dead end. */
  importReady: boolean;
  /** A model or agent is connected; null when that could not be checked (the host is unreachable). */
  modelConnected: boolean | null;
  /** What pressing would do something for now (frame/firstWeekSteps.ts): two apps to put side by side, panes worth saving, apps to pin. */
  can?: Partial<Record<"beside" | "arrangement" | "pin", boolean>>;
}

/** The one step to suggest now, or null. Only a model that is known to be missing is suggested. */
export function nextWeekStep(m: WeekMemory, now: number, ctx: WeekContext): WeekStepId | null {
  if (ctx.tipsOff || !weekOpen(m, now)) return null;
  const open = (id: WeekStepId) => !m.done.includes(id) && !m.skipped.includes(id);
  for (const id of ["beside", "arrangement", "pin"] as const) if (ctx.can?.[id] && open(id)) return id;
  if (ctx.importReady && open("import")) return "import";
  if (ctx.modelConnected === false && open("model")) return "model";
  return null;
}

/** The group the launcher shows the step in. */
export const SUGGESTED_GROUP_KEY = "firstWeek";
