// Widget suggestions (docs/design/app-kinds.md § 7.3 B, AK10, D29; CONTRACT § 3.7 "Suggestions"). Pure, no imports.
//
// An app can suggest one of its widgets (`mini.widgets.suggest`, or a `relevance` rule on a `widget` surface) and Mini can suggest one
// from local usage counters. From the same counters Mini can also suggest a small app to build, for a few actions of different
// apps the person keeps pressing. Only the host shows them (the Suggested shelf), only the person adds. The shell applies the limits
// (`ui/shell/src/state/suggestionsModel.ts`); the numbers are the twin of `mini_contract::suggestions::limits`.

export const SUGGESTION_LIMITS = {
  /** From one app: 3 a day and 1 an hour. The 4th in a day is dropped. */
  perAppPerDay: 3,
  perAppPerHour: 1,
  /** Across apps and Mini's own usage suggestions together. */
  perDay: 6,
  /** "Not now" hides a suggestion for this many days. */
  notNowDays: 7,
  /** The same suggestion dismissed this many times is dropped for good. */
  dismissalsToDrop: 2,
  reasonMax: 80,
  defaultTtlHours: 72,
  /** Usage: an app opened this many times in the window suggests its widget; an action pressed this many times suggests building one. */
  usageOpens: 8,
  usageActions: 5,
  usageWindowDays: 7,
  /** Usage: this many actions pressed that often, from at least `usageAppApps` apps, suggest building a small app for them. */
  usageAppActions: 3,
  usageAppApps: 2,
} as const;

export type SuggestionSource = "app" | "usage";
/** `add`: an installed widget the person can place. `build`: no widget fits yet, or (with `steps`) no app does; "Build one" opens the Builder prefilled. */
export type SuggestionKind = "add" | "build";
/** What the person can do with a card. `neverThis`: never this one suggestion again (the others stay). */
export type SuggestionOp = "add" | "build" | "notNow" | "neverApp" | "neverUsage" | "neverThis";
export const SUGGESTION_OPS: readonly SuggestionOp[] = ["add", "build", "notNow", "neverApp", "neverUsage", "neverThis"];

/**
 * The one "Don't suggest" button's menu (Portal flow LIB-21): "This one" always, then the wider choice the card's source allows,
 * "From my usage" for a usage card (which also switches the counters off) or "From <app>" for an app's own card.
 */
export function dontSuggestChoices(c: Pick<SuggestionCard, "source" | "appName">): { op: SuggestionOp; label: string; sub: string }[] {
  return [
    { op: "neverThis", label: "This one", sub: "Never this suggestion again" },
    c.source === "usage"
      ? { op: "neverUsage", label: "From my usage", sub: "No suggestions from how you use Mini, and its counters are cleared" }
      : { op: "neverApp", label: `From ${c.appName}`, sub: `No widget suggestions from ${c.appName}` },
  ];
}

/** One action a suggested app would bring together, by its titles. */
export interface SuggestionStep { appName: string; actionTitle: string }

/** What a shelf draws: names and a reason, never an item of the app's data (glance level). */
export interface SuggestionCard {
  id: string;
  source: SuggestionSource;
  kind: SuggestionKind;
  app: string;
  appName: string;
  /** `add`: the widget's id and title. */
  widget?: string;
  widgetTitle?: string;
  /** `build`: the action the widget would show. */
  action?: string;
  actionTitle?: string;
  /** `build`, for an app instead of a widget: the actions it would bring together. `app` is then the Builder. */
  steps?: SuggestionStep[];
  /** At most 80 characters. */
  reason: string;
  createdAt: number;
}

/** `relevance` of a `widget` surface: `{reason, when?: {path, op, value}}`. */
export interface RelevanceRule { reason: string; when?: { path: string; op: ">" | ">=" | "<" | "<=" | "==" | "!="; value: number | string } }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A suggestion's words: control characters removed, trimmed, cut to 80 characters. Empty if nothing is left. */
export function cleanReason(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = Array.from(v).filter((c) => !/\p{Cc}/u.test(c)).join("").replace(/\s+/g, " ").trim();
  const chars = Array.from(t);
  return chars.length > SUGGESTION_LIMITS.reasonMax ? chars.slice(0, SUGGESTION_LIMITS.reasonMax - 1).join("").trimEnd() + "…" : t;
}

