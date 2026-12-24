// Knowing a line of a file again after the file changed: a short mark of how it read, never its words. The Editor looks for it when a
// task, a note or a chat leads back to a line, and Terminal makes one for the line an error names. Pure. Import it by its path.

/** Of a line only this much counts, so one very long line does not slow typing. */
const HASHED = 400;

/** A short hash (FNV-1a) of a line without the space around it, or undefined for one too short to tell from others. */
export function lineHash(text: string): string | undefined {
  const s = text.slice(0, HASHED).trim();
  if (s.length < 3) return undefined;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** The mark another app gave with a file and a line: only what `lineHash` makes. */
export const markIn = (v: unknown): string | undefined => (typeof v === "string" && /^[0-9a-z]{1,7}$/.test(v) ? v : undefined);
