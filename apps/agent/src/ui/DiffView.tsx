import type { LineComment } from "./changes";
// A unified diff, readable without colour: line numbers for both sides, hunk headers, and a spoken "added" / "removed"
// in front of every changed line. Takes a `StepDiff`, or only the new text (a new file, or a write with no diff yet).
import { Icon, IconButton, IconSwapButton, Pill } from "@mini/kit";
import type { JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { StepDiff } from "../core/types";
import { copyText } from "./copy";
import { digitsMasked, numbersMasked } from "../core/stain-number";
import { PathName } from "./PathName";
import { wordMarks } from "./wordDiff";

export type DiffRowKind = "hunk" | "add" | "del" | "ctx" | "meta";
export interface DiffRow {
  kind: DiffRowKind;
  text: string;
  oldNo?: number;
  newNo?: number;
}

/** What the view needs: a path, and either a unified diff or the text after the change. */
export type DiffInput = Pick<StepDiff, "path"> & Partial<Omit<StepDiff, "path">>;

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const lines = (text: string) => text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");

/** Rows of a unified diff. File headers are left out; a diff without hunk headers is numbered from line 1. */
export function parseUnified(unified: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldNo = 1;
  let newNo = 1;
  let oldLeft = 0;
  let newLeft = 0;
  let sawHunk = false;
  for (const line of lines(unified)) {
    const inHunk = oldLeft > 0 || newLeft > 0;
    const h = inHunk ? null : HUNK.exec(line);
    if (h) {
      oldNo = Number(h[1]);
      newNo = Number(h[3]);
      oldLeft = h[2] === undefined ? 1 : Number(h[2]);
      newLeft = h[4] === undefined ? 1 : Number(h[4]);
      sawHunk = true;
      rows.push({ kind: "hunk", text: line });
      continue;
    }
    if (!inHunk) {
      // Between hunks only headers are expected. A diff with no hunk headers at all is read line by line.
      if (/^(diff |index |--- |\+\+\+ |new file mode|deleted file mode|similarity index|rename (from|to) )/.test(line)) continue;
      if (sawHunk) {
        if (line.startsWith("\\")) rows.push({ kind: "meta", text: line.slice(1).trim() });
        continue;
      }
    }
    const mark = line[0];
    const text = line.slice(1);
    if (mark === "+") {
      rows.push({ kind: "add", text, newNo: newNo++ });
      newLeft--;
    } else if (mark === "-") {
      rows.push({ kind: "del", text, oldNo: oldNo++ });
      oldLeft--;
    } else if (mark === "\\") {
      rows.push({ kind: "meta", text: text.trim() });
    } else {
      rows.push({ kind: "ctx", text: mark === " " ? text : line, oldNo: oldNo++, newNo: newNo++ });
      oldLeft--;
      newLeft--;
    }
  }
  return rows;
}

const CONTEXT = 3;

/**
 * Round two hundred and twenty-one: a line of a unified diff as the request card copies it, a card or routing number in its
 * text masked in place (`digitsMasked`) after its `+`, `-` or space, so a line that is only a routing number is read as one.
 */
export function unifiedLineMasked(line: string): string {
  return /^[+\- ]/.test(line) ? `${line.charAt(0)}${digitsMasked(line.slice(1))}` : digitsMasked(line);
}

/**
 * Round two hundred and twenty-one: the rows as the request card shows them, every changed, context and note line with a
 * card or routing number's digits hidden in place (`digitsMasked`); hunk headers, kinds and line numbers as they are, so
 * the diff keeps its rows and its alignment. Only for what is shown: the diff the call writes is never read through this.
 */
export function rowsMasked(rows: readonly DiffRow[]): DiffRow[] {
  return rows.map((r) => (r.kind === "hunk" ? r : { ...r, text: digitsMasked(r.text) }));
}

/** Rows from the text before and after, when there is no unified diff: what both share at the ends is context. */
export function rowsFromText(before: string | undefined, after: string): DiffRow[] {
  const b = before ? lines(before) : [];
  const a = after === "" ? [] : lines(after);
  if (!b.length) return a.map((text, i) => ({ kind: "add" as const, text, newNo: i + 1 }));
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  if (head === a.length && head === b.length) return [];
  const rows: DiffRow[] = [];
  const from = Math.max(0, head - CONTEXT);
  const tailShown = Math.min(tail, CONTEXT);
  rows.push({ kind: "hunk", text: `@@ -${from + 1},${b.length - tail + tailShown - from} +${from + 1},${a.length - tail + tailShown - from} @@` });
  for (let i = from; i < head; i++) rows.push({ kind: "ctx", text: a[i]!, oldNo: i + 1, newNo: i + 1 });
  for (let i = head; i < b.length - tail; i++) rows.push({ kind: "del", text: b[i]!, oldNo: i + 1 });
  for (let i = head; i < a.length - tail; i++) rows.push({ kind: "add", text: a[i]!, newNo: i + 1 });
  for (let i = 0; i < tailShown; i++) rows.push({ kind: "ctx", text: a[a.length - tail + i]!, oldNo: b.length - tail + i + 1, newNo: a.length - tail + i + 1 });
  return rows;
}

export function diffRows(d: DiffInput): DiffRow[] {
  if (d.unified?.trim()) return parseUnified(d.unified);
  if (typeof d.afterText === "string") return rowsFromText(d.isNew ? undefined : d.beforeText, d.afterText);
  return [];
}

const ROW_STYLE: Record<DiffRowKind, JSX.CSSProperties> = {
  add: { background: "var(--ok-wash)", color: "var(--ok-ink)" },
  del: { background: "var(--danger-wash)", color: "var(--danger-ink)" },
  hunk: { background: "var(--wash)", color: "var(--muted)" },
  meta: { color: "var(--muted)", fontStyle: "italic" },
  ctx: { color: "var(--ink)" },
};
const SIGN: Record<DiffRowKind, string> = { add: "+", del: "−", hunk: "", meta: "", ctx: "" };
const SPOKEN: Record<DiffRowKind, string> = { add: "added ", del: "removed ", hunk: "", meta: "", ctx: "" };

const numCell: JSX.CSSProperties = { width: "1%", minWidth: 30, padding: "0 var(--sp-15)", textAlign: "right", color: "var(--muted)", userSelect: "none", whiteSpace: "nowrap", verticalAlign: "top", fontVariantNumeric: "tabular-nums", opacity: 0.8 };
const stat: JSX.CSSProperties = { fontFamily: "var(--mono)", fontSize: "var(--fs-meta)", fontVariantNumeric: "tabular-nums", fontWeight: "var(--fw-semibold)" };

export const DIFF_COLLAPSED_LINES = 24;

/** The line a hunk starts at in the file as it is now: the `+line` of `@@ -a,b +line,d @@`. */
export function hunkLine(header: string): number | undefined {
  const h = HUNK.exec(header);
  return h ? Math.max(1, Number(h[3])) : undefined;
}

const hunkOpen: JSX.CSSProperties = { border: 0, background: "transparent", color: "inherit", padding: "0 var(--sp-1)", marginLeft: "var(--sp-2)", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: "var(--sp-1)", font: "inherit", verticalAlign: "middle" };

/**
 * `onOpenInEditor` (given where there is a controller to open the Editor through) puts "Open in Editor" on the file
 * header and on every hunk header, which opens the file at that hunk's first line.
 *
 * `maskNumbers` (round two hundred and twenty-one; the Agent's request card, where the diff is what the call would write):
 * a card or routing number the shared rule finds (core/stain-number.ts) is masked wherever the view shows one, in the
 * lines (digits hidden in place, `rowsMasked`), the file's name and path, their titles and accessible names, and what Copy
 * copies, so the rows, their numbers and their alignment stay as they are. The path given to Open in Editor, the comment
 * excerpts, the hunk a Stage hunk names and the diff itself are unchanged. Round two hundred and twenty-four: also a step's
 * diff in the thread once it ran (parts.tsx `EditView`) and the Changes pane (ChangesPane.tsx).
 */
export function DiffView({ diff, collapsedLines = DIFF_COLLAPSED_LINES, defaultExpanded, onOpenInEditor, review, onComment, onStageHunk, hunkAction = "Stage hunk", maskNumbers, openFromHead = true }: { /** False where the row above the diff already opens the file. */ openFromHead?: boolean; hunkAction?: string; review?: { repo: string; patchHash: string }; onComment?: (comment: LineComment) => void; onStageHunk?: (header: string) => void; diff: DiffInput; collapsedLines?: number; defaultExpanded?: boolean; onOpenInEditor?: (path: string, line?: number) => void; maskNumbers?: boolean }) {
  type CommentDraft = Omit<LineComment, "text">;
  const [draft, showComment] = useState<CommentDraft>();
  const activeComment = useRef<CommentDraft>();
  const commentBox = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const [text, setText] = useState("");
  const [kept, setKept] = useState(false);
  const setComment = (next?: CommentDraft) => {
    activeComment.current = next;
    composing.current = false;
    showComment(next);
    setKept(false);
  };
  const startComment = (side: "old" | "new", line: number | undefined, excerpt: string) => {
    if (!review || line === undefined) return;
    const current = activeComment.current;
    if (current && current.path === diff.path && current.repo === review.repo && current.patchHash === review.patchHash &&
      (composing.current || commentBox.current?.value.trim())) {
      setKept(true);
      return;
    }
    setComment({ ...review, path: diff.path, side, line, excerpt });
    setText("");
  };
  const comment = draft && draft === activeComment.current && draft.path === diff.path &&
    draft.repo === review?.repo && draft.patchHash === review.patchHash ? draft : undefined;
  useLayoutEffect(() => () => { activeComment.current = undefined; }, [diff.path, review?.repo, review?.patchHash]);
  const [expanded, setExpanded] = useState(!!defaultExpanded);
  const canOpen = !!onOpenInEditor && !!diff.path;
  const rows = diffRows(diff);
  const textRows = maskNumbers ? rowsMasked(rows) : rows;
  const additions = typeof diff.additions === "number" ? diff.additions : rows.filter((r) => r.kind === "add").length;
  const deletions = typeof diff.deletions === "number" ? diff.deletions : rows.filter((r) => r.kind === "del").length;
  const long = rows.length > collapsedLines;
  const shown = long && !expanded ? textRows.slice(0, collapsedLines) : textRows;
  // The words that changed inside a changed line, marked on top of the line's own colour (./wordDiff.ts).
  const words = wordMarks(shown);
  const said = (t: string) => (maskNumbers ? numbersMasked(t) : t);
  const name = said(diff.title || diff.path || "Untitled");
  const path = diff.path ? said(diff.path) : diff.path;
  const rawCopy = diff.unified?.trim() ? diff.unified : diff.afterText ?? "";
  const copy = !maskNumbers ? rawCopy : rawCopy.split("\n").map(diff.unified?.trim() ? unifiedLineMasked : digitsMasked).join("\n");
  return (
    <div class="diff" role="group" aria-label={`Changes to ${name}: ${additions} added, ${deletions} removed`}
      style={{ border: "1px solid var(--hair)", borderRadius: "var(--r-md)", background: "var(--raised)", overflow: "hidden", minWidth: 0 }}>
      <div class="diff-head" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", padding: "5px var(--sp-15) 5px var(--sp-25)", borderBottom: rows.length ? "1px solid var(--hair)" : undefined, background: "var(--wash)", minWidth: 0 }}>
        <Icon name="file" size={14} color="var(--muted)" />
        <span class="diff-path" title={path} style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--mono)", fontSize: "var(--fs-meta)", color: "var(--ink)" }}>
          {name === path ? <PathName path={name} /> : name}{diff.title && diff.path && diff.title !== diff.path && <span style={{ color: "var(--muted)" }}> · {path}</span>}
        </span>
        {diff.complete === false && <Pill kind="warn">Partial diff</Pill>}
        {diff.isNew && <Pill kind="ok">New</Pill>}
        <span class="diff-add" style={{ ...stat, color: "var(--ok-ink)" }}><span aria-hidden="true">+{additions}</span><span class="visually-hidden">{additions} added</span></span>
        <span class="diff-del" style={{ ...stat, color: "var(--danger-ink)" }}><span aria-hidden="true">−{deletions}</span><span class="visually-hidden">{deletions} removed</span></span>
        {canOpen && openFromHead && <IconButton icon="code" size={14} label={`Open ${name} in Editor`} onClick={() => onOpenInEditor!(diff.path, rows.find((r) => r.kind === "add" || r.kind === "ctx")?.newNo)} />}
        {copy && <IconSwapButton icon="copy" activeIcon="check" label={diff.unified?.trim() ? "Copy diff" : "Copy new text"} activeLabel="Copied" size={14} onClick={() => copyText(copy)} />}
      </div>
      {rows.length === 0 ? (
        <div class="muted" style={{ padding: "var(--sp-2) var(--sp-25)", fontSize: "var(--fs-meta)" }}>{diff.complete === false ? "Partial diff: changes may exist beyond the displayed portion." : diff.isNew ? "An empty file." : "No changes to show."}</div>
      ) : (
        <div class="diff-scroll" role="region" tabIndex={0} aria-label={`Diff of ${name}`} style={{ overflowX: "auto", maxHeight: expanded ? "60vh" : undefined, overflowY: expanded ? "auto" : undefined }}>
          <table class="diff-table" style={{ borderCollapse: "collapse", width: "100%", fontFamily: "var(--mono)", fontSize: "var(--fs-meta)", lineHeight: "var(--lh)" }}>
            <thead class="visually-hidden">
              <tr><th scope="col">Old line</th><th scope="col">New line</th><th scope="col">Change</th></tr>
            </thead>
            <tbody>
              {shown.map((r, i) =>
                r.kind === "hunk" || r.kind === "meta" ? (
                  <tr key={i} class={`diff-row ${r.kind}`} style={ROW_STYLE[r.kind]}>
                    <td colSpan={3} style={{ padding: "1px var(--sp-25)", whiteSpace: "pre", textAlign: "left" /* not the line numbers' side: in a wide diff that is out of sight */ }}>
                      <span class="diff-hunk-bar"><span class="diff-hunk-text">{r.text}</span>
                      {r.kind === "hunk" && onStageHunk && <button type="button" class="diff-hunk-act" onClick={() => onStageHunk(r.text)}>{hunkAction}</button>}
                      {canOpen && r.kind === "hunk" && hunkLine(r.text) !== undefined && (
                        <button type="button" class="diff-hunk-open" style={hunkOpen} aria-label={`Open ${name} in Editor at line ${hunkLine(r.text)}`} title={`Open in Editor at line ${hunkLine(r.text)}`} onClick={() => onOpenInEditor!(diff.path, hunkLine(r.text))}>
                          <Icon name="code" size={12} />
                        </button>
                      )}</span>
                    </td>
                  </tr>
                ) : (
                  <tr key={i} class={`diff-row ${r.kind}`} style={ROW_STYLE[r.kind]}>
                    <td style={numCell}>{r.oldNo !== undefined && review && onComment ? <button type="button" class="diff-no" aria-label={`Comment on old line ${r.oldNo}`} onClick={() => startComment("old", r.oldNo, rows[i]?.text ?? r.text)}>{r.oldNo}</button> : r.oldNo ?? ""}</td>
                    <td style={numCell}>{r.newNo !== undefined && review && onComment ? <button type="button" class="diff-no" aria-label={`Comment on new line ${r.newNo}`} onClick={() => startComment("new", r.newNo, rows[i]?.text ?? r.text)}>{r.newNo}</button> : r.newNo ?? ""}</td>
                    <td style={{ padding: "0 var(--sp-25) 0 var(--sp-1)", whiteSpace: "pre" }}>
                      <span aria-hidden="true" style={{ display: "inline-block", width: "1.6ch", userSelect: "none", fontWeight: "var(--fw-semibold)" }}>{SIGN[r.kind]}</span>
                      {SPOKEN[r.kind] && <span class="visually-hidden">{SPOKEN[r.kind]}</span>}
                      {words.get(i)?.map((p, k) => (p.changed ? <mark key={k} class="diff-word">{p.text}</mark> : p.text)) ?? r.text}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {comment && onComment && <form class="diff-comment" onSubmit={(e) => {
        e.preventDefault();
        if (activeComment.current !== comment) return;
        const value = String(new FormData(e.currentTarget).get("line-comment") ?? "").trim();
        if (!value) return;
        setComment();
        onComment({ ...comment, text: value });
      }}>
        <textarea ref={commentBox} class="inp" aria-label="Line comment" name="line-comment" value={text} onInput={(e) => setText(e.currentTarget.value)}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
        {kept && <div class="muted" role="status">Finish or cancel this line comment before choosing a line.</div>}
        <button type="button" class="btn sm ghost" onClick={() => { if (activeComment.current === comment) setComment(); }}>Cancel</button>
        <button type="submit" class="btn sm primary" disabled={!text.trim()}>Add comment</button>
      </form>}
      {long && (
        <button type="button" class="lnk diff-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
          style={{ display: "block", width: "100%", textAlign: "left", padding: "5px var(--sp-25)", borderTop: "1px solid var(--hair)", fontSize: "var(--fs-meta)" }}>
          {expanded ? "Show less" : `Show all ${rows.length} lines`}
        </button>
      )}
    </div>
  );
}
