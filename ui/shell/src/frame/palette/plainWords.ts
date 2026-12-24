// Small wording helpers for the palette's rows and its detail side. Pure.

/** Words written with code marks (`like this`), without the marks: the palette shows them as plain text. */
export const plainWords = (text: string): string => text.replace(/`([^`\n]+)`/g, "$1");

/** How much text a copied entry holds: "1,204 characters", and for several lines "48 lines · 1,204 characters". */
export function sizeWords(text: string): string {
  const n = text.length, lines = text.replace(/\n+$/, "").split("\n").length;
  const chars = `${n.toLocaleString("en-US")} character${n === 1 ? "" : "s"}`;
  return lines > 1 ? `${lines.toLocaleString("en-US")} lines · ${chars}` : chars;
}

/** What a copied entry is, for the detail side's title: the text itself is right under it. */
export function clipName(text: string): string {
  const t = text.trim();
  if (!t) return "Copied blank space";
  if (!/\s/.test(t) && /^https?:\/\//i.test(t)) return "Copied link";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return "Copied email address";
  return "Copied text";
}

/** An address without its scheme and closing slash, for a row's title. */
export const shortAddress = (url: string): string => url.replace(/^https?:\/\//i, "").replace(/\/$/, "");

/** A copy that lines up only in the mono face: code (brackets, statement ends, indented lines) or one unbroken token. */
export const readsAsCode = (text: string): boolean => !/\s/.test(text.trim()) || /[{};]\s*$|=>|<\/|^(?: {2,}|\t+)\S/m.test(text);
