// Orchestrator for the html app engine (build plan §1.12, with plan-review item 10). One `runTurn`
// takes the person's ask from request to committed snapshot: stream the reply, parse it, apply edits
// or take the whole document, sanitise, check, derive capabilities, smoke-run, repair, commit.
//
// The model and the smoke run are injected, so tests drive the whole loop with fakes and no DOM.
// Repairs are bounded: one turn for edit blocks that did not fit, a cut-off reply is gone on with at
// most twice (a new app's is then asked for once more, shorter), and errors from the checks or the
// smoke run get at most two. After that what works is kept with status `failed`. A stop (the signal
// aborts) commits nothing and hands the ask back.
import { DONE, foundWords } from "./doneWords";
import { keepable, type KeptWork } from "./unfinished";
import { carryHand } from "../hand";
import type { ModelChunk } from "@mini/sdk";
import { faceOf } from "../appIcon";
import { namingOf, renameInPage, withNaming } from "../naming";
import type { Minded } from "../appnotes";
import type { AppDraft, CapDraft, Draft, Said, Turn, TurnStatus } from "../types";
import { checkApp } from "./check";
import { applyEdits, type EditResult, type EditFailure, preferFullDocument } from "./edits";
import { beforeText, KEEP_MAX_TOKENS, keepText, lostText } from "./keepPrompt";
import { ABOUT_LOOK, type Lost, lostBetween, lostForPeople } from "./kept";
import { type AppHeader, documentOf, type DrawAsk, joinReply, namingLines, parseReply } from "./format";
import { commit, MAX_PLAN_CHARS, withApp } from "./history";
import { ACCENT_COLOURS, applyStyle, DEFAULT_STYLE, fitAccent, isHex, parseStyle, readStyle, type Style, styleWritten } from "./look";
import { QUIET_MS, triesMade } from "./noAnswer";
import { appSites, deriveCaps } from "./permissions";
import {
  appNow,
  CHANGE_PLAN_MAX_TOKENS,
  changePlanMessages,
  cleanChangePlan,
  clip,
  doneWhen,
  isLargeChange,
  planQuestions,
  REVIEW_MAX_TOKENS,
  reviewHolds,
  reviewMessages,
  storedBrief,
} from "./plan";
import { type Called, wordChecks } from "../teamHabits";
import { type HouseStyle, restyled, STANDARD, styleFor } from "../vibe/styles";
import { BARE_QUESTIONS, howMuchItSays, type PlanQuestion } from "./questions";
import { hasStyle, lookOf, planFocus, rulesOf, styleOf, type TryStep, tryLines, withoutNext, withoutSaid } from "./planread";
import { carryMoved } from "./moved";
import { LOOKS_SAID, onlyLooks, SAY_MAX_TOKENS, saidAfter, saidByCode, saidIn, sayMessages } from "./sayFirst";
import { armEarlier, armTries } from "./tries";
import type { EaseFinding, EaseReport } from "./ease";
import { isClear } from "./clear";
import { asksColour, EASE_MAX_TOKENS, EASE_MIN_SCORE, easeByCode, easeMessages, easeScore, newFindings } from "./easeFix";
import { designFindings, designMessages, sameWork } from "./designReview";
import type { SeenScreens } from "./seen";
import { fixingWords } from "./problemWords";
import { type Accent, drawIcon, drawPicture } from "../draw/draw";
import { type Art, applyArt, artIn, artWanted, EMPTY_ART, withoutArt } from "../draw/pictureArt";
import { ACCESS_CODES, hueOf } from "@mini/draw";
import { splitPointed } from "../point";
import { addedChanges, briefedChanges, changeProblems, changeText } from "./crossChange";
import { type AskedUse, type CatalogAction, addedUses as addedCrossApp, catalogText, useProblems } from "./crossApp";
import {
  BRIEF_MAX_TOKENS,
  briefMessages,
  cleanBrief,
  continueMessages,
  createMessages,
  pageText,
  editMessages,
  EDIT_PROMPT_TOKEN_BUDGET,
  estimateTokens,
  isSmallMemory,
  MAX_POLISH_FINDINGS,
  maxTokens,
  PLANNING_THINKING,
  polishMessages,
  type PromptMessage,
  REQUEST_OPTIONS,
  type Repair,
  type RepairProblem,
  repairMessages,
  sourceLimit,
  reviewTrace,
  stripThinking,
  SMALL_MEMORY_NOTE,
  SMALL_MEMORY_SOURCE_BYTES,
  type Thinking,
  withSource,
} from "./prompt";
import { STEPS_ASK_CHANGE, STEPS_ASK_NEW, type StepsRead, stepReader, stripSteps } from "../planSteps";
import { approvalAsks } from "./reach";
import { sanitize } from "./sanitize";
import { sendProblems, sendsText } from "./sends";
import { EVERYDAY_CODES } from "./flows";
import { isTestCode, JOB_LIMITS, type JobResult, type JobTally, type JobTest, readTests, tallyOf, TESTS_ASK_NEW, testCode, testsAskChange, testsGone, testsHeld, withTests } from "./jobTests";
import { fixText, knownFaultsText, type Leftover, leftovers } from "./leftover";
import { agentSetupText } from "./agentSetup";
import { showProblems, showsText } from "./shows";
import { watchText } from "./watch";
import { addedCalls, callsIn, callsInto, siteCatalog, type SiteCall, siteProblems, siteText, usedCalls, withoutCalls } from "./siteCalls";
import { addedWeb, webCatalog, webProblems, webText } from "./webCatalog";
import { usedWeb, webIn, webInto, type WebSource, withoutWeb } from "./webData";
import { recordsPlanText, recordsText } from "./recordsPrompt";
import { type ListedSharedSet, sharedDataProblems, sharedDataPromptText } from "./sharedData";
import { tablesOf } from "./records";
import { type AppUse, addedUses as addedDeclaredUses, checkUses, effectiveUses, usesCapabilities } from "./uses";

/** Options for one model request. `temperature` is `REQUEST_OPTIONS`; `thinking` is on for planning turns only. */
export interface ModelOptions {
  maxTokens: number;
  signal: AbortSignal;
  temperature: number;
  thinking: Thinking;
}

/** Streams one reply. Wraps `mini.model.complete` in the app; a fake in tests. */
export type EngineModel = (messages: PromptMessage[], options: ModelOptions) => AsyncIterable<ModelChunk>;

/** A problem the smoke run found. Only errors (no `severity`, or `"error"`) start a repair. */
export interface SmokeProblem extends RepairProblem {
  severity?: "error" | "warn";
}

export interface TurnRequest {
  draft: Draft;
  ask: string;
  model: EngineModel;
  signal: AbortSignal;
  /** One plain progress line at a time, for the thread. */
  emit: (line: string) => void;
  /** Runs the app in a hidden frame (§1.10). Absent: no smoke run. `aside`: the version before this change is run, to compare with.
   *  With `seen`, the first screen as measured, a new app gets a design review. */
  smoke?: (html: string, signal: AbortSignal, aside?: boolean) => Promise<readonly SmokeProblem[] | { problems: readonly SmokeProblem[]; seen?: SeenScreens; ease?: EaseReport; tests?: readonly JobResult[] }>;
  /**
   * Asked when an edit gives the app a capability it did not have (§1.7), and when a new app or an edit
   * reaches the internet (one `net.fetch:<site>` per new website), uses the AI model (which Mini does
   * not grant without asking), or declares a use with hosts or folders (core/app/uses.ts): true is Allow,
   * false is Not now, which drops the turn. Absent: it is kept.
   * `asks` is the detail of the declared-use asks (hosts, folders, reason) for the words the person reads.
   */
  approve?: (added: readonly string[], asks: readonly CapDraft[]) => Promise<boolean>;
  /** The model's context window from `mini.models.catalog()`, when known (§1.4). */
  contextWindow?: number;
  /** The person's notes for this app (Labs) and their team's rules for all of its apps, sent below the change. Absent or empty: nothing is added. */
  appNotes?: Minded;
  /** The style a new app is made in (vibe/styles.ts). Absent: Mini's standard. Its rules go with `appNotes`. */
  house?: HouseStyle;
  /** What the person started a new app from, when another app handed it over (core/seed.ts `materialOf`): data, sent below the ask. Only for a new app. */
  material?: string;
  /** What the project a new app is for is about, already marked as background (core/forProject.ts). Read for the first version only. */
  background?: string;
  /**
   * Plan first: before a new app is written, one extra model turn works the request out into a full build brief (the
   * use case, the data, each feature, what Mini offers for it), and the app is written from that. Only for a new app
   * and never for a small-memory model. A plan that fails or says nothing is skipped; the build goes on without it.
   */
  plan?: boolean;
  /** A new app that has its name already, in `draft`: its page and its header go by that one, whatever the model called it. */
  named?: boolean;
  /**
   * With `plan`: a new app's request that says too little may be answered with one or two questions in place of a plan.
   * Nothing is written then; the result carries `questions` and hands the ask back. Never for a request that says enough
   * (`howMuchItSays`) nor for a small-memory model. Absent: the planner decides everything itself.
   */
  clarify?: boolean;
  /**
   * What was asked last time (`askedText`). `ask` is then the person's first words with their answer under them
   * (`withAnswer`), and the planner may not ask again, whatever `clarify` says.
   */
  answered?: string;
  /**
   * Check against the plan: once the app passes the checks and the smoke run, one more model turn reads it against the
   * plan's DONE WHEN list and may fix what is missing. The fix is kept only when it applies cleanly and the app still
   * passes; otherwise the app stays as it was. Skipped with no plan, for a small-memory model, and for a file too large
   * to send inside the token budget.
   */
  review?: boolean;
  /**
   * Draw (draw/draw.ts): Mini draws the picture a new app's empty screen shows, beside the writing of the app, its icon when the
   * request asks for one, and later whichever of them a change asks for. Each drawing is looked at and corrected before it is kept, and one that does not come
   * out leaves the app with Mini's own. Never for a small-memory model. Absent: nothing is drawn.
   */
  draw?: boolean;
  /** With `draw`: every new app gets a drawn icon, asked for or not. Absent: one that nobody asked for has its symbol on a tile (appIcon.ts). */
  drawIcon?: boolean;
  /** Called with true once a request has gone `QUIET_MS` without a first word, and with false when it is answered or over. */
  onQuiet?: (quiet: boolean) => void;
  /** Goes on with a turn that was cut off (unfinished.ts): its plan is not made again, what was written is gone on with, and a version that was there is checked and finished. Not for a small-memory model. */
  resume?: KeptWork;
  /** What the turn has so far, each time it has more: called often while a reply is written. */
  onKeep?: (work: KeptWork) => void;
  /** Something the turn has done, in a line for the person (doneWords.ts), once it is so. */
  onDone?: (line: string) => void;
  /** Called once with the plan this turn was made from (the brief, or a large change's plan), as soon as it is known. */
  onPlan?: (plan: string) => void;
  /**
   * Other people use the app (core/published.ts `peopleUse`): what the change means for them and for what they put in, told once
   * before anything is written. The change waits for the answer when there is one to wait for; false drops the turn. Absent: nothing
   * is worked out, and the turn makes no request more than it did.
   */
  sayFirst?: (said: Said) => void | Promise<boolean>;
  /**
   * Cross-app data (core/app/crossApp.ts): the read-only actions of other apps on this Mini. The planner is shown them,
   * and an app may `mini.use` only these. Absent: every `mini.use` is a problem the model is asked to take out.
   */
  actions?: readonly CatalogAction[];
  /** The records of other apps made here that an app may change with `mini.change` (core/app/crossChange.ts). Absent: every use is a problem. */
  changes?: readonly CatalogAction[];
  /**
   * Website data the person saved in Mini's Browser (core/app/webData.ts): the models are told of what fits, and an app may name only
   * these with `mini.web`. Absent or empty: nothing is said of it, and every use is a problem.
   */
  web?: readonly WebSource[];
  /** The calls of the website APIs the person made in Mini's Browser (core/app/siteCalls.ts), which an app names with `mini.webCall`. */
  calls?: readonly SiteCall[];
  /** A source's own description, which the app carries so that it works on another person's Mini. Absent, or a failure: it works here. */
  webRecipe?: (id: string) => Promise<Record<string, unknown>>;
  /**
   * Apps that add to your other apps (Labs, `labsSends`; core/app/sends.ts): the models are told about `mini.send`. Absent or
   * false: a new app may not call it. An app that calls it already keeps it, and a change to it is told how it is called.
   */
  sends?: boolean;
  /** Open things in their own app (Labs, `labsOpens`; core/app/shows.ts): the same for `mini.show`. */
  shows?: boolean;
  /** What other apps on this Mini share (`core/app/sharedData.ts`): the models are told which kinds of record they keep (`recordsPrompt.ts`). */
  sharedSets?: readonly ListedSharedSet[];
  /** The ask is the person's own, typed here, and not one that a session sent (`Turn.mine`). */
  mine?: boolean;
  /**
   * Asked before an app that reads from other apps' actions or website data it did not read before is kept, a new app included:
   * true is Allow, false is Not now, which drops the turn. Absent: it is kept (Mini's install review still asks).
   */
  approveUses?: (added: readonly AskedUse[]) => Promise<boolean>;
  /**
   * Watch it work (Labs): the reply so far, each time more of it arrives, for every reply that writes or repairs the app
   * (not the planning or review turns). `round` counts those replies from 1. Absent: nothing is called.
   */
  onReply?: (text: string, round: number) => void;
  /**
   * Watch it work (Labs): the SEARCH texts of the edits the person said to leave out while the reply was arriving. Read
   * when each reply is put together; an edit whose SEARCH text is in it is dropped. When every edit of a reply is left
   * out, nothing is changed and the ask is handed back as a stop. Absent: every edit is applied.
   */
  leave?: () => ReadonlySet<string>;
  /**
   * Steps made for each build (Labs, `labsPlanSteps`; core/planSteps.ts): the writing reply is asked to plan its own steps on
   * an `@@STEPS` line and mark each with `@@STEP n`, and this hears what the reply says so far as it streams (only the
   * person's own writing reply; never a plan, review or repair turn). The lines are taken out before the reply is used.
   * Not asked of a small-memory model. Absent: the request and the reply are exactly as before.
   */
  steps?: (read: StepsRead) => void;
}

