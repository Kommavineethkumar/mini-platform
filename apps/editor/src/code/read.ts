// Code help (Labs, `labsCode`): a language program's answers, read with care into the Editor's own shapes (types.ts). Another
// program wrote them, so every field is checked, and what is not understood is left out. Pure.
import type { Completion, CompletionList, Diagnostic, FileChanges, Hover, Place, Pos, Range, Related, RenameResult, Severity, Signature, TextChange } from "./types";
import { absOfUri, type Folder, pathOfUri, uriOf } from "./uri";

export type Raw = Record<string, unknown>;
export const isRaw = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

export function readPos(v: unknown): Pos | null {
  if (!isRaw(v)) return null;
  const line = count(v.line), col = count(v.character);
  return line === null || col === null ? null : { line, col };
}
export function readRange(v: unknown): Range | null {
  if (!isRaw(v)) return null;
  const from = readPos(v.start), to = readPos(v.end);
  return from && to ? { from, to } : null;
}
export const writePos = (p: Pos): Raw => ({ line: p.line, character: p.col });
export const writeRange = (r: Range): Raw => ({ start: writePos(r.from), end: writePos(r.to) });

const SEVERITY: Record<number, Severity> = { 1: "error", 2: "warning", 3: "hint", 4: "hint" };
/** Places that belong to a mistake. Without a folder they are not read. */
function readRelated(folder: Folder | undefined, v: unknown): Related[] {
  return folder ? list(v).flatMap((x) => { const [place] = isRaw(x) ? readPlaces(folder, x.location) : [], message = isRaw(x) ? text(x.message)?.trim() : undefined; return place && message ? [{ place, message }] : []; }) : [];
}
/** rust-analyzer's words for the way back to a mistake, and for the way to it through a macro: neither is a place of its own. */
const BACK = ["original diagnostic", "Exact error occurred here"], MACRO = ["Error originated from macro call here", "Actual error occurred here"];
/**
 * rust-analyzer says each place that belongs to a mistake twice: with the mistake, and as a hint of its own whose only related place
 * points back. A mistake inside a macro's call is also a hint on the whole call. Where that points, or null for every other diagnostic.
 */
export function pointsBack(folder: Folder, v: unknown): Place | null {
  const [back, more] = isRaw(v) ? readRelated(folder, v.relatedInformation) : [];
  return back && !more && BACK.includes(back.message) ? back.place : null;
}
export function readDiagnostic(v: unknown, folder?: Folder): Diagnostic | null {
  if (!isRaw(v)) return null;
  const range = readRange(v.range), message = text(v.message);
  if (!range || !message) return null;
  const code = typeof v.code === "string" || typeof v.code === "number" ? String(v.code) : isRaw(v.code) && (typeof v.code.value === "string" || typeof v.code.value === "number") ? String(v.code.value) : undefined;
  const source = text(v.source), related = readRelated(folder, v.relatedInformation).filter((r) => r.message !== BACK[0] && !MACRO.includes(r.message));
  return {
    range, severity: SEVERITY[Number(v.severity)] ?? "error", message,
    ...(code !== undefined ? { code } : {}), ...(source ? { source } : {}), ...(list(v.tags).includes(1) ? { unused: true } : {}), ...(related.length ? { related } : {}),
  };
}

/** A place as TypeScript's own answers write it, counted from 1. */
const tsPos = (v: unknown): Pos | null => { const line = isRaw(v) ? count(v.line) : null, col = isRaw(v) ? count(v.offset) : null; return line && col ? { line: line - 1, col: col - 1 } : null; };
const tsBody = (v: unknown): unknown => (isRaw(v) && v.success !== false ? v.body : undefined);
/** Every mistake in one file, or null when that was not the answer. */
export function readTsMistakes(v: unknown): Diagnostic[] | null {
  const body = tsBody(v);
  if (!Array.isArray(body)) return null;
  return body.flatMap((d): Diagnostic[] => {
    const from = isRaw(d) ? tsPos(d.startLocation) : null, to = isRaw(d) ? tsPos(d.endLocation) : null, message = isRaw(d) ? text(d.message) : undefined;
    if (!isRaw(d) || !message) return [];
    const at = from ?? { line: 0, col: 0 };
    return [{ range: { from: at, to: to ?? at }, severity: d.category === "error" ? "error" : d.category === "warning" ? "warning" : "hint", message, ...(typeof d.code === "number" ? { code: String(d.code) } : {}), source: "typescript" }];
  });
}
/** The uses that give a value. Where the name is made or brought in is not one of them, though TypeScript counts it. */
export function readTsWrites(folder: Folder, v: unknown): Place[] {
  const body = tsBody(v);
  return list(isRaw(body) ? body.refs : null).flatMap((r): Place[] => {
    if (!isRaw(r) || r.isWriteAccess !== true || r.isDefinition === true || r.contextStart !== undefined) return [];
    const file = text(r.file), from = tsPos(r.start), to = tsPos(r.end);
    return file && from && to ? [{ path: pathOfUri(folder, uriOf(file)), abs: file, range: { from, to } }] : [];
  });
}
/** The places of `textDocument/documentHighlight` that are written to. */
export const readWritten = (v: unknown): Range[] => list(v).flatMap((h) => (isRaw(h) && h.kind === 3 ? readRange(h.range) ?? [] : []));

