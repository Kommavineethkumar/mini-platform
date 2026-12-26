/** One line of a text, cut where it would fill the row. */
export const EXCERPT = (s: string, max: number): string => { const t = s.replace(/\s+/g, " ").trim(), c = [...t]; return c.length > max ? `${c.slice(0, max - 1).join("").trimEnd()}…` : t; };