export interface TurnResult {
  draft: Draft;
  status: TurnStatus;
  /** False when nothing was saved: a stop, Not now, or a reply that left nothing to keep. */
  committed: boolean;
  /** The ask, handed back so the composer can refill, whenever nothing was committed. */
  ask?: string;
  /** What is still wrong when `status` is `failed`. */
  problems: RepairProblem[];
  /** Plain notes for the person (the small-memory note, what the sanitiser changed). */
  notes: string[];
  /** What Builder asks first, in place of making the app (`clarify`). Nothing was committed; `ask` is handed back. */
  questions?: PlanQuestion[];
  /** Watch it work: the SEARCH texts of edits that were really left out, so the person is told only what is true. */
  leftOut?: string[];
  /** The app works and was kept, but the AI model stopped answering before Builder's last checks were over. */
  cutShort?: true;
}

/** The host refused the model call: no grant, not declared, or an organisation rule. */
export class ModelAccessError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ModelAccessError";
    this.code = code;
  }
}

/** Error codes from `complete()` that mean the person must change a setting, not retry (plan-review 10). */
export { ACCESS_CODES };

export const PROGRESS = {
  reading: "Reading your request…",
  planning: "Reading your request and planning the app…",
  planningChange: "Reading your request and planning the change…",
  saying: "Working out what changes for the people using it…",
  reviewing: "Checking the app against the plan…",
  reviewFix: "Fixing what the plan asked for…",
  keeping: "Putting back what the change left out…",
  writing: "Writing the app…",
  writingOn: "Writing on from where it stopped…",
  designing: "Checking how it looks…",
  designFix: "Fixing how it looks…",
  polishing: "Tidying the layout…",
  easing: "Checking it with a keyboard and a screen reader…",
  clearFix: "Making its empty and error screens clear…",
  easeFix: "Fixing it for people with a keyboard or a screen reader…",
  drawing: "Drawing the icon and the pictures…",
  shorter: "Making room in the app's file…",
  askingAgain: "The answer could not be used. Asking once more…",
  editMiss: "Fixing an edit that didn't fit…",
  done: "Done",
} as const;

/** Most repair turns for errors from the checks or the smoke run. */
export const MAX_PROBLEM_REPAIRS = 2;
/** Most turns for what does not work when the app is used the way a person does (flows.ts), once it runs without errors. */
export const MAX_EVERYDAY_REPAIRS = 2;
/** Steps made for each build: the press hears about more ink each time this many more characters arrive. */
const STEPS_INK_EVERY = 400;
/** Most polish turns for warnings (layout, dialogs, placeholders) on a new app that already works. */
export const MAX_POLISH_ROUNDS = 1;
/** The most a design review may write: eight small edit blocks, or one that draws the signature element. */
const DESIGN_MAX_TOKENS = 8000;
/** A polish turn is only worth its time when the weighted warnings add up to at least this. */
export const POLISH_MIN_SCORE = 2;
/**
 * How much each kind of warning counts towards a polish turn. Codes not listed never start one. Polish may change CSS and
 * static markup only (`sameCore`), so a warning only a script change can clear (a chart's geometry, an empty first screen,
 * `alert()`) is never listed here: it goes to the review turn (`REVIEW_CODES`) or stays a warning.
 */
const POLISH_WEIGHTS: Readonly<Record<string, number>> = {
  "layout.overlap": 3,
  "layout.overflow": 3,
  "layout.clipped": 2,
  "layout.contrast": 2,
  "html.placeholder": 2,
  "html.emoji": 1,
  "layout.small": 1,
  "styles.color": 1,
  "layout.narrow": 2,
  "layout.squeezed": 2,
};
const weight = (p: RepairProblem): number => POLISH_WEIGHTS[p.code] ?? 0;
const polishScore = (ps: readonly RepairProblem[]): number => ps.reduce((n, p) => n + weight(p), 0);
/**
 * Smoke-run warnings that need logic, not CSS: chart geometry computed in the script, a worked example that came out wrong,
 * sample records that reached reminders or the widget, a first screen left nearly empty, and `alert()` or `confirm()` from the
 * static checks. They go to the review turn as
 * statements, and while any is left no polish turn runs: polish is for an app that already does what the brief says.
 */
const REVIEW_CODES: ReadonlySet<string> = new Set(["layout.plot", "layout.nomarks", "layout.blank", "try.failed", "data.sample", "js.dialog"]);
/** The heaviest findings first, one per message, at most `MAX_POLISH_FINDINGS`. */
function polishFindings(ps: readonly RepairProblem[]): RepairProblem[] {
  const seen = new Set<string>();
  return [...ps]
    .sort((a, b) => weight(b) - weight(a))
    .filter((p) => !seen.has(p.message) && seen.add(p.message))
    .slice(0, MAX_POLISH_FINDINGS);
}
/** Most of what an app is made from that a small-memory model is sent, in characters. */
const SMALL_MATERIAL = 3000;
/** The smallest reply limit the context-window clamp leaves. */
const MIN_REPLY_TOKENS = 1024;
/** Most times a reply that was cut off is gone on with. */
export const MAX_CONTINUATIONS = 2;
/** With less room than this left in the file, going on cannot finish it. */
const MIN_CONTINUE_BYTES = 1024;
/** What the providers call a reply that ran out of room (crates/mini-caps model/wire.rs passes their word on). */
const CUT_REASONS: ReadonlySet<string> = new Set(["length", "max_tokens"]);
/** Room kept free in the context window beyond the prompt and the reply. */
const WINDOW_SLACK_TOKENS = 512;
/** A "Writing the app… (N lines)" line is emitted each time this many more characters arrive. */
const PROGRESS_EVERY_CHARS = 2048;

const writingLines = (lines: number) => `${PROGRESS.writing} (${lines} ${lines === 1 ? "line" : "lines"})`;

class Stopped extends Error {}

/** The looks at an app that already works: `gone` once the AI model stopped answering, and then no more of them are asked for. */
interface LastLooks { gone?: true }
const lastLooks = new WeakMap<TurnRequest, LastLooks>();

/** A document or edits that could be read, ready for the checks. */
interface Candidate {
  html: string;
  header: AppHeader;
  say?: string;
  fixes: readonly string[];
  /** What the reply asks Mini to draw (`@@DRAW`). */
  draws?: readonly DrawAsk[];
  /** The symbol the reply named for the icon (`@@ICON`). */
  symbol?: string;
  /** The new look the reply asked for (`@@STYLE`), which code writes. */
  look?: string;
  /** Declarations in the reply that were refused (core/app/uses.ts), each a sentence the model can act on. */
  useProblems: readonly string[];
}

/** The source a reply's edit blocks apply to. Absent on the first turn. */
type Base = Pick<AppDraft, "header" | "html">;

/** A reply read against its base: a candidate, or what went wrong and the one repair worth asking for. */
type Interpreted =
  | { ok: true; candidate: Candidate }
  | { ok: false; problems: RepairProblem[]; retry?: { repair: Repair; base?: Base }; allLeft?: boolean };

const NOTHING_LEFT: ReadonlySet<string> = new Set();

/** A reply that says a change and makes none. Told to the model as it is, and to the person by failedWords.ts. */
const SAME: RepairProblem[] = [{ code: "format.same", message: "Your edits leave the file exactly as it was." }];
/** Whether a reply leaves the app as it is: its page, its name, icon and description, and nothing to draw or restyle. */
const changesNothing = (c: Candidate, app: Pick<AppDraft, "html" | "header">): boolean =>
  c.html === app.html && !c.draws?.length && !c.look && c.symbol === undefined && JSON.stringify(c.header) === JSON.stringify(app.header);

/** What the person said themselves about a new app: the ask with what they typed, and the notes they keep for it. */
const saidAbout = (request: TurnRequest, ask: string): string => [ask, ...(Array.isArray(request.appNotes) ? request.appNotes : ((request.appNotes as { notes?: readonly string[] } | undefined)?.notes ?? []))].join("\n");

