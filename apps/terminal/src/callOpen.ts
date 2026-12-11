// Copy as call, from the Terminal's output into Mini's bar (Labs, core setting `labs.copycall`; design hub
// frontier.html#copy-as-call: "paste a line into Mini and it performs it ... a line someone sent you is shown, not run in the
// dark"). A `mini call` line often reaches a person in a terminal: a script or a README prints one, a teammate's line is in a
// log. With the lab on, selecting one such line in the Terminal offers "Open in Mini's bar" (the toolbar and the right-click
// menu). A press sends the line to the shell (`calls.open {line}`, ui/shell/src/frame/callOpen.ts), which puts it in ⌘K's bar
// as if pasted, so the palette's own path does the rest: the action's form with the line's values, and the confirm step whose
// own press is the only thing that runs it, as the person. Nothing here runs anything, and the shell takes the line only while
// this frame has the keyboard, so only a press here opens the bar.
//
// What is sent is never more than the one line: a prompt before it ("~ $ ", "% ") is left out, and a selection of several
// lines, or one that is not a plain `mini call` line as Mini writes it (bare and single-quoted words only, see callType.ts),
// offers nothing. Copied lines never carry secrets: a value in the line's JSON that reads as a secret, by its key or its shape,
// is sent as a placeholder (`"<token>"`), so the bar shows a field to fill in instead of the value.
//
// The shell tells this frame whether the lab is on (`labs.copycall {on}`, ui/shell/src/frame/callAgent.ts); until it does,
// nothing shows. Pure apart from the small lab store and its hook.
import { useEffect, useState } from "preact/hooks";
import { isSecretKey, looksSecret, shellWord } from "@mini/types/callLine";
import { MAX_CALL_LINE, plainCallLine } from "./callType";

/** The command the shell sends (the same name as `COPYCALL_COMMAND` in ui/shell/src/frame/callAgent.ts). */
export const COPYCALL_COMMAND = "labs.copycall";
/** The message the shell reads (the same type the Agent sends, `calls.open` in @mini/types). */
export const CALLS_OPEN = "calls.open";

let on = false;
const subs = new Set<(v: boolean) => void>();

/** Whether the shell said Copy as call is on. */
export const copyCallOn = (): boolean => on;

/** Set the lab's state (the shell's word; tests). */
export function setCopyCall(v: boolean): void {
  if (v === on) return;
  on = v;
  for (const f of subs) f(v);
}

/** Listen for the shell's word on the lab. Returns the unsubscribe. */
export function watchCopyCall(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== COPYCALL_COMMAND) return;
    setCopyCall((cmd.args as { on?: unknown } | undefined)?.on === true);
  });
}

/** The lab's state in a component, redrawn when the shell changes it. */
export function useCopyCall(): boolean {
  const [v, set] = useState(on);
  useEffect(() => {
    set(on);
    subs.add(set);
    return () => { subs.delete(set); };
  }, []);
  return v;
}

/** The line to open, and how many values in it were turned into placeholders because they read as secrets. */
export interface OpenLine { line: string; hidden: number }

/** A prompt's last mark before the command: `$`, `%`, `#`, `>` and the common fancy ones, then a space. */
const PROMPT = /^.*?[$%#>❯›»➜]\s+(?=mini call )/u;

/**
 * The `mini call` line in a Terminal selection, ready for the bar, or null when the selection is not one plain line. Blank
 * lines around it are fine; a second line of text is not. A prompt before the line is left out.
 */
export function callLineIn(selection: string): OpenLine | null {
  if (typeof selection !== "string" || selection.length > MAX_CALL_LINE + 256) return null;
  const lines = selection.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length !== 1) return null;
  let text = lines[0] ?? "";
  if (!text.startsWith("mini call ")) text = text.replace(PROMPT, "");
  const line = plainCallLine(text);
  return line ? hideSecrets(line) : null;
}

/** The words of a plain call line, unquoted (`'a'\''b'` reads as `a'b`). Only for lines `plainCallLine` passed. */
export function wordsOf(line: string): string[] {
  const words: string[] = [];
  let cur = "";
  let inWord = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      cur += line.slice(i + 1, end);
      inWord = true;
      i = end;
    } else if (c === "\\") {
      cur += line.charAt(i + 1);
      i++;
    } else if (/\s/.test(c)) {
      if (inWord) words.push(cur);
      cur = "";
      inWord = false;
    } else {
      cur += c;
      inWord = true;
    }
  }
  if (inWord) words.push(cur);
  return words;
}

/** Where the line's JSON input is among its words (after `mini call`, the CLI's options and the action), or -1. */
function inputAt(words: readonly string[]): number {
  let plain = 0;
  for (let i = 2; i < words.length; i++) {
    const w = words[i] ?? "";
    if (w === "--as-agent" || w === "--profile") { i++; continue; }
    if (w.startsWith("--")) continue;
    plain++;
    if (plain === 2) return i;
  }
  return -1;
}

/** `v` with each secret inside it turned into a placeholder, and how many. The same checks every copied line uses. */
function scrub(v: unknown, key: string | undefined, count: { n: number }): unknown {
  // A placeholder already (a line Mini copied) or an empty value hides nothing.
  if (v === null || v === "" || (typeof v === "string" && /^<[^<>]*>$/.test(v))) return v;
  if ((key !== undefined && isSecretKey(key)) || looksSecret(v)) { count.n++; return `<${key ?? "secret"}>`; }
  if (Array.isArray(v)) return v.map((x) => scrub(x, key, count));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, scrub(x, k, count)]));
  return v;
}

/**
 * The line with every value in its JSON that reads as a secret turned into a placeholder. A line with nothing to hide, or whose
 * input is not JSON Mini can read here, is kept exactly as selected (the bar says why it cannot use a line it cannot read).
 */
export function hideSecrets(line: string): OpenLine {
  const words = wordsOf(line);
  const at = inputAt(words);
  if (at < 0) return { line, hidden: 0 };
  let input: unknown;
  try { input = JSON.parse(words[at] ?? ""); } catch { return { line, hidden: 0 }; }
  if (!input || typeof input !== "object") return { line, hidden: 0 };
  const count = { n: 0 };
  const clean = scrub(input, undefined, count);
  if (!count.n) return { line, hidden: 0 };
  const out = words.map((w, i) => (i === at ? JSON.stringify(clean) : w));
  return { line: out.map(shellWord).join(" "), hidden: count.n };
}

/** What the Terminal says after a press: nothing when the bar simply opens, a line when values were left out. */
export function openedNote(o: OpenLine): string | null {
  if (!o.hidden) return null;
  return o.hidden === 1
    ? "One value looked like a secret, so Mini left it out of the line. Fill it in in the bar."
    : `${o.hidden} values looked like secrets, so Mini left them out of the line. Fill them in in the bar.`;
}

/**
 * Ask the shell to put the line in ⌘K's bar. True when the message went; the shell may still refuse quietly (the lab off, or
 * this frame without the keyboard). `target` is a seam for tests.
 */
export function openInBar(o: OpenLine, target: Pick<Window, "postMessage"> | null = typeof window !== "undefined" && window.parent !== window ? window.parent : null): boolean {
  if (!target || !plainCallLine(o.line)) return false;
  try {
    target.postMessage({ mini: 1, type: CALLS_OPEN, line: o.line }, "*");
    return true;
  } catch {
    return false;
  }
}
