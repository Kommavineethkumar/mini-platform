import type { Preview } from "./core";

/** Plain words for the preview header and lists. The raw kind stays in code; people read these. */
const KIND_WORDS: Record<Preview["kind"], string> = {
  text: "Text",
  markdown: "Markdown",
  code: "Code",
  json: "JSON",
  csv: "Table (CSV)",
  html: "Web page",
  image: "Image",
  pdf: "PDF",
  binary: "Other file",
  oversize: "Too large to preview",
};

export function kindWord(kind: Preview["kind"]): string {
  return KIND_WORDS[kind] ?? kind;
}

/** "1 item", "12 items". */
export function itemCount(n: number): string {
  return `${n} ${n === 1 ? "item" : "items"}`;
}

/** How a JSON object or array reads in the tree: "3 fields", "1 field", "12+ items". */
export function jsonKind(isArray: boolean, count: number, clipped: boolean): string {
  const noun = isArray ? (count === 1 && !clipped ? "item" : "items") : count === 1 && !clipped ? "field" : "fields";
  return `${count}${clipped ? "+" : ""} ${noun}`;
}
