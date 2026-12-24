// A short, stable name for a string: the id of a site, a post or a saved page. Not for secrets. Pure, no imports.

/** 64 bits as text: two FNV-1a runs with different seeds. The same words always give the same id, on every device. */
export function hash(s: string): string {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193) ^ (b >>> 13);
  }
  return (a >>> 0).toString(36).padStart(7, "0") + (b >>> 0).toString(36).padStart(7, "0");
}

/** The same for a long text, from its length, start and end: enough to notice that a post was edited, and cheap every hour. */
export const sampleHash = (s: string): string => hash(s.length <= 4000 ? s : `${s.length}\n${s.slice(0, 3000)}\n${s.slice(-1000)}`);
