// The Chat view of a pane running a coding agent (Claude Code and the like): turning the terminal's plain-text scrollback
// into chat items, and a composer message into what the pty should get. Pure (no DOM, no SDK), so it is unit-tested.
// The scrollback is whatever the CLI drew: every reader here treats odd text as "nothing to show" and never throws.

export type ChatKind = "user" | "assistant" | "tool" | "note";
export interface ChatItem {
  kind: ChatKind;
  text: string;
  /** tool only: its output lines (the ⎿ block), may be "" */
  detail: string;
}

/** Most items kept: older ones are dropped first. */
export const CHAT_MAX_ITEMS = 400;

const BOX_ONLY = /^[─│╭╮╰╯━═\s]*$/;
const SPINNER = /^[✻✽✶✳✢·*]\s*\S.*(…|esc to interrupt)/i;
const HINTS = ["? for shortcuts", "esc to interrupt", "ctrl+", "shift+tab", "bypass permissions", "auto-accept"];
const EXPAND_HINT = /\s*\((?:ctrl|shift)\+\S+ to [a-z ]+\)/gi;
const TOOL_HEAD = /^[A-Z][A-Za-z0-9_.-]*\(/;

function isHint(line: string): boolean {
  const low = line.toLowerCase();
  return HINTS.some((h) => low.includes(h));
}

/** Take a line out of its box border: `│ > text │` → `> text`. Lines without a border come back as they are. */
function unbox(line: string): string {
  const m = /^\s*│(.*?)│?\s*$/.exec(line);
  if (!m) return line;
  return (m[1] ?? "").replace(/^ /, "").trimEnd();
}

function leading(line: string): number {
  return line.length - line.trimStart().length;
}

function tidy(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").trimEnd();
}

/** Scrollback text of an agent CLI → chat items, oldest first. Never throws; unknown text becomes nothing or a note. */
export function parseTranscript(text: string): ChatItem[] {
  try {
    return parse(typeof text === "string" ? text : "");
  } catch {
    return [];
  }
}

function parse(text: string): ChatItem[] {
  const items: ChatItem[] = [];
  let cur: ChatItem | null = null;
  let inDetail = false; // appending to cur.detail rather than cur.text
  let detailIndent = 0;
  let blanks = 0; // blank lines seen since the last kept line: only kept when the item goes on

  const add = (line: string) => {
    if (!cur) return;
    const gap = blanks > 0 ? "\n" : "";
    blanks = 0;
    if (inDetail) cur.detail += (cur.detail ? "\n" + gap : "") + line;
    else cur.text += (cur.text ? "\n" + gap : "") + line;
  };
  const start = (kind: ChatKind, first: string) => {
    cur = { kind, text: first, detail: "" };
    items.push(cur);
    inDetail = false;
    blanks = 0;
  };
  const end = () => {
    cur = null;
    inDetail = false;
    blanks = 0;
  };

  for (const raw of text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").split("\n")) {
    const boxed = /^\s*│/.test(raw);
    if (BOX_ONLY.test(raw) && raw.trim() !== "") {
      end();
      continue;
    }
    const line = unbox(raw.trimEnd()).replace(EXPAND_HINT, "");
    if (line.trim() === "") {
      if (cur && !boxed) blanks++;
      continue;
    }
    const indent = leading(line);

    const out = /^\s*⎿\s*(.*)$/.exec(line);
    if (out) {
      const body = out[1] ?? "";
      detailIndent = line.length - body.length;
      const last: ChatItem | null = cur ?? null;
      if (last && (last as ChatItem).kind === "tool") {
        inDetail = true;
        if (body) add(body);
        else blanks = 0;
      } else if (body && !isHint(body)) {
        start("note", body);
      } else {
        end();
      }
      continue;
    }

    if (indent >= 2 && cur) {
      add(line.slice(inDetail || (cur as ChatItem).kind === "note" ? Math.min(indent, detailIndent || 2) : 2));
      continue;
    }

    if (indent === 0) {
      const user = /^[>❯](?: (.*))?$/.exec(line);
      if (user) {
        const body = (user[1] ?? "").trim();
        if (body) start("user", body);
        else end();
        continue;
      }
      const bot = /^[⏺●] ?(.*)$/.exec(line);
      if (bot && !SPINNER.test(line) && !isHint(line)) {
        const body = (bot[1] ?? "").trim();
        start(TOOL_HEAD.test(body) ? "tool" : "assistant", body);
        continue;
      }
    }
    // Anything else (shell prompt, banner, spinner, hints) is not part of the chat and ends the item before it.
    end();
  }

  const done: ChatItem[] = [];
  for (const it of items) {
    const t = tidy(it.text);
    if (t) done.push({ kind: it.kind, text: t, detail: tidy(it.detail) });
  }
  return done.length > CHAT_MAX_ITEMS ? done.slice(done.length - CHAT_MAX_ITEMS) : done;
}

/** What to send to the pty for a composer message: the text as a bracketed paste when multi-line, then Enter ("\r") as a SEPARATE second element so the CLI does not swallow it into the paste. Returns [] for blank text. */
export function composeInput(text: string): string[] {
  const clean = (typeof text === "string" ? text : "").replace(/\r\n?/g, "\n").trimEnd();
  if (clean.trim() === "") return [];
  return [clean.includes("\n") ? "\x1b[200~" + clean + "\x1b[201~" : clean, "\r"];
}
