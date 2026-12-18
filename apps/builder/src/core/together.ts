// Build an app together (Labs, Builder setting `labsTogether`, off by default; design: docs/design/creative-build-together.md).
// A Creative session on this device asks Builder, over the frame link `work.together.builder` (@mini/sdk workTogether.ts), to
// build what the group chose, after the bench person pressed Build it there. Builder builds it like any ask typed in its chat,
// and publishes what the session should see: the phase, the app's name, the planned steps and the one in progress, one line of
// what it is changing, and the app's parts. Words only: never code, a file name, a key or another app of the person's.
//
// Made together (work.together 1.1, `credit`): when the person whose Builder built the session's app presses Finish in Creative,
// the first names of everyone who made it come here, and Builder keeps them with that app (on this device, `TOGETHER_CREDITS_KEY`)
// and says them in one quiet line on the app's working screen: "Made together by Ana, Kenji and Jun". Names only, read again
// through the SDK's strict parser on the way back in.
//
// Pure: no Preact, no host. The UI (ui/App.tsx) keeps one `TogetherRun` for the turn the session sent and turns it into the
// state with `togetherState`; `publishGate` keeps the link to a few messages a second.
import { parseTogetherCredit, type TogetherBuild, type TogetherCredit, type TogetherPhase, type TogetherState, type WorkScreen } from "@mini/sdk";
import { type BuildStep, type StepsRead, pressRows } from "./planSteps";
import type { Tracked } from "./watchWork";

/** The Builder setting that turns the lab on. */
export const TOGETHER_SETTING = "labsTogether";

export const togetherOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[TOGETHER_SETTING] === true;

/** How a session's turn ended. */
export type TogetherEnd = "done" | "stopped" | "failed";

/** What Builder knows of the turn a session sent, as it goes. */
export interface TogetherRun {
  turn: string;
  /** A new app (no file yet), or a change to the session's app. Only the words of `doing` differ. */
  fresh: boolean;
  /** The app's name: its own, or the one the model planned. */
  app?: string;
  /** Where the engine is (BuildProgress `stepOf`, and "checking" when the smoke run starts). */
  step?: BuildStep;
  /** What the writing reply says of its own steps (Steps made for each build), as it streams. */
  read?: StepsRead;
  /** Where each edit of the reply lands (Watch it work's reading), for the one line of what it is changing. */
  claims?: readonly Tracked[];
  /** The app's parts in page order, from the latest version of its page Builder has. */
  screen?: WorkScreen;
  end?: TogetherEnd;
}

const BUSY_WORDS: Record<BuildStep, string> = {
  reading: "Reading the ask",
  writing: "Writing the change",
  checking: "Trying it out",
  fixing: "Fixing a problem it found",
};

// The same plain names Watch it work's frame gives a part (watchWork.ts `bootWatch`), read here from the edit's own markup.
const KIND: Record<string, string> = {
  button: "button", a: "link", input: "text box", textarea: "text box", select: "choice", img: "picture", h1: "heading",
  h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading", p: "text", label: "label", li: "row",
  ul: "list", ol: "list", table: "table", form: "form", nav: "menu", header: "header", footer: "footer", section: "section",
};

/**
 * One line of what an edit is changing, from Watch it work's reading of the reply: "Changing the heading “Habits”", "Changing
 * the look of the whole app", "Changing how it works". A part with no words of its own says nothing (its ids and selectors are
 * code, and code never leaves Builder); nor does an edit the person said to leave.
 */
export function claimLine(c: Tracked): string | undefined {
  if (c.left) return undefined;
  const s = c.hints.scope;
  if (s === "look") return "Changing the look of the whole app";
  if (s === "how") return "Changing how it works";
  if (s === "all") return "Writing the app again";
  const words = c.hints.texts[0]?.replace(/\s+/g, " ").trim();
  if (!words) return undefined;
  const tag = /<([a-z][a-z0-9]*)\b/i.exec(c.search)?.[1]?.toLowerCase();
  const kind = tag ? KIND[tag] : undefined;
  return kind ? `Changing the ${kind} “${words}”` : `Changing “${words}”`;
}