export async function runTurn(request: TurnRequest): Promise<TurnResult> {
  const { draft, ask, signal } = request;
  if (draft.visual) throw new Error("This draft was made in the visual studio, so it cannot also hold an html app.");
  // The pictures an app holds are drawn and written by code (draw/pictureArt.ts), so the model is shown the page without them, its edits
  // are applied to that, and they are put back at the end. So is what it says of the website data it reads (webData.ts).
  // The model reads, and may change, the name and icon the person sees, which are not always the ones the app was made with.
  const shown = draft.app ? faceOf(draft).glyph : "";
  const app = draft.app && { ...draft.app, html: withoutCalls(withoutWeb(withoutArt(draft.app.html))), header: { ...draft.app.header, name: draft.name.trim() || draft.app.header.name, icon: shown } };
  const keptArt = draft.app ? artIn(draft.app.html) : [];
  const notes: string[] = [];
  // Watch it work: each reply that writes the app is shown as it arrives, and the edits the person left out are dropped.
  let round = 0;
  const leftOut: string[] = [];
  const watched = () => {
    round += 1;
    const r = round;
    // With Steps made for each build on too, the step lines are not part of what is watched.
    return request.onReply ? (text: string) => request.onReply?.(request.steps ? stripSteps(text) : text, r) : undefined;
  };
  const leave = () => request.leave?.() ?? NOTHING_LEFT;
  const unchanged = (status: TurnStatus, problems: RepairProblem[] = []): TurnResult => ({
    draft,
    status,
    committed: false,
    ask,
    problems,
    notes,
  });

  try {
    request.emit(PROGRESS.reading);
    if (isSmallMemory(request.contextWindow)) {
      notes.push(SMALL_MEMORY_NOTE);
      if (app && bytes(app.html) > SMALL_MEMORY_SOURCE_BYTES) {
        return unchanged("failed", [
          { code: "html.size", message: `${SMALL_MEMORY_NOTE} This app is over ${SMALL_MEMORY_SOURCE_BYTES / 1024} KB, so choose a larger model to change it.` },
        ]);
      }
    } else if (app && bytes(app.html) > sourceLimit(request.contextWindow)) {
      // Made with a model that takes in more at once.
      return unchanged("failed", [{ code: "model.window", message: "This app is larger than your AI model can take in at once. Choose a model with a larger memory to change it. Your app is unchanged." }]);
    }

    const current = app?.html ?? "";
    const small = isSmallMemory(request.contextWindow);
    const planning = Boolean(request.plan) && !small;
    // The plan the app is built from (a new app) or already has (a change), and the plan of this change when it is large.
    let brief: string | undefined;
    let changePlan: string | undefined;
    // What a change means for the people who use the app, and whether it is about this change or only true of every one.
    let said: Said | undefined;
    let known = true;
    // A turn that was cut off is gone on with: what it had is not made again.
    const from = small ? undefined : request.resume && keepable(request.resume);
    let work: KeptWork = from ?? {};
    const keep = (more: KeptWork) => { work = { ...work, ...more }; request.onKeep?.(work); };
    if (from) {
      if (app) { brief = storedBrief(app); changePlan = from.plan; } else brief = from.plan;
    } else if (!app && planning) {
      const planned = await planBrief(request);
      if (planned.questions) return { ...unchanged("stopped"), questions: planned.questions };
      brief = planned.brief;
    } else if (app && !small) {
      brief = storedBrief(app);
      if (planning && brief && isLargeChange(splitPointed(ask).said, current)) ({ plan: changePlan, said } = await planChange(request, brief));
    }
    if (app && request.sayFirst) {
      if (!said) said = onlyLooks(ask, current) ? LOOKS_SAID : small ? undefined : await sayWhat(request, app);
      if (!said) {
        known = false;
        said = saidByCode(ask, current);
      }
      if ((await request.sayFirst(said)) === false) return unchanged("stopped");
      check(signal);
    }
    // The style: a new app takes the layout its brief picked, and the rest from the style it is made in, unless the person named
    // a colour, a size or a typeface themselves (in the ask or in their notes). An edit keeps the style its app was
    // made with, unless a large change's plan picks another; an app made before styles keeps none. Code writes it.
    const previous = app ? readStyle(app.html) : null, house = request.house ?? STANDARD;
    let style: Style | undefined = !app ? styleFor(styleOf(brief, restyled(null, house)), saidAbout(request, ask), house) : previous && changePlan && hasStyle(changePlan) ? styleOf(changePlan, previous) : (previous ?? undefined);
    const newPage = Boolean(app && previous && style && style.layout !== previous.layout);
    /** What this turn keeps as its plan: the brief of a new app, or the plan of a large change. */
    const plan = app ? changePlan : brief;
    // What the planner leaves for later is kept with the app, and is no part of making it.
    if (brief) brief = withoutNext(brief);
    // The brief's worked example is run on the first launch of each candidate of a new app.
    if (!app && brief) triesOf.set(request, tryLines(brief));
    // A change is held to it too, when the app as it is now still passes it. That is tried while the change is written.
    const passed = app && brief && request.smoke ? stillWorks(request, app.html, tryLines(brief)) : undefined;
    if (plan) {
      request.onPlan?.(plan);
      keep({ plan });
      request.onDone?.(app ? DONE.plannedChange : DONE.planned);
    }
    // A new app's icon and first picture need only the plan, so they are drawn while the app is written and hold nothing up.
    const early = request.draw && !small && !app ? drawNew(request, brief, style ?? DEFAULT_STYLE) : undefined;
    // What a change may read from other apps, told only when its words name some of it, and how an app hands things to them.
    const others = app ? otherApps(request) : [watchText(brief), briefedChanges(brief, request.changes), webText(brief, webOf(request)), siteText(brief, callsOf(request)), sendsText(request.sends), showsText(request.shows), agentSetupText(`${request.ask}\n${brief ?? ""}`), sharedDataPromptText(`${request.ask}\n${brief ?? ""}`, request.sharedSets), recordsText(`${request.ask}\n${brief ?? ""}`, request.sharedSets)].filter(Boolean).join("\n\n");
    let sent = app
      ? editMessages({ header: app.header, turns: app.turns.slice(0, app.head + 1) }, current, ask, request.appNotes, {
          limit: sourceLimit(request.contextWindow),
          ...(brief ? { brief } : {}),
          ...(others ? { others } : {}),
          ...(changePlan ? { change: changePlan } : {}),
          ...(newPage && style ? { page: pageText(style) } : {}),
          ...(small ? {} : { keep: [keepText(current, previous ? style : undefined), beforeText(ask, earlierPages(app), app.html)].filter(Boolean).join("\n\n") }),
        })
      : createMessages(ask, request.appNotes, brief, style ?? DEFAULT_STYLE, others, request.background, materialFor(request));
    // The tests of its main jobs are written in the same reply as the app, and go with it from then on (jobTests.ts).
    if (request.smoke && !small) sent = withAsk(sent, app ? testsAskChange(app.html) : TESTS_ASK_NEW);
    // Steps made for each build: the writing reply plans its own steps. Its lines are stripped from every reply of this turn.
    const strip = Boolean(request.steps);
    if (request.steps && !small) sent = withAsk(sent, app ? STEPS_ASK_CHANGE : STEPS_ASK_NEW);
    const watch = watched();
    const onText = (text: string) => { watch?.(text); keep({ reply: text }); };
    let ended: string | undefined;
    const write = () => stream(request, sent, current, { progress: true, onText, onStop: (reason) => { ended = reason; } });
    let fixes = 0;
    let reply = from?.version?.html ?? from?.reply ?? (await write());

    // Read the reply. One that was cut off is gone on with first; when that does not finish it, a new app gets one retry. Edits
    // that miss get one repair turn.
    let read: Interpreted = from?.version ? { ok: true, candidate: from.version } : interpret(reply, app, leave(), leftOut, strip);
    if (from?.reply && !from.whole && !from.version) {
      // The part that was written before. It may look whole (edits that stop between two blocks), so it is always gone on with.
      request.emit(PROGRESS.writingOn);
      const rest = await goOn(request, sent, reply, current, onText, (text) => interpret(text, app, leave(), leftOut, strip));
      if (rest) ({ reply, read } = rest);
      else {
        reply = await write();
        read = interpret(reply, app, leave(), leftOut, strip);
      }
    }
    if (!from?.version && !small && wasCut(read, reply, ended)) {
      const whole = await goOn(request, sent, reply, current, onText, (text) => interpret(text, app, leave(), leftOut, strip));
      if (whole) ({ reply, read } = whole);
      // One that only looked whole is no app to repair with edits.
      else if (read.ok && !app) read = { ok: false, problems: [{ code: "format.truncated", message: "The html document stops before </html>." }], retry: { repair: { kind: "truncated" } } };
    }
    if (!read.ok && read.allLeft) return unchanged("stopped");
    if (!from?.version) {
      keep({ reply, whole: true });
      request.onDone?.(app ? DONE.wroteChange : DONE.wrote);
    }
    // To a question, words alone may be the right answer: asked again, the model would make a change that nobody wanted.
    const question = /^(what|why|how|when|where|who|which|is|are|do|does|did)\b.*\?$/is.test(request.ask.trim());
    if (!read.ok && read.retry?.repair.kind === "unread" && read.problems[0]?.code === "format.no-html" && reply.trim() && question) read = { ok: false, problems: read.problems };
    // Edits that put back the very words they found: said to be done, it would stand in the chat as a version with nothing new in it.
    const nothing = (now: Interpreted): boolean => Boolean(app && !question && !from?.version && now.ok && changesNothing(now.candidate, app));
    if (app && nothing(read)) read = { ok: false, problems: SAME, retry: { repair: { kind: "unread", why: SAME[0].message, change: true }, base: app } };
    if (!read.ok && read.retry) {
      const { kind } = read.retry.repair;
      if (kind === "edit-miss" || kind === "unread") request.emit(kind === "unread" ? PROGRESS.askingAgain : PROGRESS.editMiss);
      sent = repairMessages(sent, reply, read.retry.repair);
      reply = await stream(request, sent, read.retry.base?.html ?? current, { onText: watched() });
      fixes += 1;
      read = interpret(reply, read.retry.base, leave(), leftOut, strip);
      if (!read.ok && read.allLeft) return unchanged("stopped");
      if (nothing(read)) read = { ok: false, problems: SAME };
    }
    if (!read.ok) return unchanged("failed", read.problems);

    const draws = read.candidate.draws ?? [];
    // A new look keeps the layout: another one needs another page, which only a plan brings (`pageText`). An app made before
    // the soft look does not get it here either.
    if (previous && style) {
      const next = read.candidate.look ? parseStyle(read.candidate.look, style) : !newPage && ABOUT_LOOK.test(ask) ? styleWritten(read.candidate.html, style) : style;
      style = { ...next, layout: style.layout, soft: style.soft };
    }
    if (passed && (await passed)) triesOf.set(request, tryLines(brief ?? ""));

    // Sanitise, check and smoke-run; errors get up to two repair turns.
    let candidate = clean(read.candidate, notes, style);
    let problems = await findProblems(request, candidate);
    const tried = () => {
      keep({ version: candidate, works: problems.length === 0 ? true : undefined });
      request.onDone?.(problems.length > 0 ? foundWords(problems) : request.smoke ? DONE.starts : DONE.checked);
    };
    tried();
    // The version to fall back on when no repair ends well: one that starts, with an error in one of its parts, is worth more
    // than a later one that the checks refuse.
    let started: { candidate: Candidate; problems: RepairProblem[] } | undefined;
    const note = async () => { if (problems.length > 0 && (await inspect(request, candidate)).ran && (!started || problems.length <= started.problems.length)) started = { candidate, problems }; };
    await note();
    let unused: string | undefined;
    for (let round = 0; problems.length > 0 && round < MAX_PROBLEM_REPAIRS; round += 1) {
      request.emit(problems[0].code === "html.size" ? PROGRESS.shorter : fixingWords(problems[0]));
      // The line numbers are the checked file's, which is not the reply the model wrote, so each problem quotes its line.
      sent = repairMessages(sent, reply, { kind: "problems", problems: withSource(problems, candidate.html), ...(unused ? { unused } : {}) });
      reply = await stream(request, sent, candidate.html, { onText: watched() });
      fixes += 1;
      const next = interpret(reply, { header: candidate.header, html: candidate.html }, leave(), leftOut, strip);
      if (!next.ok) {
        // The repair did not fit; the last good candidate stands, and the next round is told why.
        unused = next.problems.map((p) => p.message).join(" ");
        continue;
      }
      unused = undefined;
      candidate = clean({ ...next.candidate, say: candidate.say ?? next.candidate.say }, notes, style);
      problems = await findProblems(request, candidate);
      await note();
      tried();
    }
    if (problems.length > 0 && started) ({ candidate, problems } = started);
    // From here on there is an app that works. An AI model that stops answering ends the looks at it, and no longer the turn.
    const last: LastLooks = {};
    if (problems.length === 0) lastLooks.set(request, last);
    const did = (line: string) => { keep({ version: candidate }); request.onDone?.(line); };

    // What the change lost on the way: one bounded turn to put it back, only for an app that already works.
    const about = app && { said: [asIfPointed(ask), changePlan].filter(Boolean).join("\n"), restyled: Boolean(previous && style && JSON.stringify(previous) !== JSON.stringify(style)) };
    const lostIn = (html: string): Lost[] => (app && about ? lostBetween(app.html, html, about) : []);
    let settled = false;
    if (app && !small && problems.length === 0) {
      const back = await putBack(request, sent, reply, candidate, lostIn, Boolean(passed && triesOf.has(request)), notes, style);
      if (back.settled) settled = true;
      if (back.candidate) {
        candidate = back.candidate;
        fixes += 1;
        did(DONE.back);
      }
      // From here on the example is no measure: what still fails is part of the change.
      if (passed) triesOf.delete(request);
    }

    // Check against the plan: one bounded turn, only for an app that already works. What it changes is kept only when it
    // applies cleanly and the app still passes.
    if (request.review && plan && !small && problems.length === 0) {
      // What the smoke run measured that needs logic (chart geometry, the worked example) is checked here, before polish.
      const measured = (await inspect(request, candidate)).review.filter((p) => !app || p.code !== "try.failed");
      const better = await reviewAgainstPlan(request, candidate, plan, notes, style, measured);
      if (better) {
        candidate = better;
        fixes += 1;
        did(DONE.planChecked);
      }
    }

    // Used the way a person uses it: what does not work then is put right, and tried again, before the looks are tidied. On a change
    // only what the change broke counts, and what an earlier turn left; a fault the app always had is not this change's to mend.
    let left: RepairProblem[] = [], tests: JobTally | undefined;
    if (request.smoke && problems.length === 0) {
      const mended = await mendEveryday(request, candidate, brief, notes, style, small);
      candidate = mended.candidate;
      left = mended.left;
      tests = mended.tests;
      fixes += mended.fixes;
      if (mended.fixes > 0) did(DONE.mended);
    }

    /** The tests as they stand now: what only tidies the app from here on has no say in them. */
    const settledTests = readTests(candidate.html);

    // The design review: one bounded turn that looks at the measured first screen of a new app that works.
    if (!app && request.review && plan && !small && problems.length === 0) {
      const better = await reviewDesign(request, candidate, plan, notes, style);
      if (better) {
        candidate = better;
        fixes += 1;
        did(DONE.looks);
      }
    }

    // Polish: one bounded turn on warnings (layout, dialogs, placeholders), only for a new app that already works. On an
    // edit the findings may predate the change, and a small edit must not become a restyle. The better of the two is kept.
    if (!app && request.smoke && !small) {
      let state = await inspect(request, candidate);
      const ready = (s: Inspection) => s.errors.length === 0 && s.review.length === 0 && polishScore(s.polish) >= POLISH_MIN_SCORE;
      for (let round = 0; round < MAX_POLISH_ROUNDS && ready(state); round += 1) {
        const messages = polishMessages(candidate.html, polishFindings(state.polish), plan ? planFocus(plan) : undefined);
        if (!messages) break;
        request.emit(PROGRESS.polishing);
        let out: string;
        try { out = await stream(request, messages, candidate.html); } catch (e) {
          // The app works; a tidying that does not come is no reason to lose it.
          if (e instanceof Stopped || e instanceof ModelAccessError || signal.aborted) throw e;
          break;
        }
        const next = interpret(out, { header: candidate.header, html: candidate.html });
        if (!next.ok) break;
        const tried = clean({ ...next.candidate, say: candidate.say ?? next.candidate.say }, notes, style);
        const after = await inspect(request, tried);
        // A polish turn must not clear a warning by deleting the crowded part: a reply that drops a lot of the app is refused.
        const shrunk = tried.html.length < candidate.html.length * 0.85;
        // Polish changes CSS and static classes only: scripts, the style element, the header and ids stay, and nothing new and heavy
        // (a severe layout warning, a worked example that now fails) may appear.
        const kept = sameCore(candidate, tried);
        // Polish starts only with no review finding left, so any review finding after it is new.
        const worse = after.review.length > 0 || after.everyday.some((p) => !state.everyday.some((q) => q.code === p.code)) || after.polish.some((p) => weight(p) >= 3 && !state.polish.some((q) => q.code === p.code));
        if (shrunk || !kept || worse || after.errors.length > 0 || polishScore(after.polish) >= polishScore(state.polish)) break;
        candidate = tried;
        state = after;
        fixes += 1;
      }
    }

    // For everybody: what a person with a keyboard, a screen reader or tired eyes would trip over (ease.ts), put right.
    if (request.smoke && problems.length === 0) {
      const better = await makeEasy(request, candidate, app?.html, small, notes, style);
      if (better) {
        candidate = better;
        fixes += 1;
        did(DONE.easier);
      }
    }

    if (request.draw && !small) candidate = await withDrawings(request, candidate, draws, early, keptArt, style ?? DEFAULT_STYLE);
    else if (draws.length > 0 || keptArt.length > 0) candidate = { ...candidate, html: applyArt(candidate.html, keptArt) };
    if (!app && candidate.header.drawn && !request.draft.drawn) request.onDone?.(DONE.drew);
    if (app?.header.drawn && !candidate.header.drawn) candidate = { ...candidate, header: { ...candidate.header, drawn: app.header.drawn } };

    // A change that only asked for a drawing, and got none, is no change.
    if (draws.length > 0 && app && withoutArt(candidate.html) === app.html && candidate.header.drawn === app.header.drawn && candidate.header.name === app.header.name && candidate.header.icon === app.header.icon && JSON.stringify(artIn(candidate.html)) === JSON.stringify(keptArt))
      return unchanged("failed", [{ code: "draw.none", message: "The drawing did not come out this time. Try again, or say in other words what it should show." }]);

    // Capabilities come from the code, never from the model's header.
    // What was allowed before is what the app's current file uses, not what its header remembers: after an undo the
    // header may still list a permission the file no longer uses, and adding it again must ask again.
    const prev = app ? deriveCaps(app.html, [], []).caps : [];
    const caps = deriveCaps(candidate.html, [ask], prev, app ? appSites(app.html) : []);
    // Cross-app data: an app that still names an action it may not read from is never kept, because the ids in its code
    // become its manifest. Checked before anything is asked, so the person never allows a turn that is then dropped.
    // An action the app already read from stays allowed while the list of actions cannot be read.
    const refused = [...useProblems(candidate.html, request.actions, app?.html), ...changeProblems(candidate.html, request.changes, app?.html), ...webProblems(candidate.html, webOf(request), app?.html), ...siteProblems(candidate.html, callsOf(request), app?.html)];
    if (refused.length > 0) return unchanged("failed", refused);
    // What the app declares in its header and really calls (core/app/uses.ts): the manifest keeps only the uses both
    // halves agree on, and each one new since the app's current file is asked about with its reason and hosts.
    const declared = effectiveUses(candidate.html, candidate.header.uses);
    const newUses = addedDeclaredUses(declared, app ? effectiveUses(app.html, app.header.uses) : []);
    const reachAsks = usesCapabilities(declared.filter((use) => newUses.includes(use.id)));
    // A site or the model that the header also declares is asked about once, with the declaration's own reason.
    const told = new Set(reachAsks.flatMap((c) => (c.id === "net.fetch" ? (c.hosts ?? []).map((host) => `net.fetch:${host}`) : [c.id])));
    const asks = [...approvalAsks(caps, Boolean(app)).filter((ask) => !told.has(ask)), ...reachAsks.map((c) => c.id)];
    if (asks.length > 0 && request.approve && !(await request.approve(asks, reachAsks))) return unchanged("stopped");
    const uses = [...addedCrossApp(app?.html, candidate.html, request.actions), ...addedChanges(app?.html, candidate.html, request.changes), ...addedWeb(app?.html, candidate.html, webOf(request)), ...addedCalls(app?.html, candidate.html, callsOf(request))];
    if (uses.length > 0 && request.approveUses && !(await request.approveUses(uses))) return unchanged("stopped");
    check(signal);

    const status: TurnStatus = problems.length > 0 ? "failed" : "done";
    let next: AppDraft;
    // A new name or icon: the page's own title and heading follow the name, and the step carries both, so Undo takes them back.
    const naming = app && newNaming(draft, app.header, candidate.header, candidate.symbol);
    const given = !app && request.named ? draft.name.trim() : "";
    const page = app && naming && naming.to.name !== naming.from.name ? renameInPage(candidate.html, [app.header.name, draft.app?.header.name ?? ""], naming.to.name)
      : given ? renameInPage(candidate.html, [candidate.header.name], given) : candidate.html;
    const tested = withTests(page, settledTests);
    try {
      next = await commit(app, {
        // What the person changed by hand stays, also when the model wrote the page again without it (core/hand.ts).
        html: callsInto(await withRecipes(request, app ? carryHand(app.html, tested) : tested), callsOf(request)),
        header: withUses({ ...candidate.header, ...(given ? { name: given } : {}), permissions: caps.caps }, declared),
        ask,
        ...(candidate.say ? { say: candidate.say } : {}),
        status,
        fixes,
        added: [...caps.added, ...newUses],
        ...(left.length ? { left: leftovers(left) } : {}),
        ...(tests ? { tests } : {}),
        reply: strip ? stripSteps(reply) : reply,
        ...(plan ? { plan } : {}),
        ...(naming ? { naming } : {}),
        ...(request.mine ? { mine: true } : {}),
        // With people using it, what they put in is told by `said`, once.
        gone: lostForPeople(lostIn(candidate.html).filter((l) => !(said && l.kind === "saved")), settled),
        ...(app && said ? { said: saidAfter(said, known, app.html, carryMoved(app.html, page)) } : {}),
      });
    } catch (e) {
      return unchanged("failed", [...problems, { code: "html.size", message: (e as Error).message }]);
    }
    request.emit(PROGRESS.done);
    return {
      draft: withApp(naming ? withNaming(draft, naming.to) : draft, next),
      status,
      committed: true,
      problems: status === "failed" ? problems : [],
      notes,
      ...(leftOut.length ? { leftOut } : {}),
      ...(last.gone ? { cutShort: true as const } : {}),
    };
  } catch (e) {
    if (e instanceof Stopped || signal.aborted) return unchanged("stopped");
    throw e;
  }
}

