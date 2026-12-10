// "Copy as call" the other way round (Labs: `labs.copycall`, design hub frontier.html#copy-as-call: "paste a line into Mini
// and it performs it ... asking that one card"). A `mini call` line pasted into ⌘K is read here into the action it names and
// the values it gives, so the palette can open that action's own form with them filled in. Nothing here runs anything: the
// palette always shows its confirm step for a pasted line, even for an action the person could run without one, because the
// line came from outside Mini. Pure: no DOM, no store.
//
// Only one plain call is read: `mini call <action> ['<json>'] [--as-agent NAME] [--profile NAME] [--no-wait]`, quoted the way a POSIX shell
// quotes it. A line that chains commands, pipes or substitutes (`;`, `|`, `&`, `>`, `<`, a backquote or `$(`) is refused with a
// reason, so Mini never pretends to perform the rest of a script. Placeholders the copy side writes (`"<title>"`, `<count>`)
// read as unfilled, so a line copied from Mini and pasted back opens with those fields empty.
import { initialValues, type Field, type FormValues } from "../../state/schema";

/** A pasted line, read. `error` set: the line names a call but Mini cannot use it (said in plain words). */
export interface PastedCall {
  actionId: string;
  /** The input object the line gives (placeholders as null); empty when it gives none. */
  input: Record<string, unknown>;
  /** `--as-agent NAME`: the palette always runs as the person, and says so. */
  asAgent?: string;
  /** Options the palette does not use (`--no-wait` and anything unknown), shown so nothing is hidden. */
  ignored: string[];
  error?: string;
}

/** Characters a shell would treat as more than one plain command when they stand outside quotes. */
const SCRIPT_CHARS = /[;|&<>`]/;
const ACTION_ID = /^[\w.:@/+-]+$/;

/** Split `text` into words the way a POSIX shell would, for plain words and quotes. Null when quotes are left open. */
export function shellWords(text: string): { words: string[]; script: boolean } | null {
  const words: string[] = [];
  let cur = "";
  let has = false;
  let script = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) return null;
      cur += text.slice(i + 1, end);
      has = true;
      i = end;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < text.length && text[j] !== '"'; j++) {
        const d = text.charAt(j);
        if (d === "\\" && j + 1 < text.length && '"\\$`\n'.includes(text.charAt(j + 1))) { if (text[j + 1] !== "\n") cur += text[j + 1]; j++; continue; }
        if (d === "$" && text[j + 1] === "(") script = true;
        if (d === "`") script = true;
        cur += d;
      }
      if (j >= text.length) return null;
      has = true;
      i = j;
    } else if (c === "\\") {
      // A backslash before a newline joins the lines; before anything else it keeps that character as it is.
      if (i + 1 < text.length && text[i + 1] !== "\n") { cur += text[i + 1]; has = true; }
      i++;
    } else if (/\s/.test(c)) {
      if (has) { words.push(cur); cur = ""; has = false; }
    } else {
      if (SCRIPT_CHARS.test(c) || (c === "$" && text[i + 1] === "(")) script = true;
      cur += c;
      has = true;
    }
  }
  if (has) words.push(cur);
  return { words, script };
}

const PLACEHOLDER = /<[\w.|:-]{0,200}>/y;
/** A pasted line longer than this is not read as a call (the bar is typed into on every key). */
export const MAX_CALL_LINE = 16_384;

/** Parse JSON that may hold the copy side's bare placeholders (`<count>`, `<a|b>`), each read as null. */
export function parseLooseJson(text: string): unknown {
  let out = "";
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (inStr) {
      out += c;
      if (c === "\\") { out += text[i + 1] ?? ""; i++; }
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === "<") {
      // Looked for from here only, and no longer than a name: a long line of "<" is read once, not once per "<".
      PLACEHOLDER.lastIndex = i;
      const m = PLACEHOLDER.exec(text);
      if (m) { out += "null"; i += m[0].length - 1; continue; }
    }
    out += c;
  }
  return JSON.parse(out);
}

/** A value the copy side wrote as a placeholder: a string like "<title>" or "<a|b>". */
export const isPlaceholder = (v: unknown): boolean => typeof v === "string" && /^<[^<>]*>$/.test(v);