/** The line for the newest edit: the one still being written, else the last one. */
export function claimsLine(claims: readonly Tracked[] | undefined): string | undefined {
  if (!claims?.length) return undefined;
  const writing = claims.filter((c) => c.state === "writing");
  for (const c of [...writing, ...claims].reverse()) {
    const l = claimLine(c);
    if (l) return l;
  }
  return undefined;
}

/** The phase a running turn is in: writing until the engine tries the result, checking from then on. */
export function togetherPhase(r: Pick<TogetherRun, "step" | "end">): Exclude<TogetherPhase, "idle"> {
  if (r.end) return r.end;
  return r.step === "checking" || r.step === "fixing" ? "checking" : "writing";
}

/**
 * The state for the session, before `fitTogetherState` cuts it to the link's limits. Idle when there is no session turn or
 * the person has another app open in Builder (`here` false), so nothing about that app is sent.
 *
 * Steps: the model's own plan once its line has arrived (the step in progress moves only on its markers; -1 before the first),
 * else the three steps a build has always shown, which the plan replaces when it comes. From checking on, and once done, the
 * step is the last one: every planned step is written.
 */
export function togetherState(r: TogetherRun | null | undefined, here: boolean, at: number): Omit<TogetherState, "v"> {
  if (!r || !here) return { phase: "idle", at };
  const phase = togetherPhase(r);
  const out: Omit<TogetherState, "v"> = { phase, turn: r.turn, at };
  if (r.app?.trim()) out.app = r.app;
  const plan = r.read?.plan;
  const after = phase === "checking" || phase === "done";
  if (plan) {
    out.steps = [...plan.steps];
    out.step = after ? plan.steps.length - 1 : r.read?.marked ? r.read.at : -1;
  } else {
    const view = pressRows(undefined, after ? "checking" : r.step);
    out.steps = view.rows.map((x) => x.label);
    out.step = phase === "done" ? view.rows.length - 1 : view.rows.findIndex((x) => x.state === "now");
  }
  if (phase === "writing" || phase === "checking") {
    const doing = phase === "checking"
      ? BUSY_WORDS[r.step === "fixing" ? "fixing" : "checking"]
      : claimsLine(r.claims) ?? (plan && r.read?.marked ? plan.steps[r.read.at] : undefined)
        ?? (r.step === "writing" ? (r.fresh ? "Writing the app" : BUSY_WORDS.writing) : BUSY_WORDS.reading);
    if (doing) out.doing = doing;
  }
  if (r.screen?.length) out.screen = r.screen;
  return out;
}

/** What Builder's thread shows for a session's ask: where it came from on its own line, then the group's words. */
export function togetherAsk(b: Pick<TogetherBuild, "ask" | "session" | "by">): string {
  const from = [b.session, b.by].map((s) => s.trim()).filter(Boolean).join(" · ");
  return `From ${from || "a session in Creative"}\n\n${b.ask}`;
}

/** At most this often (ms) while the phase stays the same: about four messages a second. */
export const PUBLISH_GAP_MS = 250;

export interface PublishGate {
  /** Send `s` now when its phase changed or the last send was long enough ago; otherwise once the gap is over. */
  push(s: Omit<TogetherState, "v">): void;
  /** Drop what waits (the provider is closing). */
  close(): void;
}

/**
 * Keeps the link to a few messages a second. A new phase goes at once (the session rings on "done" without delay); within a
 * phase the newest state waits for the gap, and a state that says the same as the last one sent (but for `at`) is not sent.
 */
