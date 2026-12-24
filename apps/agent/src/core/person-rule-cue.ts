// Whether a message sounds like a rule for good ("From now on, never book before 10"). It only decides whether the chat offers
// to keep it; nothing is kept without the person's press. Small, so that the chat does not load the reader for it.

/** The rule in such a message, without the words that only say it is one. */
export const ruleIn = (message: string): string => {
  const t = message.replace(/\s+/g, " ").trim().replace(/^(?:(?:please|mini|from now on|in future|going forward|remember(?: to| that you should|:)?)\s*,?\s+)+/i, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** A whole short message that says how things should always go, and nothing that ties it to now or to this chat. */
export function soundsLikeRule(message: string): boolean {
  const t = message.replace(/\s+/g, " ").trim();
  if (!t || t.length > 160 || /[?\n]/.test(message.trim()) || /`|https?:/.test(t)) return false;
  // Fewer questions is not something a rule can give.
  if (/^(?:please\s+)?never\s?mind\b/i.test(t) || /\b(?:don'?t|do not|never|stop) (?:ever )?ask(?:ing)? me\b|^always (?:allow|approve|accept)\b/i.test(t)) return false;
  if (/\b(?:this|that|these|today|tonight|tomorrow|now|yet|the above|here|it)\b/i.test(t.replace(/\bfrom now on\b/gi, ""))) return false;
  return /^(?:please,?\s+|mini,?\s+|remember(?: to| that you should|:)?\s+)?(?:from now on\b|in future\b|going forward\b|never\b|always\b|(?:don'?t|do not) ever\b|no (?:meetings|calls|e-?mails|messages)\b|(?:always )?ask me (?:first )?before\b)/i.test(t);
}
