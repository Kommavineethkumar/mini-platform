/** A short mark of a text (two 32-bit FNV-1a sums): the same words give the same one, and the words can't be read from it. */
export function markOf(text: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c ^ (a >>> 13), 0x01000193); }
  return `m${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