/** A rule read leniently (the host checked it at install); `null` when it is not usable. */
export function relevanceOf(v: unknown): RelevanceRule | null {
  if (!isObj(v)) return null;
  const reason = cleanReason(v.reason);
  if (!reason) return null;
  const out: RelevanceRule = { reason };
  if (isObj(v.when)) {
    const w = v.when;
    if (typeof w.path !== "string" || typeof w.op !== "string" || !(typeof w.value === "number" || typeof w.value === "string")) return null;
    if (![">", ">=", "<", "<=", "==", "!="].includes(w.op)) return null;
    out.when = { path: w.path, op: w.op as NonNullable<RelevanceRule["when"]>["op"], value: w.value };
  }
  return out;
}

/** `$.a.b` into `data`. */
export function valueAt(data: unknown, path: string): unknown {
  if (!path.startsWith("$.")) return undefined;
  let cur: unknown = data;
  for (const seg of path.slice(2).split(".")) {
    if (!isObj(cur) || !(seg in cur)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

/** Does the rule hold for the widget's data? A rule with no condition always holds; a condition on data that is not there does not. */
export function relevanceHolds(rule: RelevanceRule, data: unknown): boolean {
  if (!rule.when) return true;
  const v = valueAt(data, rule.when.path);
  const w = rule.when.value;
  if (typeof v === "number" && typeof w === "number") {
    switch (rule.when.op) {
      case ">": return v > w; case ">=": return v >= w; case "<": return v < w; case "<=": return v <= w; case "==": return v === w; case "!=": return v !== w;
    }
  }
  if (typeof v === "string" && typeof w === "string") return rule.when.op === "==" ? v === w : rule.when.op === "!=" ? v !== w : false;
  return false;
}

// ---------------------------------------------------------------- Dashboard that writes itself (labs.dashwrite)
// The shell notices, on this device, how an app is used (opened at what time of day, sitting in a room you enter, events on Schedule,
// tabs you keep going back to) and sends the Dashboard one hint per app: a because line and the plain facts behind it. The Dashboard
// picks the widget and shows it as a ghost; only the person's press adds it. A hint carries app names, times and counts, never an
// item of an app's data (no titles, no pages).

export type DashWriteSignal = "opens" | "counted" | "room" | "schedule" | "gravity";
export const DASHWRITE_SIGNALS: readonly DashWriteSignal[] = ["opens", "counted", "room", "schedule", "gravity"];

export interface DashWriteHint {
  app: string;
  appName: string;
  /** One sentence, at most 80 characters: "You open Schedule most mornings". */
  because: string;
  /** What was noticed, newest first, at most 6 short lines: "Opened Monday at 9:04". */
  evidence: string[];
  signals: DashWriteSignal[];
  /** Higher is stronger. */
  score: number;
  /**
   * The rules behind the hint, strongest first, each with the lines it rests on. The Dashboard shows these lines as switches
   * ("toggle what you did this week") and works the hint out again from the lines left on. Absent from an older shell.
   */
  parts?: DashWritePart[];
}

/** One thing Mini noticed. `id` names the moment, not the words ("opens:<app>:<time>"), so a line switched off stays off as days pass. */
export interface DashWriteLine { id: string; text: string }

/** One rule behind a hint. */
export interface DashWritePart {
  signal: DashWriteSignal;
  /** The rule's because line while every one of its lines counts. */
  because: string;
  /** Its because line while only some of its lines count; `{n}` is how many still do. */
  partial: { one: string; many: string };
  score: number;
  lines: DashWriteLine[];
}

export const DASHWRITE_LIMITS = {
  /** Hints sent at most. */
  hints: 8,
  /** Evidence lines per hint, and lines across a hint's parts. */
  evidence: 6,
  /** A line's id, in characters. */
  lineId: 200,
} as const;
