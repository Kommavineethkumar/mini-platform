// Words around the hand-off, after the original Mini's Voice.swift: a short acknowledgement while the agent works, a filter for what
// Mini itself just said (its voice through the speakers, heard by the microphone), and a filter for sounds that are not speech.

const FILLER = new Set(["hey", "hi", "mini", "ok", "okay", "so", "please", "um", "uh"]);
const OPENING = new Set(["open", "go", "navigate", "launch", "pull", "visit", "take", "bring"]);
const ASKING = new Set(["what", "which", "how", "when", "where", "who", "why", "is", "are", "do", "does", "did", "can", "could", "tell", "check", "find", "search", "look", "show", "summarize", "read"]);
const NON_SPEECH = new Set(["pfft", "psst", "shh", "hmm", "hm", "mm", "mhm", "uh", "um", "ah", "oh", "huh", "er", "erm", "cough", "coughs", "coughing", "ahem", "sneeze", "sneezes", "laugh", "laughs", "laughter", "sigh", "sighs", "breath", "breathing", "noise", "silence", "inaudible", "music"]);

export const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);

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