/** Documentation in any of the protocol's shapes: a string (Markdown), `{language, value}`, `{kind, value}`, or a list of them. */
export function readWords(v: unknown): Hover["parts"] {
  if (typeof v === "string") return v.trim() ? [{ kind: "markdown", text: v }] : [];
  if (Array.isArray(v)) return v.flatMap(readWords);
  if (!isRaw(v) || typeof v.value !== "string" || !v.value.trim()) return [];
  if (typeof v.language === "string") return [{ kind: "code", lang: v.language, text: v.value }];
  return [{ kind: v.kind === "plaintext" ? "text" : "markdown", text: v.value }];
}
/** Fenced code that comes before the first words is the thing's type: it becomes a part of its own, so it can stand first. */
export function readHover(v: unknown): Hover | null {
  if (!isRaw(v)) return null;
  const parts = readWords(v.contents).flatMap((part): Hover["parts"] => {
    if (part.kind !== "markdown") return [part];
    const out: Hover["parts"] = [];
    let rest = part.text;
    for (;;) {
      const m = /^\s*(`{3,})([^\n`]*)\n([\s\S]*?)\n?\1[ \t]*(?:\n|$)/.exec(rest);
      if (!m) break;
      if (m[3]?.trim()) out.push({ kind: "code", lang: (m[2] ?? "").trim(), text: m[3] });
      rest = rest.slice(m[0].length);
    }
    rest = rest.replace(/^\s*(?:-{3,}|\*{3,})[ \t]*(?:\n|$)/, "");
    if (rest.trim()) out.push({ kind: "markdown", text: rest });
    return out;
  });
  const range = readRange(v.range);
  return parts.length ? { parts, ...(range ? { range } : {}) } : null;
}