/** What a drawing of this app needs to know: its name, what it is for and its colour. */
function subjectOf(request: TurnRequest, header: AppHeader | undefined, brief: string | undefined, style: Style): { name: string; about: string; accent: Accent; hue: number | null } {
  // The plan's first lines say what the app is, for whom, and what it keeps; the rest is how to build it.
  const lines = (brief ?? "").split("\n").filter((l) => /^(?:APP|FOR|DATA|SCREEN)\s*:/i.test(l)).join("\n");
  const named = /^APP\s*:\s*(.+?)\s+[-–—]\s/im.exec(brief ?? "")?.[1];
  const accent = isHex(style.accent)
    ? { light: fitAccent(style.accent, "light")[0], dark: fitAccent(style.accent, "dark")[0] }
    : { light: ACCENT_COLOURS[style.accent].light[0], dark: ACCENT_COLOURS[style.accent].dark[0] };
  const asked = request.draft.app?.turns[0]?.ask ?? request.ask;
  return { name: header?.name ?? named ?? "A new app", about: lines || [header?.description, asked].filter(Boolean).join("\n"), accent, hue: hueOf(accent.light) };
}

interface Drawings { icon?: AppHeader["drawn"]; art: Art[] }
/** A drawing that fails leaves nothing behind; the app is worth more than its picture. A stop ends the turn at its next check. */
const orNull = <T>(p: Promise<T | null>): Promise<T | null> => p.catch(() => null);

