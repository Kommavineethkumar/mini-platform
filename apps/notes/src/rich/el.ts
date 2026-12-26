// A drawing (a formula, a diagram) as plain data: the page makes elements of it (RichViews.tsx) and a file writes it as text,
// so both show the same thing and nothing is ever set as HTML. Pure.
export interface El { t: string; a?: Record<string, string | number | undefined>; c?: (El | string)[] }

export const el = (t: string, a: El["a"] = {}, ...c: (El | string)[]): El => ({ t, a, c });

export const esc = (s: string): string => s.replace(/[&<>"']/g, (ch) => (ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : ch === '"' ? "&quot;" : "&#39;"));

/** The drawing as text for a page of its own. */
export function markup(n: El | string): string {
  if (typeof n === "string") return esc(n);
  const attrs = Object.entries(n.a ?? {}).map(([k, v]) => (v === undefined ? "" : ` ${k}="${esc(String(v))}"`)).join("");
  return `<${n.t}${attrs}>${(n.c ?? []).map(markup).join("")}</${n.t}>`;
}

/** Why something could not be drawn, as a sentence for the person who wrote it. */
export class CannotDraw extends Error {}
