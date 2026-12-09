// Say it, see it (Labs, labs.sayit), the runtime: the command bar's spoken mode. Opening it asks the Voice app to listen and to keep
// the words for the bar (`voice.sayit`, @mini/types/sayIt), follows Voice's published session (`voice.session`, through the link broker)
// to show the words as they come and the plan they make (sayIt.ts), and runs the plan's step only when the person confirms: "do it" said
// in a following turn, Return, or the button. A step that would reach someone, spend, delete, send data out or have the Agent send
// something is never run from here: confirming opens the bar's own review of it or puts the words in the Agent's message box.
// Speech is recognised by whatever Voice already uses; this file adds no network calls. With the switch off nothing here listens.
import { effect, signal, untracked } from "@preact/signals";
import { parseVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { SAYIT_COMMAND } from "@mini/types/sayIt";
import { labSayIt } from "./labSignals";
import { VOICE_ID } from "./island";
import { answerOf, mayAnswer, planFor, sentence, stepOf, withSlot, type SayCatalog, type SayPlan, type SayStep, type SlotKey } from "./sayIt";

/** What the bar shows of Voice right now. */
export interface SayVoice {
  phase: VoiceSessionState["phase"];
  listening: boolean;
  /** The live words (the browser's recogniser gives them as you speak; a recording gives them when you stop). */
  words: string;
  engine: VoiceSessionState["engine"];
  error: string | null;
}
export const SAY_VOICE_OFF: SayVoice = { phase: "off", listening: false, words: "", engine: null, error: null };

/** The bar is in its spoken mode. */
export const sayOpen = signal(false);
export const sayVoice = signal<SayVoice>(SAY_VOICE_OFF);
/** The plan on screen: from the live words while they come, from the final words once Voice has them. */
export const sayPlan = signal<SayPlan | null>(null);
/** The plan is from final words: it can be confirmed. */
export const sayFinal = signal(false);
/** The words the plan was read from. */
export const sayWords = signal("");
/** One line about what happened last (nothing matched, a step ran, Voice is missing). */
export const sayNote = signal<string | null>(null);

export interface SayDeps {
  catalog(): SayCatalog;
  /** Read what the catalog needs that comes later (the apps' actions); the plan on screen is read again once it has. */
  prepare?(): Promise<void>;
  /** Tell the Voice app's session frame a command. False when the Voice app (the one that knows `voice.sayit`) is not there. */
  tellVoice(name: string, args: Record<string, unknown>): boolean;
  run(step: SayStep): void;
  announce(text: string): void;
}
const noDeps: SayDeps = { catalog: () => ({ apps: [], panes: [], commands: [], actions: [], focus: false, agent: false }), tellVoice: () => false, run: () => {}, announce: () => {} };
let deps: SayDeps = noDeps;
/** The real side effects (frame/sayItRun.ts) or a test's. */
export function setSayDeps(d: SayDeps | null): void { deps = d ?? noDeps; }

let cat: SayCatalog | null = null;
const catalog = (): SayCatalog => (cat ??= deps.catalog());
/** Voice listened since the bar last took final words: only then are its `heard` words this bar's. */
let armed = false;
/** The last final words taken (`n:heard`), so a state published twice is read once. */
let taken = "";
/** The bar asked Voice to listen; it ends that session when it closes. */
let started = false;

const NO_VOICE = "Say it needs the Voice app. Install Voice from the Library, then try again.";

/** Ask Voice to listen for the bar: the bar takes the words first, then the session starts (or listens again). */
function listen(): boolean {
  if (!deps.tellVoice(SAYIT_COMMAND, { on: true })) return false;
  deps.tellVoice("voice.start", { source: "sayit" });
  started = true;
  return true;
}

/** Open the bar's spoken mode and start listening. False (with a note) when the lab is off or Voice cannot take it. */
export function openSayIt(): boolean {
  if (!labSayIt.peek()) return false;
  cat = null;
  sayPlan.value = null;
  sayFinal.value = false;
  sayWords.value = "";
  sayVoice.value = SAY_VOICE_OFF;
  armed = false;
  taken = "";
  sayOpen.value = true;
  void deps.prepare?.().then(() => {
    if (!sayOpen.peek()) return;
    cat = null;
    const words = sayWords.peek();
    const again = words ? readPlan(words) : null;
    if (again) sayPlan.value = again;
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
  sayNote.value = null;
  if (!listen()) sayNote.value = NO_VOICE;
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
  sayPlan.value = null;
  sayFinal.value = false;
  sayWords.value = "";
  sayVoice.value = SAY_VOICE_OFF;
  sayNote.value = null;
  if (said) deps.announce(said);
}

/** The person changed a part of the plan. */
export function changeSlot(key: SlotKey, value: string): void {
  const p = sayPlan.peek();
  if (!p || !sayOpen.peek()) return;
  sayPlan.value = withSlot(p, key, value, catalog());
}

/**
 * Do what the plan says: the step runs, or its review or draft opens. Only a plan from final words, and only while the bar is open.
 * Returns the sentence of what was confirmed, or null when there was nothing to confirm.
 */
export function confirmSayIt(): string | null {
  const p = sayPlan.peek();
  if (!sayOpen.peek() || !p || !sayFinal.peek()) return null;
  const step = stepOf(p, catalog());
  if (!step) return null;
  const said = sentence(p);
  closeSayIt();
  deps.run(step);
  deps.announce(step.kind === "review" ? `${said}: opened in the bar to review.` : step.kind === "draft" ? "Put in the Agent's message box. Nothing was sent." : `${said}.`);
  return said;
}

function readPlan(words: string): SayPlan | null {
  return planFor(words, catalog());
}

/** The link broker saw a `voice.session` state (or its provider left: `undefined`). */
export function followSayVoice(link: string, appId: string, data: unknown): void {
  if (link !== "voice.session" || appId !== VOICE_ID || !sayOpen.peek()) return;
  const s = data === undefined ? null : parseVoiceSession(data);
  if (!s) { sayVoice.value = SAY_VOICE_OFF; return; }
  const listening = s.phase === "listening" && !s.muted && s.face !== "muted";
  const prev = sayVoice.peek();
  const error = s.phase === "error" ? (s.error?.message || s.text || "Voice could not hear that.") : null;
  if (listening) {
    armed = true;
    if (!prev.listening) sayNote.value = null;
  }
  sayVoice.value = { phase: s.phase, listening, words: listening ? s.interim : prev.words, engine: s.engine ?? prev.engine, error };
  if (listening && s.interim && s.interim !== prev.words) {
    // Live: the plan forms as the words come and cannot be confirmed until they are final. Words that may yet be "do it" or
    // "cancel" leave a final plan where it is, so it can still be confirmed by voice.
    if (sayFinal.peek() && mayAnswer(s.interim)) return;
    sayWords.value = s.interim;
    const live = readPlan(s.interim);
    if (live) sayPlan.value = live;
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

function takeFinal(heard: string): void {
  const answer = answerOf(heard);
  if (answer === "confirm" && sayPlan.peek() && sayFinal.peek()) { confirmSayIt(); return; }
  if (answer === "cancel") { closeSayIt("Cancelled. Nothing ran."); return; }
  sayWords.value = heard;
  const plan = answer ? null : readPlan(heard);
  sayPlan.value = plan ?? (answer ? sayPlan.peek() : null);
  sayFinal.value = !!plan;
  sayNote.value = plan ? null : answer === "confirm" ? "There is nothing to do yet. Say a command first." : "Mini did not find a command for that. Try “open Notes” or “start a 25-minute focus block”.";
  if (plan) deps.announce(`Mini understood: ${sentence(plan)}. Say “do it” or press Return.`);
  // Listen on for "do it", "cancel" or a better command; Voice's own idle stop ends a session nobody talks to.
  if (sayOpen.peek()) listen();
}

/** Test hook. */
export function resetSayItForTests(): void {
  sayOpen.value = false;
  sayVoice.value = SAY_VOICE_OFF;
  sayPlan.value = null;
  sayFinal.value = false;
  sayWords.value = "";
  sayNote.value = null;
  armed = false;
  taken = "";
  started = false;
  cat = null;
  deps = noDeps;
}

let wired = false;
/** Follow Voice's session through the link broker and the lab's switch. Idempotent; called by state/islandWire.ts `wireIsland`. */
export function wireSayIt(broker: { onState: (link: string, appId: string, data: unknown) => void }): void {
  if (wired) return;
  wired = true;
  const prev = broker.onState;
  broker.onState = (link, appId, data) => { prev(link, appId, data); followSayVoice(link, appId, data); };
  effect(() => { if (!labSayIt.value) untracked(() => closeSayIt()); });
}
