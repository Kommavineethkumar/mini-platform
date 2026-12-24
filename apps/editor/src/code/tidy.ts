// Code help (Labs, `labsCode`): what a program writes, made easier to read without changing what it says: a type without the
// words about how it got here, documentation with plain headings, and a repair's name. Pure.
import type { Hover } from "./types";

type Parts = Hover["parts"];

/** TypeScript's "(alias) …" and the "import x" line under it say only that the name was imported. */
export const tidyType = (text: string): string => text.replace(/^\(alias\) /gm, "").replace(/\n+import [^\n]*$/, "").replace(/^import [^\n]*\n/, "").trim() || text;

const TAGS: Record<string, string> = { param: "Takes", returns: "Gives back", return: "Gives back", example: "Example", throws: "Can fail with", deprecated: "Do not use this any more", see: "See also", default: "When left out", since: "Since" };
const FENCE = /^\s*(`{3,}|~{3,})/;
/** "*@param* `order` — The order" and its like, as headings and lists of the Editor's own Markdown. */
export function tidyDocs(text: string): string {
  const out: string[] = [];
  let last = "", fence = "";
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const mark = FENCE.exec(line)?.[1];
    if (mark) { if (!fence) fence = mark; else if (mark.startsWith(fence)) fence = ""; }
    const m = fence || mark ? null : /^\*@(\w+)\*[ \t]*(?:`([^`\n]+)`)?[ \t]*(?:[—–-][ \t]*)?(.*)$/.exec(line);
    if (!m) { out.push(line); return; }
    const [, tag = "", name, rest = ""] = m, head = TAGS[tag] ?? `${tag.charAt(0).toUpperCase()}${tag.slice(1).replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)}`;
    while (out.at(-1) === "") out.pop();
    if (tag !== last) out.push(...(out.length ? [""] : []), `#### ${head}`, "");
    else if (tag !== "param") out.push("");
    last = tag;
    // What a name is can also begin on the next line.
    out.push(tag === "param" ? `- ${name ? `\`${name}\`` : ""}${name && (rest || lines[i + 1]?.trim()) ? ": " : ""}${rest}` : `${name ? `\`${name}\` ` : ""}${rest}`.trimEnd());
  });
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
export const tidyParts = (parts: Parts): Parts => parts.map((p) => (p.kind === "code" ? { ...p, text: tidyType(p.text) } : p.kind === "markdown" ? { ...p, text: tidyDocs(p.text) } : p));

/** The program knows nothing about this name but that it is there. */
export const saysNothing = (hover: Hover): boolean => hover.parts.every((p) => p.kind === "code" && /(?:^|[\s:>])(?:any|unknown|Unknown|\{unknown\})$/.test(p.text.trim()));

/** The type alone, for the end of a suggestion's row: "Order[]" from "const orders: Order[]", "(order: Order): number" from a function. */
export function shortType(detail: string, label: string): string | null {
  const line = tidyType(detail.replace(/^(?:Auto import|Add import|Update import)[^\n]*\n/, "")).split(/\n\n/)[0]?.replace(/\s+/g, " ") ?? "", name = label.replace(/\?$/, "");
  for (let at = line.indexOf(name); at >= 0; at = line.indexOf(name, at + 1)) {
    const rest = line.slice(at + name.length);
    if (/[\p{L}\p{N}_$]/u.test(line[at - 1] ?? "") || !/^\??(?:: |\(|<)/.test(rest)) continue;
    return rest.replace(/^\??: /, "").replace(/^\?/, "");
  }
  return null;
}

/** A repair for every place of its kind at once. */
export const isAll = (title: string): boolean => /^\w+ all\b/i.test(title);
type Name = [pattern: RegExp, words: (...parts: string[]) => string];
const NAMES: Name[] = [
  [/^Change spelling to '(.+)'$/, (a) => `Change to ${a}`],
  [/^Remove unused declaration for: '(.+)'$/, (a) => `Remove ${a}`],
  [/^Remove import from '(.+)'$/, (a) => `Remove the import from "${a}"`],
  [/^Add import from ["'](.+)["']$/, (a) => `Add the missing import from "${a}"`],
  [/^Update import from ["'](.+)["']$/, (a) => `Add it to the import from "${a}"`],
  [/^Prefix '(.+)' with an underscore$/, (a) => `Rename to _${a}`],
  [/^if this is intentional, prefix it with an underscore: (.+)$/, (a) => `Rename to ${a}`],
  [/^Add missing 'await'$/, () => "Add await"],
];
/** Plain words where the repair is known, otherwise the program's own. */
export function fixName(title: string): string {
  const t = title.replaceAll("`", "").trim();
  for (const [pattern, words] of NAMES) { const m = pattern.exec(t); if (m) return words(...m.slice(1)); }
  return t.charAt(0).toUpperCase() + t.slice(1);
}
