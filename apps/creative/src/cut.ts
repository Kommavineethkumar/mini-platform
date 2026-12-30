// Text cut to a length that a field or an entry holds.
/** At most `max` long, as `length` counts, and never ending in half a character: the Portal refuses text with half an emoji in it. */
export const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
