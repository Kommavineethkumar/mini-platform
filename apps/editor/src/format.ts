// Format document (no imports). JSON only: nothing in the Editor's dependencies formats any other language, and a
// formatter such as prettier would outweigh the rest of the app. The text is laid out again from the person's own
// characters: every name, text value and number is copied as written (a long number, a repeated name and the order of
// names all survive, which JSON.parse and JSON.stringify would not keep), and only the white space between them changes.
// A file that is not JSON is never changed: the answer carries a reason in plain words and no text.
import type { Lang } from "./paths";

export type FormatResult = { ok: true; text: string; changed: boolean } | { ok: false; reason: string };

export const canFormat = (lang: Lang): boolean => lang === "json" || lang === "jsonc";

/** The largest result Format document makes (the Editor opens files up to 2 MB). */
export const FORMAT_MAX_CHARS = 8 * 1024 * 1024;

export const FORMAT_JSON_ONLY = "Format document works on JSON files only.";

export function formatText(text: string, lang: Lang): FormatResult {
  return canFormat(lang) ? formatJson(text) : { ok: false, reason: FORMAT_JSON_ONLY };
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const WORD = /[-+.\w]+/y;
const isSpace = (c: string) => c === " " || c === "\n" || c === "\r" || c === "\t";

/** The indent the file already uses (its first indented line): a tab, or up to eight spaces; two spaces when it has none. */
function indentOf(text: string): string {
  const m = /(?:^|\n)([ \t]+)\S/.exec(text);
  if (!m) return "  ";
  if (m[1].startsWith("\t")) return "\t";
  return " ".repeat(Math.min(8, m[1].length));
}

export function formatJson(source: string): FormatResult {
  const bom = source.startsWith("﻿") ? "﻿" : "";
  const text = bom ? source.slice(1) : source;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const unit = indentOf(text);
  const n = text.length;
  let i = 0;
  const lineAt = (at: number) => { let line = 1; for (let k = 0; k < at && k < n; k++) if (text[k] === "\n") line++; return line; };
  const fail = (at: number, what: string): FormatResult => ({ ok: false, reason: `Line ${lineAt(at)}: ${what}` });

  const out: string[] = [];
  // Deeply nested JSON grows with the square of its depth once indented: stop before the result is too large to hold.
  let size = 0;
  const push = (part: string) => { out.push(part); size += part.length; return size <= FORMAT_MAX_CHARS; };
  const tooLarge: FormatResult = { ok: false, reason: "Formatted, this file would be too large to edit here." };
  /** The open "{" and "[", innermost last. */
  const open: ("{" | "[")[] = [];
  const pad = () => eol + unit.repeat(open.length);
  // What may come next: a value; a name; a name or "}" (just after "{"); a value or "]" (just after "["); ":" after a
  // name; "," or the closer after a value; nothing more after the top value.
  let want: "value" | "name" | "nameOrEnd" | "valueOrEnd" | "colon" | "commaOrEnd" | "end" = "value";
  let lastComma = -1;

  for (;;) {
    while (i < n && isSpace(text[i])) i++;
    if (i >= n) break;
    const c = text[i];
    if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) return fail(i, "comments are not allowed in JSON.");
    if (want === "end") return fail(i, "there is more text after the end of the JSON.");

    if (c === "}" || c === "]") {
      const top = open[open.length - 1];
      if ((want === "name" || want === "value") && lastComma >= 0 && top) return fail(lastComma, "there is a comma with nothing after it.");
      if (want !== "commaOrEnd" && want !== "nameOrEnd" && want !== "valueOrEnd") return fail(i, `"${c}" is not expected here.`);
      if (!top) return fail(i, `"${c}" is not expected here.`);
      const closer = top === "{" ? "}" : "]";
      if (c !== closer) return fail(i, `"${c}" closes something that "${closer}" should close.`);
      open.pop();
      if (!push(want === "commaOrEnd" ? pad() + c : c)) return tooLarge;
      i++;
      want = open.length ? "commaOrEnd" : "end";
      continue;
    }
    if (c === ",") {
      if (want !== "commaOrEnd" || !open.length) return fail(i, '"," is not expected here.');
      lastComma = i;
      if (!push(`,${pad()}`)) return tooLarge;
      i++;
      want = open[open.length - 1] === "{" ? "name" : "value";
      continue;
    }
    if (c === ":") {
      if (want !== "colon") return fail(i, '":" is not expected here.');
      push(": ");
      i++;
      want = "value";
      continue;
    }
    if (want === "colon") return fail(i, "a colon is missing after the name.");
    if (want === "commaOrEnd") return fail(i, "a comma is missing before this.");

    const naming: boolean = want === "name" || want === "nameOrEnd";
    if (naming && c !== '"') return fail(i, "a name must be in double quotes.");
    const first: boolean = want === "nameOrEnd" || want === "valueOrEnd";

    // The line break before the first thing inside "{" or "[" is written with that thing, so "{}" and "[]" stay whole.
    const lead = first ? pad() : "";

    if (c === "{" || c === "[") {
      open.push(c);
      if (!push(lead + c)) return tooLarge;
      i++;
      want = c === "{" ? "nameOrEnd" : "valueOrEnd";
      continue;
    }

    let token: string;
    if (c === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= n) return fail(i, "a text value is missing its closing quote.");
        const d = text[j];
        if (d === '"') break;
        if (d === "\n" || d === "\r") return fail(i, "a text value is missing its closing quote.");
        if (d < " ") return fail(j, "a text value holds a character that must be written as an escape (such as \\t).");
        if (d === "\\") {
          const e = text[j + 1];
          if (e === "u") {
            if (!/^[0-9a-fA-F]{4}$/.test(text.slice(j + 2, j + 6))) return fail(j, `"${text.slice(j, j + 6).replace(/[\r\n"].*$/s, "")}" is not a JSON escape.`);
            j += 6;
            continue;
          }
          if (e === undefined || !'"\\/bfnrt'.includes(e)) return fail(j, e === undefined || e === "\n" || e === "\r" ? "a text value is missing its closing quote." : `"\\${e}" is not a JSON escape.`);
          j += 2;
          continue;
        }
        j++;
      }
      token = text.slice(i, j + 1);
    } else if (c === "-" || (c >= "0" && c <= "9")) {
      WORD.lastIndex = i;
      const word = WORD.exec(text)?.[0] ?? c;
      NUMBER.lastIndex = i;
      const num = NUMBER.exec(text)?.[0];
      if (num !== word) return fail(i, `"${word}" is not a JSON number.`);
      token = word;
    } else {
      WORD.lastIndex = i;
      const word = WORD.exec(text)?.[0];
      if (!word) return fail(i, `"${c}" is not expected here.`);
      if (word !== "true" && word !== "false" && word !== "null") return fail(i, `"${word}" is not a JSON value.`);
      token = word;
    }
    if (!push(lead + token)) return tooLarge;
    i += token.length;
    want = naming ? "colon" : open.length ? "commaOrEnd" : "end";
  }

  if (want === "value" && !open.length) return { ok: false, reason: "The file is empty." };
  if (want === "value" || want === "colon" || want === "name") return { ok: false, reason: "The file ends where a value should be." };
  if (open.length) return { ok: false, reason: 'The file ends before every "{" and "[" is closed.' };
  const tail = /\n[ \t]*$/.test(text) || text.endsWith("\r") ? eol : "";
  const formatted = bom + out.join("") + tail;
  return { ok: true, text: formatted, changed: formatted !== source };
}