export function publishGate(
  send: (s: Omit<TogetherState, "v">) => void,
  o: { gapMs?: number; now?: () => number; later?: (f: () => void, ms: number) => unknown; cancel?: (h: unknown) => void } = {},
): PublishGate {
  const gap = o.gapMs ?? PUBLISH_GAP_MS;
  const now = o.now ?? Date.now;
  const later = o.later ?? ((f: () => void, ms: number) => setTimeout(f, ms));
  const cancel = o.cancel ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let lastAt = Number.NEGATIVE_INFINITY;
  let lastPhase: TogetherPhase | null = null;
  let lastKey = "";
  let waiting: Omit<TogetherState, "v"> | null = null;
  let timer: unknown = null;
  const keyOf = (s: Omit<TogetherState, "v">) => { const { at: _at, ...rest } = s; return JSON.stringify(rest); };
  const fire = (s: Omit<TogetherState, "v">) => {
    if (timer !== null) { cancel(timer); timer = null; }
    waiting = null;
    lastAt = now();
    lastPhase = s.phase;
    lastKey = keyOf(s);
    send(s);
  };
  return {
    push(s) {
      if (s.phase !== lastPhase) { fire(s); return; }
      if (keyOf(s) === lastKey) { waiting = null; return; }
      const wait = lastAt + gap - now();
      if (wait <= 0) { fire(s); return; }
      waiting = s;
      if (timer === null) timer = later(() => { timer = null; if (waiting) fire(waiting); }, wait);
    },
    close() {
      if (timer !== null) cancel(timer);
      timer = null;
      waiting = null;
    },
  };
}

/** Where Builder keeps, on this device, which app the together link last built, so the next turn changes that app. */
export const TOGETHER_KEY = "mini.builder.together.v1";
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

/** The kept record, or null when there is none or it cannot be trusted. */
export function readTogetherProject(stored: unknown): string | null {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null;
  const o = stored as Record<string, unknown>;
  return o.v === 1 && typeof o.project === "string" && PROJECT.test(o.project) ? o.project : null;
}

export const togetherRecord = (project: string): { v: 1; project: string } => ({ v: 1, project });

// ---------------------------------------------------------------- made together

/** Where Builder keeps, on this device, who made each app a session built together. */
export const TOGETHER_CREDITS_KEY = "mini.builder.together.credits.v1";
/** At most this many apps keep a credit; the oldest go first. */
export const CREDITS_KEPT = 40;
export interface KeptCredit { turn: string; names: string[]; at: number }
export interface KeptCredits { v: 1; apps: Record<string, KeptCredit> }

/** The kept credits, each read again as the link reads a credit; what cannot be trusted is left out. Never throws. */
export function readTogetherCredits(stored: unknown): Record<string, KeptCredit> {
  const out: Record<string, KeptCredit> = {};
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return out;
  const o = stored as Record<string, unknown>;
  if (o.v !== 1 || !o.apps || typeof o.apps !== "object" || Array.isArray(o.apps)) return out;
  for (const [project, v] of Object.entries(o.apps as Record<string, unknown>)) {
    if (!PROJECT.test(project) || !v || typeof v !== "object" || Array.isArray(v)) continue;
    const { at, ...rest } = v as Record<string, unknown>;
    const c = parseTogetherCredit(rest);
    if (!c || typeof at !== "number" || !Number.isSafeInteger(at) || at < 0) continue;
    out[project] = { turn: c.turn, names: c.names, at };
  }
  return out;
}

/** The names kept for an app, or null when it has none. */
export function creditFor(stored: unknown, project: string | null | undefined): string[] | null {
  if (!project) return null;
  return readTogetherCredits(stored)[project]?.names ?? null;
}

/** The kept credits with this app's credit (a later Finish replaces an earlier one), the oldest dropped past `CREDITS_KEPT`. */
export function withCredit(stored: unknown, project: string, c: TogetherCredit, at: number): KeptCredits {
  const apps = readTogetherCredits(stored);
  if (PROJECT.test(project)) apps[project] = { turn: c.turn, names: [...c.names], at };
  const keep = Object.entries(apps).sort((a, b) => b[1].at - a[1].at).slice(0, CREDITS_KEPT);
  return { v: 1, apps: Object.fromEntries(keep) };
}
