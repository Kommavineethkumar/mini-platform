/** Index of the first word of the tail that fits in `max` characters (so words keep their index as the tail slides). */
export function tailStart(words: string[], max: number): number {
  let len = 0, i = words.length;
  while (i > 0) {
    const add = words[i - 1]!.length + (len ? 1 : 0);
    if (len + add > max && len > 0) break;
    len += add; i--;
  }
  return i;
}