export function readPlaces(folder: Folder, v: unknown): Place[] {
  const seen = new Set<string>();
  return (Array.isArray(v) ? v : [v]).flatMap((x): Place[] => {
    if (!isRaw(x)) return [];
    const uri = text(x.targetUri) ?? text(x.uri), range = readRange(x.targetSelectionRange) ?? readRange(x.targetRange) ?? readRange(x.range);
    if (!uri || !range) return [];
    const key = `${uri} ${range.from.line}:${range.from.col}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ path: pathOfUri(folder, uri), abs: absOfUri(uri), range }];
  });
}

export function readChanges(v: unknown): TextChange[] {
  return list(v).flatMap((x) => { const range = isRaw(x) ? readRange(x.range) : null, words = isRaw(x) ? text(x.newText) : undefined; return range && words !== undefined ? [{ range, text: words }] : []; });
}
/** An edit across files. A new, moved or deleted file is not done here: it is named in `left`, and so is a file outside the folder. */
export function readWorkspaceEdit(folder: Folder, v: unknown): RenameResult {
  const files = new Map<string, TextChange[]>(), left = new Set<string>();
  const add = (uri: string | undefined, edits: unknown) => {
    const changes = readChanges(edits);
    if (!uri || !changes.length) return;
    const path = pathOfUri(folder, uri);
    if (path === null) left.add(absOfUri(uri)); else files.set(path, [...(files.get(path) ?? []), ...changes]);
  };
  if (isRaw(v)) {
    // Both can be given; the second is the one to use then.
    if (Array.isArray(v.documentChanges)) for (const d of v.documentChanges) {
      if (!isRaw(d)) continue;
      if (typeof d.kind === "string") { const uri = text(d.newUri) ?? text(d.uri); if (uri) left.add(pathOfUri(folder, uri) ?? absOfUri(uri)); }
      else if (isRaw(d.textDocument)) add(text(d.textDocument.uri), d.edits);
    }
    else if (isRaw(v.changes)) for (const [uri, edits] of Object.entries(v.changes)) add(uri, edits);
  }
  return { files: [...files].map(([path, changes]): FileChanges => ({ path, changes })), left: [...left] };
}

const KINDS: Record<number, string> = {
  1: "text", 2: "method", 3: "function", 4: "class", 5: "property", 6: "variable", 7: "class", 8: "interface", 9: "namespace", 10: "property", 11: "constant", 12: "constant", 13: "enum",
  14: "keyword", 15: "text", 16: "constant", 17: "text", 18: "variable", 19: "text", 20: "enum", 21: "constant", 22: "class", 23: "property", 24: "keyword", 25: "type",
};
/** The answer, and for each suggestion what the program needs to hear back to say more about it. */
/** `far`: how the program sorts names that are there in every file (servers.ts). */
export function readCompletions(v: unknown, raw: (item: Completion, from: Raw) => void, far?: RegExp): CompletionList {
  const items = isRaw(v) ? list(v.items) : list(v), shared = isRaw(v) && isRaw(v.itemDefaults) ? v.itemDefaults : {};
  const rows = items.flatMap((x) => (isRaw(x) && typeof x.label === "string" && x.label ? [x] : []));
  const order = [...new Set(rows.map((x) => text(x.sortText) ?? text(x.label) ?? ""))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const rank = new Map(order.map((key, i) => [key, i]));
  const rangeOf = (e: unknown): Range | null => (isRaw(e) ? readRange(e.range) ?? readRange(e.insert) ?? readRange(e) : null);
  return {
    incomplete: isRaw(v) && v.isIncomplete === true,
    items: rows.map((x): Completion => {
      const label = text(x.label) ?? "", edit = isRaw(x.textEdit) ? x.textEdit : null, more = isRaw(x.labelDetails) ? x.labelDetails : {};
      const range = rangeOf(edit) ?? rangeOf(shared.editRange), docs = readWords(isRaw(x.documentation) || typeof x.documentation !== "string" ? x.documentation : { kind: "markdown", value: x.documentation });
      const detail = [text(more.detail)?.trim(), text(more.description) ?? text(x.detail)].filter(Boolean).join(" ") || undefined, filter = text(x.filterText), also = readChanges(x.additionalTextEdits);
      const item: Completion = {
        label, kind: KINDS[Number(x.kind)] ?? "text", insert: (edit && text(edit.newText)) ?? text(x.textEditText) ?? text(x.insertText) ?? label,
        snippet: (x.insertTextFormat ?? shared.insertTextFormat) === 2, rank: rank.get(text(x.sortText) ?? label) ?? 0, preselect: x.preselect === true,
        deprecated: x.deprecated === true || list(x.tags).includes(1),
        ...(far?.test(text(x.sortText) ?? "") && x.kind !== 14 ? { far: true as const } : {}), ...(detail ? { detail } : {}), ...(filter && filter !== label ? { filter } : {}), ...(range ? { range } : {}), ...(docs.length ? { docs } : {}), ...(also.length ? { also } : {}),
      };
      raw(item, x.data === undefined && shared.data !== undefined ? { ...x, data: shared.data } : x);
      return item;
    }),
  };
}

export function readSignature(v: unknown): Signature | null {
  if (!isRaw(v)) return null;
  const all = list(v.signatures).filter(isRaw);
  if (!all.length) return null;
  const at = Math.min(count(v.activeSignature) ?? 0, all.length - 1), one = all[at];
  const label = one ? text(one.label) : undefined;
  if (!one || !label) return null;
  const index = count(one.activeParameter) ?? count(v.activeParameter) ?? 0, param = list(one.parameters)[index];
  let active: Signature["active"], docs: Hover["parts"] = [];
  if (isRaw(param)) {
    docs = readWords(param.documentation);
    const l = param.label;
    if (Array.isArray(l)) { const from = count(l[0]), to = count(l[1]); if (from !== null && to !== null && from < to && to <= label.length) active = { from, to }; }
    // A name alone: the one inside the brackets, not the same letters in the function's own name.
    else if (typeof l === "string" && l) { const from = label.indexOf(l, Math.max(0, label.indexOf("("))); if (from >= 0) active = { from, to: from + l.length }; }
  }
  if (!docs.length) docs = readWords(one.documentation);
  return { label, at: at + 1, of: all.length, ...(active ? { active } : {}), ...(docs.length ? { docs } : {}) };
}
