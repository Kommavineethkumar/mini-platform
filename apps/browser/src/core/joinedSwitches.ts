// Labs switches that became one (Settings › Labs). The one switch has no value until a person moves it: until then each part is as they had
// set it, so whoever had only one of them on keeps just that one. Once it is moved, every part follows it. The shell shows it on while any
// part is on (ui/shell/src/state/labs.ts, `was`).
export const JOINED = {
  /** Reader extras: footnotes in the margin and pages, a shorter article, an article rewritten. */
  labsReaderExtras: ["labsTypeset", "labsZoom", "labsRewrite"],
  /** Check your website: page checks, and the calls a page makes. */
  labsSiteChecks: ["labsPageChecks", "labsPageCalls"],
} as const;
type Joined = keyof typeof JOINED;
export type JoinedPart = (typeof JOINED)[Joined][number];

/** Whether a part is on, from the raw settings as the host sends them. */
export function partOn(raw: Record<string, unknown> | undefined, part: JoinedPart): boolean {
  const one = (Object.keys(JOINED) as Joined[]).find((k) => (JOINED[k] as readonly string[]).includes(part));
  const moved = one && raw?.[one];
  return typeof moved === "boolean" ? moved : raw?.[part] === true;
}
/** Every part of the settings the views read, from its one switch. */
export function joinSwitches(raw: Record<string, unknown>, s: Record<JoinedPart, boolean>): void {
  for (const parts of Object.values(JOINED)) for (const part of parts) s[part] = partOn(raw, part);
}
