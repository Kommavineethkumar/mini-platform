// Spoken commands, the runtime: the command bar's spoken mode. Opening it asks the Voice app to listen and to keep the words for the
// bar (`voice.sayit`, @mini/types/sayIt), follows Voice's published session (`voice.session`, through the link broker) to show the words
// as they come and the plan they make (sayItRead.ts, sayIt.ts), and runs the plan's steps. Speech is recognised by whatever Voice
// already uses; this file adds no network calls. With the setting off nothing here listens.
//
// What runs when, decided here and nowhere else:
// - Opening an app or a page, or looking something up, when every word was heard surely: after a beat (BEAT_MS) with "Wait" on screen;
//   any word, key or press stops the beat. A sentence with one step that does more has no beat at all.
// - Anything else that stays on this device: on a yes ("do it" said in a following turn, Return or the button).
// - Anything that deletes, sends, shares, invites, publishes or pays (sayItRisk.ts): never by voice and never by Return. A yes puts the
//   question (`sayCheck`): what will happen, to whom, with every value. Only a press on that question's own button goes ahead, not
//   sooner than CHECK_LEAST_MS after it came up (so the second half of a double press is no answer), and what runs is what the
//   question said. The host's own approval still applies after it. Each such step of a chain asks for itself.
//
// Undo for 10 minutes (sayItUndo.ts): what a confirmed plan ran is kept in this window's memory for ten minutes, and its steps
// with a known reverse can be taken back from the bar's Done line, the command bar ("Undo what I said") or by saying "undo that".
// Only the person's own press or words run it, once; each reverse is checked again just before it runs.
import { computed, effect, signal, untracked } from "@preact/signals";
import { enterWord } from "@mini/kit";
import { parseVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { SAYIT_COMMAND, SEND_COMMAND } from "@mini/types/sayIt";
import { labSayIt } from "./labSignals";
import { VOICE_ID } from "./island";
import { answerOf, checkOf, mayAnswer, missingOf, normalize, sentence, stepOf, withSlot, type SayCatalog, type SayCheck, type SayChoice, type SayPlan, type SayStep, type SlotKey } from "./sayIt";
import { answerMissing, asksHelp, changeSaid, pickSaid, readSay, startsOver, withoutYes } from "./sayItRead";
import { option } from "./sayItFields";
import { SAYIT_UNDO_MS, isUndoWords, mayBeUndo, sayUndoOffer, sayUndoWords, type SayDone, type SayRan, type SayReverse, type SayUndoOffer } from "./sayItUndo";

/** What the bar shows of Voice right now. */
export interface SayVoice {
  phase: VoiceSessionState["phase"];
  listening: boolean;
  /** The live words (the browser's recogniser gives them as you speak; a recording gives them when you stop). */
  words: string;
  engine: VoiceSessionState["engine"];
  error: string | null;
  /** What the person can do about it, in order. */
  steps?: readonly string[];
  /** Voice has the sound and is working out the words. */
  working?: boolean;
}

/** How long an app, a page or a look-up waits before it opens by itself. */
export const BEAT_MS = 1600;
/** A press on the question counts only once it has been on screen this long. */
export const CHECK_LEAST_MS = 500;
export const SAY_VOICE_OFF: SayVoice = { phase: "off", listening: false, words: "", engine: null, error: null };

/** The bar is in its spoken mode. */
export const sayOpen = signal(false);
export const sayVoice = signal<SayVoice>(SAY_VOICE_OFF);
/** The plans on screen, one a step: from the live words while they come, from the final words once Voice has them. */
export const sayPlans = signal<readonly SayPlan[]>([]);
/** The step now up: how many of the plans have run. */
export const sayAt = signal(0);
/** The plan the person is asked about now. */
export const sayPlan = computed<SayPlan | null>(() => sayPlans.value[sayAt.value] ?? null);
/** Two or three things the words may mean; one has to be picked. */
export const sayChoices = signal<readonly SayPlan[]>([]);
/** The question on screen for a step that asks first. Only `pressCheck` answers it with a yes. */
export const sayCheck = signal<SayCheck | null>(null);
/** When the beat ends and a plain opening runs by itself, or null. */
export const sayBeat = signal<number | null>(null);
/** Things to say, asked for with "what can I say". */
export const sayHelp = signal(false);
/** A step of several is running. */
export const sayBusy = signal(false);
/** The plan is from final words: it can be confirmed. */
export const sayFinal = signal(false);
/** The words the plan was read from. */
export const sayWords = signal("");
/** One line about what happened last (nothing matched, a step ran, Voice is missing). */
export const sayNote = signal<string | null>(null);
/** What the last confirmed plan ran, for SAYIT_UNDO_MS (memory only). Gone once undone, when the time is up or the setting goes off. */
export const sayDone = signal<SayDone | null>(null);
/** An Undo is running now. */
export const sayUndoBusy = signal(false);
/** The clock Undo is judged against: moved on when a record is kept and once more when its ten minutes end. */
const sayClock = signal(0);
/** What Undo offers now (the Done line, the command bar and "undo that" all read this), or null. */
export const sayUndo = computed<SayUndoOffer | null>(() => sayUndoOffer(sayDone.value, sayClock.value));

export interface SayDeps {
  catalog(): SayCatalog;
  /** Read what the catalog needs that comes later (the apps' actions); the plan on screen is read again once it has. */
  prepare?(): Promise<void>;
  /** Tell the Voice app's session frame a command. False when the Voice app (the one that knows `voice.sayit`) is not there. */
  tellVoice(name: string, args: Record<string, unknown>): boolean;
  /**
   * Run the step. What it ran, each with its reverse or why it has none, once known (nothing for a step that only opened a review
   * or a draft, or that did not run): kept for Undo.
   */
  run(step: SayStep, asked?: boolean): Promise<readonly SayRan[] | null> | undefined;
  /** Run one reverse (the host's ordinary path for an action). Null when it was done, else why it stopped. */
  undo?(r: SayReverse): Promise<string | null>;
  /** The things an app has for a field that takes an id, by name. Only asked for once the words are final. */
  lookUp?(action: string, field: string): Promise<readonly SayChoice[] | null>;
  announce(text: string): void;
  now?(): number;
}
const noDeps: SayDeps = { catalog: () => ({ apps: [], panes: [], commands: [], actions: [], focus: false, agent: false }), tellVoice: () => false, run: () => undefined, announce: () => {} };
const now = () => (deps.now ? deps.now() : Date.now());
/** The clock Undo is judged by (the bar's "for N more minutes"). */
export const sayNow = (): number => now();
let deps: SayDeps = noDeps;
/** The real side effects (frame/sayItRun.ts) or a test's. */
export function setSayDeps(d: SayDeps | null): void { deps = d ?? noDeps; }

let cat: SayCatalog | null = null;
const found: Record<string, readonly SayChoice[]> = {};
const catalog = (): SayCatalog => (cat ??= { ...deps.catalog(), found: { ...found } });
/** What the bar can do now, for the examples. */
export const sayCatalog = (): SayCatalog => catalog();
/** Voice listened since the bar last took final words: only then are its `heard` words this bar's. */
let armed = false;
/** The last final words taken (`n:heard`), so a state published twice is read once. */
let taken = "";
/** The bar asked Voice to listen; it ends that session when it closes. */
let started = false;

const NO_VOICE = "Spoken commands needs the Voice app. Install Voice from the Library, or type the command here.";

function clearPlan(): void {
  stopBeat();
  sayPlans.value = [];
  sayAt.value = 0;
  sayChoices.value = [];
  sayCheck.value = null;
  sayFinal.value = false;
}
function showPlans(words: string): void {
  const r = readSay(words, catalog());
  sayAt.value = 0;
  sayPlans.value = r.plans;
  sayChoices.value = r.choices;
  lost = r.lost;
}
/** Words asking for something more that Mini did not understand: the rest never runs by itself then. */
let lost: string | null = null;

/** Ask Voice to listen for the bar: the bar takes the words first, then the session starts (or listens again). */
function listen(): boolean {
  if (!deps.tellVoice(SAYIT_COMMAND, { on: true })) return false;
  deps.tellVoice("voice.start", { source: "sayit" });
  started = true;
  return true;
}

/** Open the bar's spoken mode and start listening. False (with a note) when the setting is off or Voice cannot take it. */
export function openSayIt(): boolean {
  if (!labSayIt.peek()) return false;
  // The same key again while it listens: done talking, rather than starting over and losing the words.
  if (sayOpen.peek() && sayVoice.peek().listening) { doneTalking(); return true; }
  cat = null;
  for (const k of Object.keys(found)) delete found[k];
  clearPlan();
  sayHelp.value = false;
  sayWords.value = "";
  sayVoice.value = SAY_VOICE_OFF;
  armed = false;
  taken = "";
  sayOpen.value = true;
  void deps.prepare?.().then(() => {
    if (!sayOpen.peek()) return;
    cat = null;
    const words = sayWords.peek();
    // The apps' actions came after the words: read them again, unless something is already under way.
    if (words && !sayCheck.peek() && !sayBusy.peek() && sayAt.peek() === 0) { showPlans(words); if (sayFinal.peek()) settle(); }
  });
  if (!listen()) {
    sayNote.value = NO_VOICE;
    deps.announce(NO_VOICE);
    return false;
  }
  sayNote.value = null;
  return true;
}

/** Listen again (the "Talk again" button). */
export function talkAgain(): void {
  if (!sayOpen.peek()) return;
  stopBeat();
  sayNote.value = null;
  sayHelp.value = false;
  if (!listen()) sayNote.value = NO_VOICE;
}

/** That was the whole of it (Done talking): in a noisy room no silence ends the turn. The words heard so far come back as the final ones. */
export function doneTalking(): void {
  if (sayOpen.peek() && sayVoice.peek().listening) deps.tellVoice(SEND_COMMAND, {});
}

/** Close the spoken mode: Voice gets its words back and the session the bar started ends. `said` is announced. */
export function closeSayIt(said?: string): void {
  if (!sayOpen.peek()) return;
  sayOpen.value = false;
  deps.tellVoice(SAYIT_COMMAND, { on: false });
  if (started) deps.tellVoice("voice.end", {});
  started = false;
  armed = false;
  cat = null;
  clearPlan();
  sayBusy.value = false;
  sayHelp.value = false;
  lost = null;
  turn++;
  sayWords.value = "";
  sayVoice.value = SAY_VOICE_OFF;
  sayNote.value = null;
  if (said) deps.announce(said);
}

/** The person changed a part of the plan. A question already on screen is taken down: it said something else. */
export function changeSlot(key: SlotKey, value: string): void {
  const p = sayPlan.peek();
  if (!p || !sayOpen.peek() || sayBusy.peek()) return;
  stopBeat();
  setPlan(withSlot(p, key, value, catalog()));
}
function setPlan(p: SayPlan): void {
  const at = sayAt.peek();
  sayCheck.value = null;
  sayPlans.value = sayPlans.peek().map((x, i) => (i === at ? p : x));
  void lookUp();
}
/** Leave a step out of what was understood. */
export function dropStep(i: number): void {
  if (sayBusy.peek() || i < sayAt.peek() || sayPlans.peek().length < 2) return;
  stopBeat();
  sayCheck.value = null;
  sayPlans.value = sayPlans.peek().filter((_, j) => j !== i);
}
/** One of the two or three readings was picked. */
export function pickChoice(i: number): void {
  const p = sayChoices.peek()[i];
  if (!p || !sayOpen.peek()) return;
  sayChoices.value = [];
  sayPlans.value = [p];
  sayAt.value = 0;
  sayNote.value = null;
  settle();
}
/** The person typed the command, or put right what was heard. It is read like spoken words and never counts as a yes. */
export function sayTyped(text: string): void {
  if (!sayOpen.peek() || sayBusy.peek() || !text.trim()) return;
  stopBeat();
  newCommand(text.trim());
}
export function showHelp(): void {
  stopBeat();
  clearPlan();
  sayNote.value = null;
  sayHelp.value = true;
}

// ---------------------------------------------------------------- the beat

let beatTimer: ReturnType<typeof setTimeout> | undefined;
/** Stop the beat: the plan stays and waits for a yes. */
export function stopBeat(): void {
  if (beatTimer) clearTimeout(beatTimer);
  beatTimer = undefined;
  if (sayBeat.peek() !== null) sayBeat.value = null;
}
/** Whether everything on screen may run by itself: every step only opens or looks, all of it was heard, nothing is left to say or pick. */
function mayBeat(): boolean {
  const all = sayPlans.peek();
  return sayFinal.peek() && all.length > 0 && !lost && !sayChoices.peek().length && !sayCheck.peek()
    && all.every((p) => p.calm === true && p.gate === "run" && !missingOf(p).length);
}
function startBeat(): void {
  stopBeat();
  if (!mayBeat()) return;
  sayBeat.value = now() + BEAT_MS;
  beatTimer = setTimeout(() => {
    const due = sayBeat.peek() !== null && mayBeat() && !sayVoice.peek().words;
    stopBeat();
    if (due && sayOpen.peek()) confirmSayIt();
  }, BEAT_MS);
}

/** Things that have to be looked up by name before the plan can be confirmed (which note, which task). */
async function lookUp(): Promise<void> {
  const mine = turn;
  if (!deps.lookUp) return;
  for (const p of sayPlans.peek().slice(sayAt.peek())) {
    const action = p.args.action, need = p.kind === "action" ? p.fields?.find((s) => s.field?.kind === "thing" && !s.choices.length) : undefined;
    if (!action || !need?.field || found[`${action}/${need.field.key}`]) continue;
    const list = await deps.lookUp(action, need.field.key).catch(() => null);
    if (mine !== turn || !sayOpen.peek()) return;
    if (!list?.length) continue;
    found[`${action}/${need.field.key}`] = list;
    const c: SayCatalog = { ...catalog(), found: { ...found } };
    cat = c;
    // A question on screen, a running step and what ran already stay as they are.
    if (sayCheck.peek() || sayBusy.peek()) continue;
    sayPlans.value = sayPlans.peek().map((x, i) => (i < sayAt.peek() || x.args.action !== action ? x : withSlot(x, need.key, x.args[need.key] || option(list, x.args.want ?? "") || "", c)));
    if (sayPlan.peek()?.args.action === action) tellPlan();
  }
}
/** Counts what was said, so an answer that comes late is for nothing newer. */
let turn = 0;

// ---------------------------------------------------------------- a yes

const kept: { said: string; ran: SayRan[] } = { said: "", ran: [] };
/**
 * A yes to what is on screen, said or pressed. Runs the step, opens the bar's form or the Agent's box for it, or puts the question for
 * one that asks first; it never answers that question. Returns the sentence of what went ahead, or null when nothing did.
 */
export function confirmSayIt(): string | null {
  const p = sayPlan.peek();
  if (!sayOpen.peek() || !p || !sayFinal.peek() || sayBusy.peek() || sayCheck.peek()) return null;
  stopBeat();
  if (sayChoices.peek().length) { tell("Say which one first, or press it."); return null; }
  const need = missingOf(p)[0];
  if (need && !p.form) { tell(askFor(p) ?? "Something is missing."); return null; }
  const step = stepOf(p, catalog());
  if (!step) return null;
  if (step.kind === "review") {
    const check = checkOf(p, catalog());
    if (check) {
      checkAt = now();
      sayNote.value = null;
      sayCheck.value = check;
      deps.announce(`Check first. ${check.title}. ${check.lines.map((l) => `${l.label}: ${l.value}`).join(". ")}. ${check.risk.why} Nothing has happened yet. Press ${check.risk.yes} to go ahead.`);
      return null;
    }
  }
  return go(p, step, false);
}
let checkAt = 0;
/** The press on the question's own button: the only thing that runs a step that asks first. */
export function pressCheck(): string | null {
  const check = sayCheck.peek(), p = sayPlan.peek();
  if (!check || !p || !sayOpen.peek() || sayBusy.peek() || now() - checkAt < CHECK_LEAST_MS) return null;
  sayCheck.value = null;
  return go(p, check.step, true);
}
/** Back from the question to the plan; nothing ran. */
export function leaveCheck(): void {
  if (!sayCheck.peek()) return;
  sayCheck.value = null;
  tell("Nothing happened. Change it, or cancel.");
}

/** Run one step of what is on screen, then go on to the next one, which is asked about by itself when it has to be. */
function go(p: SayPlan, step: SayStep, asked: boolean): string {
  const said = sentence(p), all = sayPlans.peek(), at = sayAt.peek();
  const leaves = step.kind === "review" || step.kind === "draft";
  if (at === 0) { kept.said = ""; kept.ran = []; }
  if (all.length === 1 || leaves) {
    closeSayIt();
    const ran = deps.run(step, asked);
    const rest = all.length - at - 1;
    deps.announce((step.kind === "review" ? `${said}: opened in the command bar.` : step.kind === "draft" ? "Put in the Agent's message box. Nothing was sent." : `${said}.`) + (rest > 0 ? ` The steps after it did not run.` : ""));
    if (ran) void ran.then((list) => keepDone(said, list), () => {});
    return said;
  }
  const mine = turn;
  sayBusy.value = true;
  void Promise.resolve(deps.run(step, asked)).catch(() => null).then((list) => {
    // What ran is kept for Undo whatever became of the bar meanwhile.
    if (list?.length) { kept.said = kept.said ? `${kept.said}, then ${said}` : said; kept.ran.push(...list); keepDone(kept.said, [...kept.ran]); }
    if (mine !== turn || !sayOpen.peek()) return;
    sayBusy.value = false;
    const waits = list?.some((r) => typeof r.reverse === "string" && r.reverse.startsWith("it waits for your approval"));
    if (!list || waits) {
      tell(waits ? `${said} is waiting for your approval, so the steps after it did not run.` : `${said} did not go through, so the steps after it did not run.`);
      sayPlans.value = sayPlans.peek().slice(0, at + 1);
      sayFinal.value = false;
      return;
    }
    if (at + 1 >= all.length) { closeSayIt(`Done: ${kept.said}.`); return; }
    sayAt.value = at + 1;
    // The person has said yes to the whole list: the next step runs too, and stops by itself where it must ask.
    confirmSayIt();
  });
  return said;
}

// ---------------------------------------------------------------- Undo for 10 minutes

let doneTimer: ReturnType<typeof setTimeout> | undefined;
function clearDone(): void {
  if (doneTimer) clearTimeout(doneTimer);
  doneTimer = undefined;
  sayDone.value = null;
}

/** Keep what a confirmed plan ran, for ten minutes, and say what Undo can take back. */
function keepDone(said: string, ran: readonly SayRan[] | null): void {
  if (!labSayIt.peek() || !ran?.length) return;
  const at = now();
  if (doneTimer) clearTimeout(doneTimer);
  sayClock.value = at;
  sayDone.value = { at, said, ran };
  doneTimer = setTimeout(() => { sayClock.value = now(); clearDone(); }, SAYIT_UNDO_MS);
  const offer = sayUndo.peek();
  if (offer?.ok) deps.announce(`Undo is kept for 10 minutes: ${sayUndoWords(offer)}. Say “undo that” in the bar, or use Undo what I said.${offer.cant.length ? ` ${offer.cant.join(". ")}.` : ""}`);
  else if (offer) deps.announce(`${offer.why}.`);
}

/** Undo can run now: a record within its ten minutes, with at least one reverse, and no Undo already running. */
export function sayUndoReady(): boolean {
  return labSayIt.peek() && !sayUndoBusy.peek() && !!sayUndoOffer(sayDone.peek(), now())?.ok;
}

/**
 * The person's Undo (the Done line's button, the command bar or "undo that"): take back what the last spoken plan did, the last
 * step first, and stop at the first that can't go. Once only: the record is used up when Undo starts. Returns whether all of what
 * could be undone was.
 */
export async function undoSayIt(): Promise<boolean> {
  if (!sayUndoReady() || !deps.undo) return false;
  const offer = sayUndoOffer(sayDone.peek(), now());
  if (!offer?.ok) return false;
  sayUndoBusy.value = true;
  clearDone();
  const words = sayUndoWords(offer);
  try {
    for (const r of offer.reverses) {
      if (!labSayIt.peek()) return false;
      const why = await deps.undo(r);
      if (why) {
        tell(`${why}${/[.!?]$/.test(why) ? "" : "."} Undo stopped there.`);
        return false;
      }
    }
    tell(`Undone: ${words}.${offer.cant.length ? ` ${offer.cant.join(". ")}.` : ""}`);
    return true;
  } finally {
    sayUndoBusy.value = false;
  }
}

/** Say a result aloud, and on the bar when it is open. */
function tell(line: string): void {
  if (sayOpen.peek()) sayNote.value = line;
  deps.announce(line);
}

/** The link broker saw a `voice.session` state (or its provider left: `undefined`). */
export function followSayVoice(link: string, appId: string, data: unknown): void {
  if (link !== "voice.session" || appId !== VOICE_ID || !sayOpen.peek()) return;
  const s = data === undefined ? null : parseVoiceSession(data);
  if (!s) { sayVoice.value = SAY_VOICE_OFF; return; }
  if (s.hearing) stopBeat();
  const listening = s.phase === "listening" && !s.muted && s.face !== "muted";
  const prev = sayVoice.peek();
  const error = s.phase === "error" ? (s.error?.message || s.text || "Voice could not hear that.") : null;
  if (listening) {
    armed = true;
    if (!prev.listening) sayNote.value = null;
  }
  sayVoice.value = { phase: s.phase, listening, words: listening ? s.interim : prev.words, engine: s.engine ?? prev.engine, error, ...(s.error?.steps?.length ? { steps: s.error.steps } : {}), working: s.phase === "thinking" && armed };
  if (listening && s.interim && s.interim !== prev.words) {
    // Live: the plan forms as the words come and cannot be confirmed until they are final. Words that may yet be "do it" or
    // "cancel" leave a final plan where it is, so it can still be confirmed by voice.
    stopBeat();
    if (sayFinal.peek() && (mayAnswer(s.interim) || mayBeUndo(normalize(s.interim)))) return;
    // While a question, a choice or a missing part is up, or a step runs, live words only show; the final ones are read as the answer.
    if (sayCheck.peek() || sayBusy.peek() || sayAt.peek() > 0 || (sayFinal.peek() && (sayChoices.peek().length || (sayPlan.peek() && (needsMore() || mayChange(s.interim)))))) return;
    sayWords.value = s.interim;
    sayHelp.value = false;
    const live = readSay(s.interim, catalog());
    if (live.plans.length) { sayAt.value = 0; sayPlans.value = live.plans; sayChoices.value = []; }
    sayFinal.value = false;
    return;
  }
  const done = s.heard && armed && (s.phase === "ready" || s.phase === "thinking" || s.phase === "answering");
  const key = `${s.n}:${s.heard}`;
  if (!done || key === taken) return;
  taken = key;
  armed = false;
  untracked(() => takeFinal(s.heard));
}

const needsMore = (): boolean => { const p = sayPlan.peek(); return !!p && !p.form && missingOf(p).length > 0; };
/** Live words that begin like a change to the plan ("make it …", "no, …"). */
const mayChange = (t: string): boolean => /^\s*(no\b|make\b|change\b|set the\b|i meant\b)/i.test(t);

function takeFinal(heard: string): void {
  stopBeat();
  const again = () => { if (sayOpen.peek()) listen(); };
  const answer = answerOf(heard);
  // A step is running: only "cancel" is heard, and it stops what comes after.
  if (sayBusy.peek()) { if (answer === "cancel") closeSayIt("Stopped. The steps after this one do not run."); else again(); return; }
  // The question is up: no words are a yes to it, however they are put.
  if (sayCheck.peek()) {
    if (answer === "cancel") { closeSayIt("Cancelled. Nothing more ran."); return; }
    if (/^(go )?back$|^change it$/.test(normalize(heard))) leaveCheck();
    else tell(`Mini does not take a spoken yes for this. Press “${sayCheck.peek()?.risk.yes}”, or say “cancel”.`);
    again();
    return;
  }
  if (isUndoWords(normalize(heard))) {
    sayWords.value = heard;
    clearPlan();
    if (sayUndoReady()) void undoSayIt().then(again);
    else {
      const offer = sayUndoOffer(sayDone.peek(), now());
      tell(offer && !offer.ok ? `${offer.why}.` : "There is nothing to undo: Mini keeps what a spoken command did for 10 minutes.");
      again();
    }
    return;
  }
  if (answer === "cancel") { closeSayIt("Cancelled. Nothing ran."); return; }
  if (asksHelp(heard)) { sayWords.value = heard; showHelp(); deps.announce("Here are some things you can say."); again(); return; }
  const choices = sayChoices.peek();
  if (choices.length) {
    const at = pickSaid(heard, choices);
    if (at !== null) { pickChoice(at); again(); return; }
    if (answer) { tell("Say which one: “the first one” or “the second one”."); again(); return; }
  }
  if (answer === "confirm" && sayPlan.peek() && sayFinal.peek()) { confirmSayIt(); if (sayCheck.peek() || (!sayBusy.peek() && sayOpen.peek())) again(); return; }
  const over = startsOver(heard);
  const p = sayFinal.peek() ? sayPlan.peek() : null;
  if (p && over === null && !answer) {
    const c = catalog();
    const changed = changeSaid(heard, p, c) ?? (needsMore() ? answerMissing(withoutYes(heard), p, c) : null);
    if (changed) { sayNote.value = null; setPlan(changed); tellPlan(); again(); return; }
    if (needsMore()) { tell(askFor(p) ?? ""); again(); return; }
  }
  if (answer) { tell("There is nothing to do yet. Say a command first."); again(); return; }
  newCommand(over || heard);
  // Listen on for "do it", "cancel" or a better command; Voice's own idle stop ends a session nobody talks to.
  again();
}

function newCommand(words: string): void {
  turn++;
  clearPlan();
  sayHelp.value = false;
  sayWords.value = words;
  showPlans(words);
  sayFinal.value = sayPlans.peek().length > 0;
  sayNote.value = !sayFinal.peek() ? "Mini did not find a command for that. Say it another way, or ask “what can I say”." : lost ? `Mini did not understand “${lost}”, so only the rest would run.` : null;
  if (sayFinal.peek()) settle();
  else deps.announce(sayNote.peek() ?? "");
}
/** Final words are on screen: look up what they name, say what was understood, and start the beat for a plain opening. */
function settle(): void {
  void lookUp();
  tellPlan();
  startBeat();
}
/** What to ask for next, in a sentence, or null. */
function askFor(p: SayPlan): string | null {
  const need = missingOf(p)[0];
  if (!need?.field || p.form) return null;
  if (need.value) return `Mini cannot use “${need.label}” for “${need.field.label}”. Say it another way.`;
  return need.field.kind === "day" ? `Which day? (${need.field.label})` : need.field.kind === "clock" ? `What time? (${need.field.label})` : `“${need.field.label}”: what should it be?`;
}
function tellPlan(): void {
  if (!sayFinal.peek()) return;
  const all = sayPlans.peek(), p = sayPlan.peek(), choices = sayChoices.peek();
  if (!p) return;
  if (choices.length) { deps.announce(`Which one? ${choices.map((c, i) => `${i + 1}: ${sentence(c)}`).join(". ")}.`); return; }
  const ask = askFor(p);
  const what = all.map(sentence).join(", then ");
  deps.announce(ask ? `Mini understood: ${what}. ${ask}` : mayBeat() ? `Mini understood: ${what}. It opens in a moment; say “cancel” to stop.` : `Mini understood: ${what}. Say “do it” or press ${enterWord()}.`);
}

/** Test hook. */
export function resetSayItForTests(): void {
  sayOpen.value = false;
  sayVoice.value = SAY_VOICE_OFF;
  clearPlan();
  sayBusy.value = false;
  sayHelp.value = false;
  lost = null;
  turn++;
  for (const k of Object.keys(found)) delete found[k];
  sayWords.value = "";
  sayNote.value = null;
  armed = false;
  taken = "";
  started = false;
  cat = null;
  clearDone();
  sayClock.value = 0;
  sayUndoBusy.value = false;
  deps = noDeps;
}

let wired = false;
/** Follow Voice's session through the link broker and the setting. Idempotent; called by state/islandWire.ts `wireIsland`. */
export function wireSayIt(broker: { onState: (link: string, appId: string, data: unknown) => void }): void {
  if (wired) return;
  wired = true;
  const prev = broker.onState;
  broker.onState = (link, appId, data) => { prev(link, appId, data); followSayVoice(link, appId, data); };
  effect(() => { if (!labSayIt.value) untracked(() => { closeSayIt(); clearDone(); }); });
}
