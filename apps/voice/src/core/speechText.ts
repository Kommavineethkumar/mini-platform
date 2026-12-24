// Make text fit for a speech synthesiser: strip markup, keep it short, split it into pieces browsers will not cut off.

/** About three quarters of a minute of speech: what is read out of an answer the person also has in front of them. */
export const READ_OUT_MAX = 700;

/** Plain spoken text from markdown-ish input. */
export function toSpeakable(input: string, maxChars = 1200): string {
  let t = input
    .replace(/```[\s\S]*?```/g, " (code omitted) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " link ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/[*_~>|]+/g, "")
    .replace(/\s*\n+\s*/g, ". ")
    .replace(/\.\s*\.(\s*\.)*/g, ".")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > maxChars) {
    const cut = t.slice(0, maxChars);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
    t = `${(end > maxChars * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "")).replace(/\.$/, "")}…`;
  }
  return t;
}

/** Pieces of at most `max` characters, cut at sentence ends where possible. Chrome stops long utterances after about 15 seconds. */
export function chunkSpeech(text: string, max = 200): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let at = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "), window.lastIndexOf("; "));
    if (at < max * 0.4) at = Math.max(window.lastIndexOf(", "), window.lastIndexOf(" "));
    if (at < 1) at = max - 1;
    out.push(rest.slice(0, at + 1).trim());
    rest = rest.slice(at + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** A guess at how long speaking takes, to end the "speaking" state if the engine never reports the end (headless browsers, missing voices). */
export const estimateSpeechMs = (text: string, rate: number) => Math.round((text.length / (14 * Math.max(0.5, rate))) * 1000) + 2500;