/**
 * Read `text` as a pasted `mini call` line. Null when it is not one (so the palette searches as usual); a `PastedCall` with
 * `error` when it is one Mini cannot use. A leading shell prompt (`$ ` or `% `) is allowed, since people copy it along.
 */
export function parseCallLine(text: string): PastedCall | null {
  const t = text.trim().replace(/^[$%]\s+/, "");
  if (!/^mini\s+call(\s|$)/.test(t)) return null;
  if (t.length > MAX_CALL_LINE) return { actionId: "", input: {}, ignored: [], error: "This line is too long for Mini to read as a mini call." };
  const split = shellWords(t);
  if (!split) return { actionId: "", input: {}, ignored: [], error: "This line has a quote that is never closed." };
  // Options may stand before the action as well as after it (the CLI reads them anywhere), so the action is the first word
  // that is neither an option nor an option's value, and the input is the next.
  const call: PastedCall = { actionId: "", input: {}, ignored: [] };
  const plain: string[] = [];
  const words = split.words.slice(2);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === undefined) continue;
    if (w === "--as-agent" || w.startsWith("--as-agent=")) {
      const name = w === "--as-agent" ? words[++i] : w.slice("--as-agent=".length);
      if (name) call.asAgent = name;
    } else if (w === "--profile" || w.startsWith("--profile=")) {
      // The CLI's `--profile NAME` takes a value, so the value is not the line's input. Here the call runs in this window's Mini.
      const name = w === "--profile" ? words[++i] : w.slice("--profile=".length);
      call.ignored.push(name ? `--profile ${name}` : "--profile");
    } else if (w.startsWith("--")) {
      call.ignored.push(w);
    } else {
      plain.push(w);
    }
  }
  const [actionId = "", json = null, ...more] = plain;
  call.actionId = actionId;
  if (split.script) return { actionId, input: {}, ignored: [], error: "This line does more than one thing. Mini performs only a single mini call line." };
  if (!actionId) return { ...call, error: "This line does not name an action." };
  if (!ACTION_ID.test(actionId)) return { ...call, error: "This line's action name is not one Mini can read." };
  if (json === "-") return { ...call, error: "This line reads its input from the terminal, which Mini cannot see. Put the JSON in the line instead." };
  if (more.length) return { ...call, error: "This line gives more than one input. A mini call takes one JSON object." };
  if (json !== null) {
    let v: unknown;
    try { v = parseLooseJson(json); } catch { return { ...call, error: "This line's input is not valid JSON." }; }
    if (!v || typeof v !== "object" || Array.isArray(v)) return { ...call, error: "This line's input is not a JSON object." };
    call.input = v as Record<string, unknown>;
  }
  return call;
}

/** The form values for `fields` from a pasted input: what the line gives, the form's own defaults for the rest. */
export function pastedValues(fields: readonly Field[], input: Record<string, unknown>): { values: FormValues; unfilled: string[]; left: string[] } {
  const values = initialValues([...fields]);
  const unfilled: string[] = [];
  const known = new Set(fields.map((f) => f.key));
  for (const f of fields) {
    if (!(f.key in input)) continue;
    const v = input[f.key];
    if (v === null || v === undefined || isPlaceholder(v)) { unfilled.push(f.key); if (f.type !== "boolean" && f.type !== "enum") values[f.key] = ""; continue; }
    if (f.type === "boolean") values[f.key] = v === true;
    else if (f.type === "json") values[f.key] = JSON.stringify(v);
    else if (f.type === "enum") { const s = String(v); if (f.options?.some((o) => o.value === s)) values[f.key] = s; else unfilled.push(f.key); }
    else values[f.key] = typeof v === "object" ? JSON.stringify(v) : String(v);
  }
  return { values, unfilled, left: Object.keys(input).filter((k) => !known.has(k)) };
}

/** A pasted line's row id is this prefix and the action id, so pasting another line makes a new row (and a fresh form). */
export const PASTED_ID = "pasted:call:";
export const isPastedRow = (id: string | undefined): boolean => !!id && id.startsWith(PASTED_ID);
/** The row of a pasted line Mini cannot use, and the group a pasted row leads in. */
export const PASTED_MISS_ID = "pasted:miss";
export const PASTED_GROUP_KEY = "pasted";
