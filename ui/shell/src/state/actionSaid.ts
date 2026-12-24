// What an app's action says about how it went: `message` in its answer. Every place that runs an action for the person (the
// command bar, the launcher, the menu bar) shows it in place of "<title>: done.".

const messageOf = (output: unknown): unknown => (output && typeof output === "object" ? (output as { message?: unknown }).message : undefined);

/** The app's own sentence, or null when it gave none. */
export function saidOf(output: unknown): string | null {
  const m = messageOf(output);
  return typeof m === "string" && m.trim() ? m : null;
}

/** An empty message: the app has shown it already (a dialog it opened, a message of its own), so nothing is said on top of it. */
export function shownAlready(output: unknown): boolean {
  const m = messageOf(output);
  return typeof m === "string" && !m.trim();
}
