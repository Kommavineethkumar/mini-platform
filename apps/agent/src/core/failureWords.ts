// Failures the host, the SDK or an app words for a program, said for a person. The step keeps the exact message (the
// model reads it, and the opened step shows it); a row, a notice or a report reads these words instead.

const KNOWN: readonly [RegExp, string][] = [
  [/^This view does not handle "[^"]*"\.?$/, "The app was not ready for this. It may still have been opening."],
];

/** The failure in plain words when it is one of the known ones, else the message as it came. Empty when there is none. */
export function plainFailure(error: string | undefined): string {
  const text = (error ?? "").trim();
  for (const [re, words] of KNOWN) if (re.test(text.replace(/^Error(?: \([a-z_]+\))?:\s*/i, ""))) return words;
  return text;
}
