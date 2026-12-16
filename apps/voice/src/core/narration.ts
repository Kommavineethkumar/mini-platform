// Words around the hand-off, after the original Mini's Voice.swift: a short acknowledgement while the agent works, a filter for what
// Mini itself just said (its voice through the speakers, heard by the microphone), and a filter for sounds that are not speech.

const FILLER = new Set(["hey", "hi", "mini", "ok", "okay", "so", "please", "um", "uh"]);
const OPENING = new Set(["open", "go", "navigate", "launch", "pull", "visit", "take", "bring"]);
const ASKING = new Set(["what", "which", "how", "when", "where", "who", "why", "is", "are", "do", "does", "did", "can", "could", "tell", "check", "find", "search", "look", "show", "summarize", "read"]);
const NON_SPEECH = new Set(["pfft", "psst", "shh", "hmm", "hm", "mm", "mhm", "uh", "um", "ah", "oh", "huh", "er", "erm", "cough", "coughs", "coughing", "ahem", "sneeze", "sneezes", "laugh", "laughs", "laughter", "sigh", "sighs", "breath", "breathing", "noise", "silence", "inaudible", "music"]);

export const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** One short line to say while the agent works, or null when there is nothing worth saying ("thanks", "never mind"). */
export function acknowledgement(transcript: string): string | null {
  const words = wordsOf(transcript);
  const first = words.find((w) => !FILLER.has(w));
  if (!first) return null;
  const phrase = ` ${words.join(" ")} `;
  if (OPENING.has(first) || [" you open ", " please open ", " to open ", " open up "].some((p) => phrase.includes(p))) return "Opening that now.";
  if (words.length < 4) return null;
  return ASKING.has(first) ? "Let me check." : "On it.";
}

/** Only sounds, no words: a cough, "hmm", "[music]". Nothing to hand to the agent. */
export const isNonSpeech = (transcript: string): boolean => { const w = wordsOf(transcript); return w.length === 0 || w.every((x) => NON_SPEECH.has(x)); };

const starts = (words: string[], prefix: string[]) => prefix.length > 0 && words.length >= prefix.length && prefix.every((p, i) => words[i] === p);
const containsRun = (run: string[], words: string[]) => {
  if (!run.length || words.length < run.length) return false;
  for (let i = 0; i + run.length <= words.length; i++) if (run.every((r, j) => words[i + j] === r)) return true;
  return false;
};

/** What Mini said, and when. `fromApp`: words another app had it say (`voice.speak.v1`, a presenter's `say`), not its own reply. */
export interface Spoken { text: string; at: number; fromApp?: true }
/** What Mini said this long ago still counts as an echo (ms). */
export const ECHO_WINDOW_MS = 15_000;

/**
 * True when `transcript` is what Mini itself said moments ago: the whole reply, its first words cut off mid-reply, or a run lifted out of
 * a longer answer. Matching is by whole words, never by characters inside a word, so a person saying one word of a long reply is heard.
 */
export function echoesSpoken(transcript: string, spoken: readonly Spoken[], now: number): boolean {
  const heard = wordsOf(transcript);
  if (!heard.length) return false;
  return spoken.some((e) => {
    if (now - e.at >= ECHO_WINDOW_MS) return false;
    const said = wordsOf(e.text);
    if (!said.length) return false;
    if (starts(said, heard) || starts(heard, said)) return true;
    return said.length >= 12 && heard.length >= 3 && containsRun(heard, said);
  });
}

// ---------------------------------------------------------------- per-step narration (VOI-04, Labs "Narrate each step")
// While the Agent works on what was said, Voice already asks it how the run stands (`agent.run.get.v1`). With per-step narration on it
// asks for the run's card too (apps/agent/src/core/run-card.ts: the plan's step titles and which one is current, never what a step
// read or wrote, and no words at all for a run that may not share), and says the current step's title when it changes. Short and
// rate-limited, so it never chatters: at most one line every STEP_GAP_MS, never over a line still being spoken, at most STEP_MAX_LINES
// a run, each cut to STEP_LINE_MAX characters.

/** The least time between two step lines (ms). */
export const STEP_GAP_MS = 4000;
/** The most step lines one run says. */
export const STEP_MAX_LINES = 6;
/** The longest step line, in characters. */
export const STEP_LINE_MAX = 60;

/** One spoken line from a step title: plain characters, one line, cut at a word, ending as a sentence. "" when there are no words. */
export function stepLine(raw: unknown, max = STEP_LINE_MAX): string {
  if (typeof raw !== "string") return "";
  let out = "";
  for (const ch of raw) {
    const c = ch.codePointAt(0) ?? 0;
    out += c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff ? " " : ch;
  }
  let t = out.replace(/\s+/g, " ").trim();
  if (!wordsOf(t).length) return "";
  if (t.length > max) {
    const cut = t.slice(0, max);
    const at = cut.lastIndexOf(" ");
    t = `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.…-]+$/, "")}…`;
  }
  return /[.!?…]$/.test(t) ? t : `${t}.`;
}

/** The current step of a run's card (as `agent.run.get.v1 {card: true}` returns it), or null: no plan, no current step, or private. */
export function currentStep(card: unknown): { key: string; title: string } | null {
  if (!card || typeof card !== "object") return null;
  const c = card as { steps?: unknown; current?: unknown; private?: unknown };
  if (c.private === true || !Array.isArray(c.steps) || typeof c.current !== "number" || !Number.isInteger(c.current)) return null;
  const step = c.steps[c.current] as { title?: unknown } | undefined;
  const title = typeof step?.title === "string" ? step.title : "";
  return title.trim() ? { key: `${c.current}:${title}`, title } : null;
}

/** Decides, poll by poll, which step of one run to say. A new one is made for each run. */
export class StepNarration {
  private said = new Set<string>();
  private lines = 0;
  private lastAt = -Infinity;

  /** The line to say now for this card, or null. `busy`: Mini is still saying something (the step is tried again at the next poll). */
  next(card: unknown, now: number, busy: boolean): string | null {
    const step = currentStep(card);
    if (!step || this.said.has(step.key) || this.lines >= STEP_MAX_LINES) return null;
    if (busy || now - this.lastAt < STEP_GAP_MS) return null;
    const line = stepLine(step.title);
    this.said.add(step.key);
    if (!line) return null;
    this.lines++;
    this.lastAt = now;
    return line;
  }
}
