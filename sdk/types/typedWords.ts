// Words that were typed and not sent when the workspace they were typed in is gone (CONTRACT § 5, "Words not sent when a workspace
// is gone"). Someone can be taken out of a team while they write: Mini closes the team's apps, and the words would go with them.
// Just before that the shell asks each of those views once, shell → app `command typed.words {}`, and shows the words to the person,
// to copy. They are kept nowhere and sent to nobody. The SDK answers by itself for every app: what is in the text boxes the person
// typed in, and only that. Shared by the SDK, which answers, and the shell, which asks.

/** Shell → app: the words typed here that are still in their boxes. */
export const TYPED_WORDS = "typed.words";
/** The most text one view answers with. */
export const TYPED_WORDS_MAX = 20_000;

/** The app's answer read strictly: its words, or "" for none. */
export function parseTypedWords(v: unknown): string {
  const text = v && typeof v === "object" ? (v as { text?: unknown }).text : undefined;
  return typeof text === "string" ? text.slice(0, TYPED_WORDS_MAX).trim() : "";
}
