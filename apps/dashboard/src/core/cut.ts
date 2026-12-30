/** The first `max` characters of a text, never with half of an emoji at the end: Mini stores no text that has one. */
export const cut = (s: string, max: number): string => (s.length <= max ? s : s.slice(0, max).replace(/[\ud800-\udbff]$/, ""));
