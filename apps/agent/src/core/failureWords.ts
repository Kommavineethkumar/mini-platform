// Failures the host, the SDK or an app words for a program, said for a person. The step keeps the exact message (the
// model reads it, and the opened step shows it); a row, a notice or a report reads these words instead.

const KNOWN: readonly [RegExp, string][] = [
  [/^This view does not handle "[^"]*"\.?$/, "The app was not ready for this. It may still have been opening."],
  // The host's check of a call's input: which field is missing is the model's to put right.
  [/^[\w-]+(?:\.[\w-]+)+ needs [\w-]+(?:\.[\w-]+)*\.?$/, "The agent asked for this without everything it needs."],
  // … or which one it does not know, or has in another form.
  [/^[\w-]+(?:\.[\w-]+)+ (?:does not take \S+|expects an object as input\.?)$/, "The agent asked for this in a way the app does not understand."],
  [/^[\w.-]+ must be an? (?:string|number|integer|boolean|array|object)\.?$/, "The agent asked for this in a way the app does not understand."],
  [/^Tool arguments do not match the tool schema\.?$/, "The agent asked for this in a way the app does not understand."],
  [/^No installed app provides [\w-]+(?:\.[\w-]+)+ here\.?$/, "No app here can do this."],
  [/^[\w-]+(?:\.[\w-]+)+ took longer than \d+ s\.?$/, "This took too long."],
  // The loop's note to the model about a call it could not read (core/loop.ts).
  [/^Tool arguments were truncated or were not valid JSON\./, "What the agent asked for did not come through whole."],
];

/** The failure in plain words when it is one of the known ones, else the message as it came. Empty when there is none. */
export function plainFailure(error: string | undefined): string {
  const text = (error ?? "").trim();
  for (const [re, words] of KNOWN) if (re.test(text.replace(/^Error(?: \([a-z_]+\))?:\s*/i, ""))) return words;
  return text;
}
