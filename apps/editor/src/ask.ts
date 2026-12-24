// "Ask Agent" for a selection: Explain, Review or Fix (pure). The hand-off is Mini's `ask.agent` intent (CONTRACT § 3.8), the
// same shape Terminal and Reader send: a short prefilled prompt plus the code as an attachment the Agent shows as a chip.

export type AskKind = "explain" | "review" | "fix";

export const ASK_KINDS: { kind: AskKind; label: string; hint: string }[] = [
  { kind: "explain", label: "Explain", hint: "What this code does" },
  { kind: "review", label: "Review", hint: "Bugs, risks and improvements" },
  { kind: "fix", label: "Fix", hint: "Find what is wrong and correct it" },
];

export interface CodeSelection {
  path: string; startLine: number; endLine: number; code: string; /** Fence language tag, e.g. "ts". */ lang?: string;
  /** Run and fix (Labs, ./run): what to ask in place of the usual words, and what a command said about this place. */
  about?: { ask: string; said: { title: string; text: string } };
}

/** The most code handed over in one ask. The rest is cut and the prompt says so. */
export const MAX_ASK_CHARS = 40_000;

/** "line 12" or "lines 12–18". */
export const lineRange = (start: number, end: number): string => (start === end ? `line ${start}` : `lines ${start}–${end}`);
/** "src/a.ts:12" or "src/a.ts:12–18". */
export const locationOf = (s: Pick<CodeSelection, "path" | "startLine" | "endLine">): string => `${s.path}:${s.startLine}${s.endLine === s.startLine ? "" : `–${s.endLine}`}`;

/** The code in a fenced block. The fence is longer than any run of backticks inside, so the code cannot close it early. */
export function fenced(code: string, lang = ""): string {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${code.replace(/\n+$/, "")}\n${fence}`;
}

function instruction(kind: AskKind, s: CodeSelection): string {
  if (s.about) return s.about.ask;
  const where = `${lineRange(s.startLine, s.endLine)} of \`${s.path}\``;
  switch (kind) {
    case "explain": return `Explain ${where}: what the code does, step by step, and anything surprising about it.`;
    case "review": return `Review ${where}. Point out bugs, unsafe or unclear code and missed edge cases, most serious first, and say how to fix each. Do not change the file.`;
    case "fix": return `Fix the problems in ${where}. Say what was wrong, then make the smallest change to \`${s.path}\` that corrects it and leave the rest of the file as it is.`;
  }
}

const clip = (code: string): { code: string; cut: boolean } => (code.length > MAX_ASK_CHARS ? { code: code.slice(0, MAX_ASK_CHARS), cut: true } : { code, cut: false });

/** The whole request as one message: instruction, then the fenced code. Used where there are no attachments (`agent.ask.v1`). */
export function askPrompt(kind: AskKind, s: CodeSelection): string {
  const c = clip(s.code);
  return `${instruction(kind, s)}\n\n${s.about ? `${s.about.said.title}:\n${s.about.said.text}\n\n` : ""}${fenced(c.code, s.lang)}${c.cut ? `\n\n(The selection is longer; only its first ${MAX_ASK_CHARS.toLocaleString("en-US")} characters are shown.)` : ""}`;
}

/** The `ask.agent` intent: the instruction is prefilled (not sent), the fenced code rides along as a file attachment titled `path:start–end`. */
export function askIntent(kind: AskKind, s: CodeSelection) {
  const c = clip(s.code);
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: instruction(kind, s) + (c.cut ? ` (Only the first ${MAX_ASK_CHARS.toLocaleString("en-US")} characters of the selection are attached.)` : ""),
      attachments: [{ kind: "file", title: locationOf(s), text: fenced(c.code, s.lang) }, ...(s.about ? [{ kind: "file", ...s.about.said }] : [])],
    },
  };
}

/** What `EditorState` offers that this needs (so the function is tested without a view). */
export interface SelectionSource {
  doc: { lineAt(pos: number): { number: number; from: number; to: number }; sliceString(from: number, to: number): string };
  selection: { main: { from: number; to: number; empty: boolean } };
}

/**
 * The selected text with its line span; with nothing selected, the line the cursor is on. A selection that ends at the
 * very start of a line (a triple-click, Shift+Down) does not count that next line.
 */
export function selectionOf(state: SelectionSource, path: string, lang?: string): CodeSelection | null {
  const { from, to, empty } = state.selection.main;
  if (empty) {
    const l = state.doc.lineAt(from);
    const code = state.doc.sliceString(l.from, l.to);
    return code.trim() ? { path, startLine: l.number, endLine: l.number, code, ...(lang ? { lang } : {}) } : null;
  }
  const code = state.doc.sliceString(from, to);
  if (!code.trim()) return null;
  const first = state.doc.lineAt(from), last = state.doc.lineAt(to);
  const endLine = last.from === to && last.number > first.number ? last.number - 1 : last.number;
  return { path, startLine: first.number, endLine, code, ...(lang ? { lang } : {}) };
}