/** The words of a person who wants an icon drawn: "with a fox for its icon". */
const ICON_ASKED = /\b(?:icon|logo)\b/i;
/** The icon and the empty-screen picture of a new app, one after the other so that a local model is not asked three things at once. */
async function drawNew(request: TurnRequest, brief: string | undefined, style: Style): Promise<Drawings> {
  const { accent, ...about } = subjectOf(request, undefined, brief, style);
  const icon = !request.draft.drawn && (request.drawIcon || ICON_ASKED.test(request.ask)) ? await orNull(drawIcon(request.model, about, request.signal)) : null;
  const empty = await orNull(drawPicture(request.model, { ...about, id: EMPTY_ART }, accent, request.signal));
  return { ...(icon ? { icon } : {}), art: empty ? [empty] : [] };
}

/** The candidate with its drawings: those made beside the writing, those the change asked for, and any picture the page newly shows. */
async function withDrawings(request: TurnRequest, candidate: Candidate, asked: readonly DrawAsk[], early: Promise<Drawings> | undefined, kept: readonly Art[], style: Style): Promise<Candidate> {
  const wanted = artWanted(candidate.html), wish = (what: string) => asked.find((a) => a.what === what)?.wish;
  if (early || asked.length > 0 || wanted.some((id) => !kept.some((a) => a.id === id))) request.emit(PROGRESS.drawing);
  const made = (await early) ?? { art: [] };
  check(request.signal);
  if (lastLooks.get(request)?.gone) asked = [];
  const was = request.draft.app, about = subjectOf(request, candidate.header, was ? storedBrief(was) : undefined, style);
  // An icon the Agent drew for this app in a chat came with the draft.
  let icon = made.icon ?? (was ? undefined : request.draft.drawn);
  if (asked.some((a) => a.what === "icon")) {
    const drawn = await orNull(drawIcon(request.model, { ...about, wish: wish("icon"), ...(was?.header.drawn ? { was: was.header.drawn } : {}) }, request.signal));
    if (drawn) icon = drawn;
  }
  const art = [...made.art];
  for (const id of wanted) {
    const old = kept.find((a) => a.id === id);
    if (lastLooks.get(request)?.gone || art.some((a) => a.id === id) || (old && !asked.some((a) => a.what === id))) continue;
    const drawn = await orNull(drawPicture(request.model, { ...about, id, wish: wish(id), ...(old ? { was: old.shapes } : {}) }, about.accent, request.signal));
    if (drawn) art.push(drawn);
  }
  check(request.signal);
  return { ...candidate, html: applyArt(candidate.html, [...art, ...kept]), header: icon ? { ...candidate.header, drawn: icon } : candidate.header };
}

/** What the app is made from, cut to a third for a model with a small memory, which needs the room for the app itself. */
function materialFor(request: TurnRequest): string | undefined {
  const m = request.material;
  return m && isSmallMemory(request.contextWindow) && m.length > SMALL_MATERIAL ? `${m.slice(0, SMALL_MATERIAL)}\n[The rest was too long to send.]` : m;
}
/** What a planner or a change is told of the person's other apps: what may be read (for a change, only what its words name), and how to add to them. */
function otherApps(request: TurnRequest): string {
  const app = request.draft.app;
  const reads = catalogText(request.actions, request.ask, Boolean(app), !app);
  return [knownFaultsText(app?.turns[app.head]?.left), reads || watchText(app?.html), changeText(request.changes, request.ask, app?.html, !app), webCatalog(webOf(request), request.ask, app ? usedWeb(app.html).ids : [], !app), siteCatalog(callsOf(request), request.ask, app ? usedCalls(app.html).ids : [], !app), sendsText(request.sends, app?.html), showsText(request.shows, app?.html), agentSetupText(request.ask, app?.html), sharedDataPromptText(request.ask, request.sharedSets, app?.html), recordsPlanText(request.ask, request.sharedSets, app?.html)].filter(Boolean).join("\n\n");
}

/**
 * The planning turn (plan first): the request worked out into a build brief, or, when it says too little, the one or two
 * questions to answer first. A stop or a refusal from the host ends the turn as it would on any request;
 * any other failure, or a reply with no plan in it, gives neither and the app is written from the request alone. A model Mini
 * has already asked several times is not asked again: the turn ends there, and the person says when to try again.
 */
async function planBrief(request: TurnRequest): Promise<{ brief?: string; questions?: PlanQuestion[] }> {
  // Asked once at most: an ask that already carries an answer may not be met with another question, and one that says enough with none.
  const says = request.clarify && !request.answered ? howMuchItSays(request.ask, { material: Boolean(request.material), background: Boolean(request.background) }) : "clear";
  if (says === "bare") return { questions: [...BARE_QUESTIONS] };
  const mayAsk = says !== "clear";
  request.emit(PROGRESS.planning);
  try {
    const messages = briefMessages(request.ask, request.appNotes, { mayAsk, thin: says === "thin", ...(request.answered ? { answered: request.answered } : {}) }, otherApps(request), request.background, materialFor(request));
    const reply = await stream(request, messages, "", { limit: BRIEF_MAX_TOKENS, thinking: PLANNING_THINKING });
    const questions = mayAsk ? planQuestions(reply) : [];
    if (questions.length > 0) return { questions };
    // Thinking can use up the whole reply limit and leave no plan; one retry without thinking, with room for the plan.
    const brief = cleanBrief(reply) || cleanBrief(await stream(request, messages, "", { limit: 4000 }));
    return brief ? { brief: clip(brief, MAX_PLAN_CHARS) } : {};
  } catch (e) {
    if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted || triesMade(e)) throw e;
    return {};
  }
}

/**
 * The planning turn before a large change: a short plan that fits the change into the app's brief. Bounded and skippable
 * like `planBrief`: a failure or an empty reply gives undefined, and the change is made from the person's words alone.
 */
async function planChange(request: TurnRequest, brief: string): Promise<{ plan?: string; said?: Said }> {
  request.emit(PROGRESS.planningChange);
  try {
    const reply = await stream(request, changePlanMessages(brief, request.ask, request.appNotes, otherApps(request), appNow(request.draft.app?.html ?? ""), request.sayFirst !== undefined), "", { limit: CHANGE_PLAN_MAX_TOKENS, thinking: PLANNING_THINKING });
    const said = request.sayFirst ? saidIn(reply) : null, plan = cleanChangePlan(request.sayFirst ? withoutSaid(stripThinking(reply)) : reply);
    return { ...(plan ? { plan } : {}), ...(said ? { said } : {}) };
  } catch (e) {
    if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted || triesMade(e)) throw e;
    return {};
  }
}

/** One short request for what a change means for the people who use the app, when no plan said it. Undefined when it does not come out. */
async function sayWhat(request: TurnRequest, app: AppDraft): Promise<Said | undefined> {
  request.emit(PROGRESS.saying);
  try {
    const messages = sayMessages({ name: app.header.name, about: app.header.description, html: app.html }, request.ask, request.appNotes);
    return saidIn(await stream(request, messages, "", { limit: SAY_MAX_TOKENS })) ?? undefined;
  } catch (e) {
    if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted || triesMade(e)) throw e;
    return undefined;
  }
}

/**
 * The review turn: the plan's DONE WHEN statements and the file, answered with "all hold" or with edit blocks. Gives the
 * fixed candidate only when the edits apply cleanly and the result still passes the checks and the smoke run; anything
 * else (nothing to check, a file too large for the budget, a failed request, edits that miss, a fix that breaks the app)
 * gives undefined and the app stays as it was.
 */
async function reviewAgainstPlan(
  request: TurnRequest,
  candidate: Candidate,
  plan: string,
  notes: string[],
  style: Style | undefined,
  measured: readonly RepairProblem[] = [],
): Promise<Candidate | undefined> {
  // Measured defects are statements too: the reviewer reads the code that computes them.
  const statements = [...doneWhen(plan), ...measured.slice(0, 3).map((p) => `This measured defect is fixed: ${p.message}`), ...wordChecks(candidate.html, (request.appNotes as { calls?: readonly Called[] } | undefined)?.calls ?? [], request.ask)];
  const plain = reviewMessages(statements, candidate.html);
  if (!plain) return undefined;
  const messages = withTrace(plain, rulesOf(plan));
  request.emit(PROGRESS.reviewing);
  try {
    const reply = await stream(request, messages, candidate.html, { limit: REVIEW_MAX_TOKENS });
    if (reviewHolds(reply)) return undefined;
    const parsed = parseReply(reply);
    if (parsed.kind !== "edits") return undefined;
    const edited = applyEdits(candidate.html, parsed.blocks);
    if (!edited.ok) return undefined;
    request.emit(PROGRESS.reviewFix);
    const found: string[] = [];
    const fixed = clean({ ...candidate, html: edited.html }, found, style);
    if (fixed.html === candidate.html) return undefined;
    // A fix that breaks the app, or makes the worked example fail where it passed, is not kept.
    const after = await inspect(request, fixed);
    if (after.errors.length > 0 || (after.review.some((p) => p.code === "try.failed") && !measured.some((p) => p.code === "try.failed"))) return undefined;
    for (const note of found) if (!notes.includes(note)) notes.push(note);
    return fixed;
  } catch (e) {
    if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted) throw e;
    return undefined;
  }
}

/** The pages of the last few versions before this one, newest first. */
const earlierPages = (app: AppDraft): string[] =>
  app.turns.slice(0, app.head).reverse().slice(0, 8).flatMap((t) => app.snapshots[t.sha] ?? []);

