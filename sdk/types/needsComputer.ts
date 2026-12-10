// `needsComputer` (manifest, optional; CONTRACT § 2 "Needs a computer"): the app needs a large screen and a keyboard. One reading
// for every end: the build check (`checkManifest` in sdk/js/src/vite.ts) refuses anything but a boolean, and the shell reads it
// with `needsComputer`, which counts only an explicit `true`, so a malformed value never hides an app.

/** Does this manifest say the app needs a computer? Only `needsComputer: true` does; anything else, or nothing, does not. */
export function needsComputer(m: unknown): boolean {
  return !!m && typeof m === "object" && (m as { needsComputer?: unknown }).needsComputer === true;
}

/** What is wrong with a manifest's `needsComputer`, or null when it is left out or a boolean. */
export function needsComputerProblem(m: unknown): string | null {
  if (!m || typeof m !== "object" || !Object.hasOwn(m, "needsComputer")) return null;
  const v = (m as { needsComputer?: unknown }).needsComputer;
  return typeof v === "boolean" ? null : "needsComputer must be true or false";
}