/** The person's words, with what they pointed at said in the same breath: "remove this" is about the button it points to. */
function asIfPointed(ask: string): string {
  const { said, pointed } = splitPointed(ask), line = said.replace(/[.;!?\n]+/g, " ");
  return [said, ...pointed.map((name) => `${line} ${name}`)].join("\n");
}

/** Whether the worked example of the app's brief comes out in the app as it is now. An app without one, or a run that fails, says no. */
async function stillWorks(request: TurnRequest, html: string, steps: readonly TryStep[]): Promise<boolean> {
  if (steps.length === 0 || !request.smoke) return false;
  const page = callsInto(webInto(html, webOf(request)), callsOf(request)), disarm = armTries(page, steps);
  try {
    const ran = await request.smoke(page, request.signal, true);
    return !("problems" in ran ? ran.problems : ran).some((p) => p.severity !== "warn" || p.code.startsWith("try."));
  } catch {
    return false; // a stop ends the turn at its next check
  } finally {
    disarm();
  }
}

/**
 * Has what the change lost put back (kept.ts): the request that was sent, the reply, and what is not there any more. The result is
 * kept only when it applies, passes the checks and has less missing. `settled`: the model says that the change needs it so.
 */
async function putBack(
  request: TurnRequest,
  sent: readonly PromptMessage[],
  reply: string,
  candidate: Candidate,
  lostIn: (html: string) => Lost[],
  /** The app passed its worked example before this change. */
  passed: boolean,
  notes: string[],
  style: Style | undefined,
): Promise<{ candidate?: Candidate; settled?: boolean }> {
  const broken = async (c: Candidate): Promise<Lost[]> =>
    !passed ? [] : (await inspect(request, c)).tried.map((p) => ({ kind: "dead", what: "", told: `The example the app was made with came out right before the change and does not any more. ${p.message}` }));
  const lost = [...lostIn(candidate.html), ...(await broken(candidate))];
  if (lost.length === 0) return {};
  const messages = repairMessages(sent, reply, { kind: "lost", text: lostText(lost) });
  const prompt = messages.reduce((n, m) => n + estimateTokens(m.content), 0);
  if (request.contextWindow && request.contextWindow - prompt - WINDOW_SLACK_TOKENS < MIN_REPLY_TOKENS) return {};
  request.emit(PROGRESS.keeping);
  try {
    const answer = await stream(request, messages, candidate.html, { limit: KEEP_MAX_TOKENS });
    if (reviewHolds(answer)) return { settled: true };
    const next = interpret(answer, { header: candidate.header, html: candidate.html });
    if (!next.ok) return {};
    const found: string[] = [];
    // Its words, its drawings and its name are the change's own; this only adds to the page.
    const fixed = clean({ ...candidate, html: next.candidate.html, fixes: next.candidate.fixes }, found, style);
    if (fixed.html === candidate.html) return {};
    const left = lostIn(fixed.html);
    if ((await inspect(request, fixed)).errors.length > 0 || left.length + (await broken(fixed)).length >= lost.length) return {};
    for (const note of found) if (!notes.includes(note)) notes.push(note);
    return { candidate: fixed };
  } catch (e) {
    if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted) throw e;
    return {};
  }
}

/** The faults of the version this change started from. Those an earlier turn said were left are not among them: they are Builder's to mend. */
async function faultsBefore(request: TurnRequest, known: readonly Leftover[]): Promise<ReadonlySet<string>> {
  const was = request.draft.app;
  if (!was || !request.smoke) return new Set();
  const page = callsInto(webInto(was.html, webOf(request)), callsOf(request));
  const ran = await request.smoke(page, request.signal, true);
  check(request.signal);
  if ("problems" in ran && ran.ease) knowEase(page, ran.ease.findings);
  return new Set(("problems" in ran ? ran.problems : ran).map((p) => p.code).filter((code) => ofUse(code) && !known.some((k) => k.code === code)));
}

/**
 * The turns that mend what did not work when the app was used the way a person does: at most `MAX_EVERYDAY_REPAIRS`, each one
 * checked and used again. A fix is kept only when fewer faults are left than before and nothing else broke. Gives what is still
 * wrong, so the person is told instead of finding out. A small-memory model has no room for these turns; its faults are only told.
 */
async function mendEveryday(request: TurnRequest, candidate: Candidate, brief: string | undefined, notes: string[], style: Style | undefined, small: boolean): Promise<{ candidate: Candidate; left: RepairProblem[]; fixes: number; tests?: JobTally }> {
  const was = request.draft.app, known = was?.turns[was.head]?.left ?? [], had = was ? readTests(was.html) : [];
  candidate = await withOldTests(request, candidate, had);
  let state = await inspect(request, candidate);
  const tally = () => (state.tests?.length ? { tests: tallyOf(state.tests) } : {});
  if (state.everyday.length === 0) return { candidate, left: [], fixes: 0, ...tally() };
  const before = state.everyday.every((p) => known.some((k) => k.code === p.code)) ? new Set<string>() : await faultsBefore(request, known);
  const ours = (s: Inspection) => s.everyday.filter((p) => !before.has(p.code));
  let left = ours(state), fixes = 0, failed = false;
  for (let round = 0; left.length > 0 && !small && round < MAX_EVERYDAY_REPAIRS; round += 1) {
    request.emit(fixingWords(left[0]));
    try {
      const messages = editMessages({ header: candidate.header, turns: [] }, candidate.html, fixText(left, failed), undefined, { limit: sourceLimit(request.contextWindow), ...(brief ? { brief } : {}) });
      const out = await stream(request, messages, candidate.html);
      const next = interpret(out, { header: candidate.header, html: candidate.html });
      failed = true;
      if (!next.ok) continue;
      const found: string[] = [];
      // A repair mends the app and not its tests, but for one that is new with this change: that may be what is wrong.
      const now = readTests(candidate.html), open = new Set(now.filter((t) => left.some((p) => p.code === testCode(t.job)) && testsGone([t], had).length > 0).map((t) => t.job));
      const tried = clean({ ...next.candidate, html: withTests(next.candidate.html, testsHeld(now, readTests(next.candidate.html), open)), say: candidate.say ?? next.candidate.say }, found, style);
      const after = await inspect(request, tried), still = ours(after);
      const broke = after.errors.length > 0 || after.review.some((p) => !state.review.some((q) => q.code === p.code)) || still.some((p) => !left.some((q) => q.code === p.code));
      if (broke || still.length >= left.length) continue;
      for (const note of found) if (!notes.includes(note)) notes.push(note);
      candidate = tried;
      state = after;
      left = still;
      failed = false;
      fixes += 1;
    } catch (e) {
      // The app works but for this; a model that did not answer is no reason to lose it.
      if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted) throw e;
      break;
    }
  }
  return { candidate, left, fixes, ...tally() };
}

/**
 * A change keeps the tests the app had: one that it left out is put back. One of those that now fails, where the change wrote the
 * other tests on purpose, was for something the change took away, and goes with it.
 */
async function withOldTests(request: TurnRequest, candidate: Candidate, had: readonly JobTest[]): Promise<Candidate> {
  const now = readTests(candidate.html), gone = testsGone(had, now).slice(0, JOB_LIMITS.tests - now.length);
  if (gone.length === 0) return candidate;
  const whole = { ...candidate, html: withTests(candidate.html, [...now, ...gone]) };
  const state = await inspect(request, whole), over = now.length === 0 ? [] : gone.filter((t) => state.everyday.some((p) => p.code === testCode(t.job)));
  if (over.length === 0) return whole;
  const kept = { ...candidate, html: withTests(candidate.html, [...now, ...gone.filter((t) => !over.includes(t))]) };
  const isOver = (job: string) => over.some((t) => t.job === job);
  inspected.set(kept, { ...state, everyday: state.everyday.filter((p) => !over.some((t) => p.code === testCode(t.job))), ...(state.tests ? { tests: state.tests.filter((r) => !isOver(r.job)) } : {}) });
  return kept;
}
/** A fault found by using the app, by the everyday run or by one of the app's own tests. */
const ofUse = (code: string): boolean => EVERYDAY_CODES.has(code) || isTestCode(code);

/** The page with every block that fits. For the looks at the end only, where no block needs another. */
const fitting = (edited: EditResult): string => (edited.ok ? edited.html : edited.partial);

/**
 * The design review (designReview.ts): the first screen as measured, read against the brief's LOOK and a short rubric, and answered
 * with "@@OK" or edit blocks. What it changes is kept only when the app's work is left alone (`sameWork`), the app still runs, and
 * the measured layout is no worse. Bounded and skippable like the review above.
 */
async function reviewDesign(request: TurnRequest, candidate: Candidate, plan: string, notes: string[], style: Style | undefined): Promise<Candidate | undefined> {
  const was = await inspect(request, candidate);
  if (!was.seen?.wide || was.errors.length > 0) return undefined;
  const points = [...designFindings(was.seen), ...polishFindings(was.polish).map((p) => p.message)];
  const messages = designMessages(candidate.html, was.seen, points, lookOf(plan));
  if (!messages) return undefined;
  request.emit(PROGRESS.designing);
  try {
    const reply = await stream(request, messages, candidate.html, { limit: DESIGN_MAX_TOKENS });
    if (reviewHolds(reply)) return undefined;
    const parsed = parseReply(reply);
    if (parsed.kind !== "edits") return undefined;
    // Each block is a change of its own, and all of it is looked at below: one that does not fit is no reason to lose the others.
    const html = fitting(applyEdits(candidate.html, parsed.blocks));
    if (html === candidate.html) return undefined;
    request.emit(PROGRESS.designFix);
    const found: string[] = [];
    const fixed = clean({ ...candidate, html }, found, style);
    if (fixed.html === candidate.html || !sameWork(candidate.html, fixed.html)) return undefined;
    const now = await inspect(request, fixed);
    const fresh = (list: readonly RepairProblem[], old: readonly RepairProblem[]) => list.some((p) => !old.some((q) => q.code === p.code));
    if (now.errors.length > 0 || fresh(now.review, was.review) || fresh(now.everyday, was.everyday) || polishScore(now.polish) > polishScore(was.polish)) return undefined;
    for (const note of found) if (!notes.includes(note)) notes.push(note);
    return fixed;
  } catch (e) {
    if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted) throw e;
    return undefined;
  }
}

/** What the look with a keyboard and a screen reader found in a page that was looked at before, by its html: the app before a change. */
const easeKnown = new Map<string, readonly EaseFinding[]>();
const EASE_KEPT = 4;
function knowEase(html: string, findings: readonly EaseFinding[]) {
  easeKnown.delete(html);
  easeKnown.set(html, findings);
  for (const old of easeKnown.keys()) if (easeKnown.size > EASE_KEPT) easeKnown.delete(old);
}

/**
 * What a person with a keyboard, a screen reader or tired eyes would trip over (ease.ts) is put right: first by code, then, when
 * enough is left, by one short turn of the model. Each is looked at again and kept only when the app still runs, keeps its work and
 * has less wrong. A change to an app answers only for what it brought. Bounded and skippable like the reviews above.
 */
async function makeEasy(request: TurnRequest, candidate: Candidate, old: string | undefined, small: boolean, notes: string[], style: Style | undefined): Promise<Candidate | undefined> {
  const first = await inspect(request, candidate);
  if (!first.ease?.length || first.errors.length > 0) return undefined;
  let before: readonly EaseFinding[] = [];
  if (old !== undefined) {
    const page = callsInto(webInto(old, webOf(request)), callsOf(request));
    let known = easeKnown.get(page);
    if (!known) {
      const ran = await request.smoke?.(page, request.signal, true);
      check(request.signal);
      known = ran && "problems" in ran ? ran.ease?.findings : undefined;
      // The app before the change could not be looked at: nothing says what is new.
      if (!known) return undefined;
      knowEase(page, known);
    }
    before = known;
  }
  // The person's own colours stay as they were asked for.
  const mine = (all: readonly EaseFinding[] = []) => newFindings(all, before).filter((f) => f.kind !== "contrast" || !asksColour(request.ask));
  let best = candidate, state = first, left = mine(first.ease);
  const better = async (html: string): Promise<boolean> => {
    const found: string[] = [];
    const fixed = clean({ ...best, html }, found, style);
    // A dialog that would not close on Escape has a listener too many.
    const work = (page: string) => page.replace(/addEventListener(?=\s*\(\s*["'`]cancel["'`])/g, "");
    if (fixed.html === best.html || !sameWork(work(best.html), work(fixed.html))) return false;
    const now = await inspect(request, fixed);
    const fresh = (list: readonly RepairProblem[], was: readonly RepairProblem[]) => list.some((p) => !was.some((q) => q.code === p.code));
    if (now.errors.length > 0 || !now.ease || fresh(now.review, state.review) || fresh(now.everyday, state.everyday) || polishScore(now.polish) > polishScore(state.polish)) return false;
    if (easeScore(mine(now.ease)) >= easeScore(left)) return false;
    for (const note of found) if (!notes.includes(note)) notes.push(note);
    best = fixed;
    state = now;
    left = mine(now.ease);
    return true;
  };
  const byCode = async () => {
    const quick = easeByCode(best.html, left);
    if (quick.tried === 0) return;
    request.emit(PROGRESS.easing);
    await better(quick.html);
  };
  await byCode();
  if (!small && easeScore(left) >= EASE_MIN_SCORE) {
    const messages = easeMessages(best.html, left);
    if (messages) {
      request.emit(left.every((f) => isClear(f.kind)) ? PROGRESS.clearFix : PROGRESS.easeFix);
      try {
        const reply = await stream(request, messages, best.html, { limit: EASE_MAX_TOKENS });
        const parsed = reviewHolds(reply) ? undefined : parseReply(reply);
        const html = parsed?.kind === "edits" ? fitting(applyEdits(best.html, parsed.blocks)) : best.html;
        // What it drew anew may want the same small things as the rest.
        if (html !== best.html && (await better(html))) await byCode();
      } catch (e) {
        if (e instanceof Stopped || e instanceof ModelAccessError || request.signal.aborted) throw e;
      }
    }
  }
  return best === candidate ? undefined : best;
}

/**
 * The review prompt with the worked-example trace and the brief's RULES below it, when that still fits the budget; the
 * plain review prompt otherwise.
 */
function withTrace(messages: PromptMessage[], rules: string): PromptMessage[] {
  const last = messages[messages.length - 1];
  if (last?.role !== "user") return messages;
  const traced = [...messages.slice(0, -1), { ...last, content: `${last.content}\n\n${reviewTrace(rules)}` }];
  return traced.reduce((n, m) => n + estimateTokens(m.content), 0) <= EDIT_PROMPT_TOKEN_BUDGET ? traced : messages;
}

interface StreamOptions {
  /** The person's own writing reply: its lines are counted in the progress line and its steps are read. */
  progress?: boolean;
  limit?: number;
  thinking?: Thinking;
  /** The reply so far, `before` included, each time more of it arrives. */
  onText?: (text: string) => void;
  /** What a reply that is gone on with (`goOn`) already holds. Not part of what is returned. */
  before?: string;
  /** Why the model ended, when the host says ("length", "max_tokens": it was cut off). */
  onStop?: (reason: string | undefined) => void;
}

/** Stream one reply, emitting progress on the person's own turn. Model errors are thrown. */
async function stream(
  request: TurnRequest,
  messages: PromptMessage[],
  source: string,
  { progress = false, limit = maxTokens(source), thinking = REQUEST_OPTIONS.thinking, onText, before = "", onStop }: StreamOptions = {},
): Promise<string> {
  const { signal } = request;
  check(signal);
  const last = lastLooks.get(request);
  if (last?.gone) throw new Error("The AI model stopped answering.");
  // Keep the prompt and the reply inside the context window: an overflowing prompt is cut from its start, where the
  // system prompt sits. The estimate overestimates, so this errs on the safe side.
  if (request.contextWindow) {
    const prompt = estimateTokens(messages.map((m) => m.content).join("\n"));
    limit = Math.max(MIN_REPLY_TOKENS, Math.min(limit, request.contextWindow - prompt - WINDOW_SLACK_TOKENS));
  }
  let text = "";
  let shown = before.length - (before.length % PROGRESS_EVERY_CHARS);
  // Steps made for each build: the person's own writing reply is read for its steps as it streams.
  const steps = progress ? request.steps : undefined;
  const reader = steps ? stepReader() : undefined;
  if (before) reader?.push(before);
  let told: StepsRead | undefined;
  const tell = (now: StepsRead) => {
    if (!steps || (told && told.plan === now.plan && told.at === now.at && told.marked === now.marked && now.ink - told.ink < STEPS_INK_EVERY)) return;
    told = now;
    steps(now);
  };
  let quiet = false;
  const waiting = setTimeout(() => { quiet = true; if (!signal.aborted) request.onQuiet?.(true); }, QUIET_MS);
  const answered = () => {
    clearTimeout(waiting);
    if (quiet) { quiet = false; request.onQuiet?.(false); }
  };
  // Said when the request goes out, not at its first word: a model may take minutes to begin, and the reading and planning are over.
  if (progress && !before) request.emit(PROGRESS.writing);
  try {
    for await (const chunk of request.model(messages, { ...REQUEST_OPTIONS, thinking, maxTokens: limit, signal })) {
      check(signal);
      answered();
      if (chunk.type === "error") throw modelError(chunk.error?.code, chunk.error?.message ?? chunk.message);
      if (chunk.type === "done") onStop?.(chunk.stopReason);
      if (chunk.type !== "text") continue;
      text += chunk.text;
      const all = before + text;
      onText?.(all);
      if (reader) tell(reader.push(chunk.text));
      if (progress && all.length - shown >= PROGRESS_EVERY_CHARS) {
        shown = all.length - (all.length % PROGRESS_EVERY_CHARS);
        request.emit(writingLines(all.split("\n").length));
      }
    }
  } catch (e) {
    if (signal.aborted) throw new Stopped();
    const code = (e as { code?: unknown } | null)?.code;
    const refused = e instanceof ModelAccessError || (typeof code === "string" && ACCESS_CODES.has(code));
    // Refused, or not answering after Mini asked it several times: the next look would only wait for the same.
    if (last && (refused || triesMade(e))) {
      last.gone = true;
      throw new Error((e as Error).message);
    }
    if (refused && !(e instanceof ModelAccessError)) throw modelError(code as string, (e as Error).message);
    throw e;
  } finally {
    answered();
  }
  check(signal);
  // The last of the ink, so the press ends on what was really written.
  if (reader && steps && told?.ink !== reader.read().ink) {
    told = reader.read();
    steps(told);
  }
  return text;
}

/** Whether a reply stops before its end: by its own text, or because the host says the model ran out of room. */
function wasCut(read: Interpreted, reply: string, ended: string | undefined): boolean {
  if (!read.ok) return read.problems[0]?.code === "format.truncated";
  // A page may hold "</html>" in its own script (a report it saves), so a cut-off one can look whole.
  return ended !== undefined && CUT_REASONS.has(ended) && !/(?:<\/html>|>{5,9} ?REPLACE)\s*(?:```\s*)?$/i.test(reply);
}

/**
 * Go on with a reply that was cut off, from where it stopped, at most `MAX_CONTINUATIONS` times. Gives the whole reply and what
 * it reads as, or undefined when it could not be finished: no room for the rest (the prompt's budget, the model's window, the
 * most an app may hold), or still no end. The caller then does what it did before there was this: ask for a shorter file.
 */
async function goOn(
  request: TurnRequest,
  sent: readonly PromptMessage[],
  cut: string,
  source: string,
  onText: ((text: string) => void) | undefined,
  readAs: (reply: string) => Interpreted,
): Promise<{ reply: string; read: Interpreted } | undefined> {
  let reply = cut;
  for (let round = 0; round < MAX_CONTINUATIONS; round += 1) {
    const room = sourceLimit(request.contextWindow) - bytes(documentOf(reply));
    const messages = room >= MIN_CONTINUE_BYTES ? continueMessages(sent, reply, room) : null;
    if (!messages) return undefined;
    const prompt = messages.reduce((n, m) => n + estimateTokens(m.content), 0);
    if (request.contextWindow && request.contextWindow - prompt - WINDOW_SLACK_TOKENS < MIN_REPLY_TOKENS) return undefined;
    // Room for what the file may still hold and no more, so a model that never ends is stopped soon.
    const limit = Math.min(maxTokens(source), Math.max(MIN_REPLY_TOKENS, Math.ceil((room / 3) * 1.3)));
    let ended: string | undefined;
    const more = await stream(request, messages, source, { progress: true, limit, onText, before: reply, onStop: (reason) => { ended = reason; } });
    const joined = joinReply(reply, more);
    if (joined === null) return undefined;
    reply = joined;
    const read = readAs(reply);
    if (!wasCut(read, reply, ended)) return { reply, read };
  }
  return undefined;
}

/** `messages` with `ask` added under the last message the person sent (Steps made for each build). */
function withAsk(messages: PromptMessage[], ask: string): PromptMessage[] {
  const last = messages.map((m) => m.role).lastIndexOf("user");
  return messages.map((m, i) => (i === last ? { ...m, content: `${m.content}\n\n${ask}` } : m));
}

function modelError(code: string | undefined, message: string | undefined): Error {
  const text = message?.trim() || "The model could not answer.";
  return code && ACCESS_CODES.has(code) ? new ModelAccessError(code, text) : new Error(text);
}

function check(signal: AbortSignal): void {
  if (signal.aborted) throw new Stopped();
}

/**
 * Turn a reply into a candidate. With a `base`, edit blocks apply to it; a whole document may still win (§1.3). With `strip`,
 * the reply's step lines (core/planSteps.ts) are taken out first.
 */
function interpret(raw: string, base: Base | undefined, leave: ReadonlySet<string> = NOTHING_LEFT, leftOut: string[] = [], strip = false): Interpreted {
  const reply = strip ? stripSteps(raw) : raw;
  const whole = base ? preferFullDocument(base.html, reply) : null;
  const parsed = parseReply(whole ?? reply);
  // A change keeps the app's name and icon unless the reply says so in as many words, whatever a whole new file's header holds. A new
  // description comes on a line of its own too, or in that header.
  const lines = base ? namingLines(reply) : undefined;
  const renamed = (header: AppHeader): AppHeader =>
    base ? { ...header, name: lines?.name ?? base.header.name, icon: lines?.icon ?? base.header.icon, ...(lines?.description ? { description: lines.description } : {}) } : header;
  // Watch it work: the edits the person said to leave out are dropped before any is applied.
  if (parsed.kind === "edits" && leave.size > 0) {
    const kept = parsed.blocks.filter((b) => !leave.has(b.search));
    for (const b of parsed.blocks) if (leave.has(b.search) && !leftOut.includes(b.search)) leftOut.push(b.search);
    if (kept.length === 0) return { ok: false, problems: [], allLeft: true };
    parsed.blocks = kept;
  }
  switch (parsed.kind) {
    case "full":
      return { ok: true, candidate: { html: parsed.html, header: renamed(parsed.header), say: parsed.say, fixes: parsed.fixes, useProblems: parsed.useProblems ?? [], ...(lines?.icon !== undefined ? { symbol: lines.icon } : {}), ...(lines?.style ? { look: lines.style } : {}) } };
    case "edits": {
      if (!base) return { ok: false, problems: [{ code: "format.no-html", message: "The reply changed an app that does not exist yet." }] };
      const result = applyEdits(base.html, parsed.blocks);
      // An `@@USES` line replaces the list; without one the app keeps what it declared.
      const header = renamed(parsed.uses ? withUses(base.header, parsed.uses) : base.header);
      if (result.ok) return { ok: true, candidate: { html: result.html, header, say: parsed.say, fixes: [], useProblems: parsed.useProblems ?? [], ...(parsed.draws ? { draws: parsed.draws } : {}), ...(lines?.icon !== undefined ? { symbol: lines.icon } : {}), ...(lines?.style ? { look: lines.style } : {}) } };
      return {
        ok: false,
        problems: result.failures.map(missProblem),
        retry: { repair: { kind: "edit-miss", failures: result.failures }, base: { header: renamed(base.header), html: result.partial } },
      };
    }
    case "error": {
      const problems = [{ code: `format.${parsed.code}`, message: parsed.detail }];
      // The first reply of a turn is asked for once more: a new app that was cut off in full and shorter (§1.4), anything else for what was asked.
      return { ok: false, problems, retry: { repair: parsed.code === "truncated" && !base ? { kind: "truncated" } : { kind: "unread", why: parsed.detail, change: base !== undefined }, ...(base ? { base } : {}) } };
    }
  }
}

/** What a change did to the app's name and icon, or undefined when it left both. A new symbol replaces one the person had chosen; their colour stays. */
function newNaming(draft: Draft, was: AppHeader, now: AppHeader, symbol: string | undefined): Turn["naming"] {
  // A new drawing of the icon takes the place of a symbol or a colour chosen before; a symbol asked for by name takes a drawing's.
  const redrawn = now.drawn !== was.drawn, overDrawing = symbol !== undefined && faceOf(draft).drawn !== undefined && !redrawn;
  if (now.name === was.name && now.icon === was.icon && !(redrawn && draft.icon) && !overDrawing) return undefined;
  const from = namingOf(draft);
  const icon = redrawn ? undefined : now.icon === was.icon && !overDrawing ? draft.icon
    : { ...(draft.icon?.colour ? { colour: draft.icon.colour } : {}), ...(draft.icon?.glyph !== undefined || overDrawing ? { glyph: now.icon } : {}) };
  return { from, to: { name: now.name, ...(icon ? { icon } : {}) } };
}

function missProblem(miss: EditFailure): RepairProblem {
  const which = `Edit ${miss.block + 1}`;
  return miss.code === "ambiguous"
    ? { code: "edit.ambiguous", message: `${which} matched more than one place.` }
    : { code: "edit.not-found", message: `${which} did not match the app.` };
}

/** `header` with `uses` as its declared list; the field is left out when the list is empty. */
function withUses(header: AppHeader, uses: readonly AppUse[]): AppHeader {
  const { uses: _old, ...rest } = header;
  return uses.length > 0 ? { ...rest, uses: [...uses] } : rest;
}

/**
 * Put the code-written style element in place, then sanitise (§1.5) and keep the notes for the person. Any style element
 * the model wrote is replaced, so its four values are always code's. A turn without a style (an app made before styles)
 * writes none.
 */
function clean(candidate: Candidate, notes: string[], style?: Style): Candidate {
  const result = sanitize(style ? applyStyle(candidate.html, style) : candidate.html);
  for (const note of result.notes) if (!notes.includes(note)) notes.push(note);
  return { ...candidate, html: withoutCalls(withoutWeb(result.html)) };
}

/** The website data this turn knows: the person's, and what the app brought with it, which may be another person's. */
function webOf(request: TurnRequest): WebSource[] {
  const mine = request.web ?? [];
  return [...mine, ...webIn(request.draft.app?.html ?? "").filter((s) => !mine.some((m) => m.id === s.id))];
}
/** The same for the calls of website APIs (siteCalls.ts). */
function callsOf(request: TurnRequest): SiteCall[] {
  const mine = request.calls ?? [];
  return [...mine, ...callsIn(request.draft.app?.html ?? "").filter((c) => !mine.some((m) => m.id === c.id))];
}
/** The page to keep: what it reads from websites is written in it, each with its description as it is now, else as the app had it. */
async function withRecipes(request: TurnRequest, html: string): Promise<string> {
  const { ids } = usedWeb(html);
  if (ids.length === 0) return withoutWeb(html);
  const had = webIn(request.draft.app?.html ?? "");
  return webInto(html, await Promise.all(webOf(request).filter((s) => ids.includes(s.id)).map(async (s) => {
    const recipe = (await request.webRecipe?.(s.id).catch(() => undefined)) ?? had.find((h) => h.id === s.id)?.recipe;
    return { ...s, ...(recipe ? { recipe } : {}) };
  })));
}

/** What the checks and the smoke run found: errors start a repair, polish findings (warnings) may start a polish turn. */
interface Inspection {
  errors: RepairProblem[];
  polish: RepairProblem[];
  /** Warnings for the review turn (`REVIEW_CODES`). */
  review: RepairProblem[];
  /** Where the worked example did not come out, or could not go on. */
  tried: RepairProblem[];
  /** The first screen as measured. */
  seen?: SeenScreens;
  /** What a person with a keyboard, a screen reader or tired eyes would trip over (ease.ts). Absent: not looked at. */
  ease?: readonly EaseFinding[];
  /** What did not work when the app was used the way a person does (flows.ts). */
  everyday: RepairProblem[];
  /** What came of the app's own tests. */
  tests?: readonly JobResult[];
  /** Whether it passed the checks and was started. */
  ran: boolean;
}

/** The brief's worked example of each new app's turn, run by the smoke run on every candidate's first launch. */
const triesOf = new WeakMap<TurnRequest, readonly TryStep[]>();

/**
 * What each candidate was found to have. A candidate is never changed once made, so the polish step reuses the inspection
 * the repair loop or the review already made of it instead of running the smoke run (up to three passes) again.
 */
const inspected = new WeakMap<Candidate, Inspection>();

/** The checks (§1.6) and, when they pass, the smoke run (§1.10). */
async function inspect(request: TurnRequest, candidate: Candidate): Promise<Inspection> {
  const known = inspected.get(candidate);
  if (known) return known;
  const found = await inspectOnce(request, candidate);
  inspected.set(candidate, found);
  return found;
}

async function inspectOnce(request: TurnRequest, candidate: Candidate): Promise<Inspection> {
  const checked = checkApp(candidate.html, candidate.header, candidate.fixes, sourceLimit(request.contextWindow));
  const errors: RepairProblem[] = checked.filter((problem) => problem.severity === "error").map(({ severity: _severity, ...problem }) => problem);
  errors.push(...useProblems(candidate.html, request.actions, request.draft.app?.html), ...changeProblems(candidate.html, request.changes, request.draft.app?.html));
  errors.push(...webProblems(candidate.html, webOf(request), request.draft.app?.html), ...siteProblems(candidate.html, callsOf(request), request.draft.app?.html));
  if (request.sharedSets?.length) {
    errors.push(...sharedDataProblems(candidate.html, tablesOf(candidate.html), request.sharedSets, request.draft.app?.html));
  }
  errors.push(...sendProblems(candidate.html, request.sends, request.draft.app?.html));
  errors.push(...showProblems(candidate.html, request.shows, request.draft.app?.html));
  errors.push(...checkUses(candidate.html, candidate.header.uses, candidate.useProblems));
  const warnings = (keep: (code: string) => boolean) =>
    checked.filter((problem) => problem.severity === "warn" && keep(problem.code)).map(({ severity: _severity, ...problem }) => problem);
  const polish = warnings((code) => code in POLISH_WEIGHTS);
  const review = warnings((code) => REVIEW_CODES.has(code));
  if (errors.length > 0 || !request.smoke) return { errors, polish, review, tried: [], everyday: [], ran: errors.length === 0 };
  check(request.signal);
  // With the fields of the website data it reads, so the run has rows to show.
  const page = callsInto(webInto(candidate.html, webOf(request)), callsOf(request));
  const steps = armTries(page, triesOf.get(request) ?? []), was = armEarlier(page, request.draft.app ? tablesOf(request.draft.app.html) : []);
  const disarm = () => { steps(); was(); };
  let ran: Awaited<ReturnType<NonNullable<TurnRequest["smoke"]>>>;
  try {
    ran = await request.smoke(page, request.signal);
  } finally {
    disarm();
  }
  check(request.signal);
  const { problems: smoked, seen, ease, tests } = "problems" in ran ? ran : { problems: ran, seen: undefined, ease: undefined, tests: undefined };
  if (ease) knowEase(page, ease.findings);
  const warned = (keep: (code: string) => boolean) =>
    smoked.filter((problem) => problem.severity === "warn" && keep(problem.code)).map(({ severity: _severity, ...problem }) => problem);
  return {
    errors: smoked.filter((problem) => problem.severity !== "warn").map(({ severity: _severity, ...problem }) => problem),
    polish: [...polish, ...warned((code) => code in POLISH_WEIGHTS)],
    review: [...review, ...warned((code) => REVIEW_CODES.has(code))],
    tried: warned((code) => code.startsWith("try.")),
    ...(seen ? { seen } : {}),
    ...(ease ? { ease: ease.findings } : {}),
    everyday: warned(ofUse),
    ...(tests ? { tests } : {}),
    ran: !smoked.some((p) => p.code === "js.syntax"),
  };
}

/** The parts of an app a polish turn may not change: its scripts, its style element, its header and its ids. */
function sameCore(before: Candidate, after: Candidate): boolean {
  const scripts = (html: string) => [...html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi)].map((m) => m[0]).join("\n");
  const ids = (html: string) => [...html.matchAll(/\sid\s*=\s*["']([^"']*)["']/gi)].map((m) => m[1]).sort().join(" ");
  return (
    scripts(before.html) === scripts(after.html) &&
    JSON.stringify(readStyle(before.html)) === JSON.stringify(readStyle(after.html)) &&
    ids(before.html) === ids(after.html) &&
    JSON.stringify(before.header) === JSON.stringify(after.header)
  );
}

/** Errors from the checks and the smoke run. Warnings never start a repair. */
async function findProblems(request: TurnRequest, candidate: Candidate): Promise<RepairProblem[]> {
  return (await inspect(request, candidate)).errors;
}

const bytes = (text: string): number => new TextEncoder().encode(text).length;
