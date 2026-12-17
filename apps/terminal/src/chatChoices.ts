// The Chat view's answer buttons: finding the numbered question an agent CLI is asking on the terminal's current screen
// ("1. Yes / 2. No"), so the person can tap an answer. Pure (no DOM, no SDK), so it is unit-tested.
// The screen is whatever the CLI drew: every reader here treats odd text as "no question" and never throws.

export interface Choice {
  /** the digit to send */
  key: string;
  label: string;
  /** the CLI's pointer is on this one */
  selected: boolean;
}

/** How far up from the bottom a question may start and still count as the one being asked. */
const NEAR_END = 25;
const LABEL_MAX = 120;
const QUESTION_MAX = 200;

const OPTION = /^\s*(?:([❯>›▶])\s*)?(\d)[.)]\s+(.+)$/;
const BORDER_ONLY = /^[─│╭╮╰╯━═┃┌┐└┘├┤\s]*$/;
/** A key hint at the end of a label: `(esc)`, `(shift+tab)`. */
const KEY_HINT = /\s*\((?:esc|enter|return|tab|space|(?:shift|ctrl|alt|cmd|opt|option|meta)\+[^)\s]+)\)\s*$/i;

interface Run {
  /** index of the first and last line of the run */
  from: number;
  to: number;
  options: Choice[];
}

/** Take a line out of its box border: `│ 1. Yes │` → ` 1. Yes`. */
function unbox(line: string): string {
  return line.replace(/^\s*[│┃]/, "").replace(/[│┃]\s*$/, "").trimEnd();
}

function screenLines(screen: string): string[] {
  const lines = screen.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").split("\n").map(unbox);
  while (lines.length && lines[lines.length - 1]!.trim() === "") lines.pop(); // empty rows under the question do not count
  return lines;
}

const cap = (text: string, max: number): string => (text.length > max ? text.slice(0, max - 1) + "…" : text);
const tidyLabel = (text: string): string => cap(text.replace(/\s+/g, " ").trim().replace(KEY_HINT, "").trim(), LABEL_MAX);

/** The last run of options numbered 1, 2, 3… on the screen, or null. */
function lastRun(lines: string[]): Run | null {
  let last: Run | null = null;
  let run: Run | null = null;
  let labelCol = 0; // where the newest option's words start: a wrapped line under the last option must reach it
  let blanks = 0; // blank lines since the newest option
  let wrapped = false; // the newest option already has its one wrapped line
  let held: string | null = null; // a wrapped line kept back until the next option shows it sits inside the run

  const close = () => {
    if (run) last = run;
    run = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const m = OPTION.exec(line);
    if (m) {
      const option: Choice = { key: m[2]!, label: m[3]!, selected: m[1] !== undefined };
      if (run && Number(m[2]) === run.options.length + 1) {
        if (held !== null) run.options[run.options.length - 1]!.label += " " + held;
        run.options.push(option);
        run.to = i;
      } else {
        close();
        if (m[2] === "1") run = { from: i, to: i, options: [option] };
      }
      labelCol = line.length - m[3]!.length;
      blanks = 0;
      wrapped = false;
      held = null;
      continue;
    }
    if (!run) continue;
    if (line.trim() === "") {
      if (++blanks > 1) close();
    } else if (!wrapped && /^\s/.test(line) && !BORDER_ONLY.test(line)) {
      wrapped = true;
      // under the last option no next option proves it belongs: take it at once only when it lines up with the label
      if (blanks === 0 && line.length - line.trimStart().length >= labelCol) {
        run.options[run.options.length - 1]!.label += " " + line.trim();
        run.to = i;
      } else held = line.trim();
    } else close();
  }
  close();
  return last;
}

function find(screen: string): { lines: string[]; run: Run } | null {
  const lines = screenLines(typeof screen === "string" ? screen : "");
  const run = lastRun(lines);
  if (!run || run.options.length < 2 || run.options.length > 9) return null;
  if (run.from < lines.length - NEAR_END) return null;
  return { lines, run };
}

/** The numbered question on the screen → its options, in order. [] when no question is being asked. Never throws. */
export function parseChoices(screen: string): Choice[] {
  try {
    const found = find(screen);
    if (!found) return [];
    const options = found.run.options.map((o) => ({ ...o, label: tidyLabel(o.label) }));
    return options.every((o) => o.label) ? options : [];
  } catch {
    return [];
  }
}

/** The line that asks the question: the nearest line with words above the options, or null. Never throws. */
export function choiceQuestion(screen: string): string | null {
  try {
    const found = find(screen);
    if (!found) return null;
    for (let i = found.run.from - 1; i >= 0; i--) {
      const line = found.lines[i]!;
      if (line.trim() === "" || BORDER_ONLY.test(line)) continue;
      return cap(line.replace(/\s+/g, " ").trim(), QUESTION_MAX);
    }
    return null;
  } catch {
    return null;
  }
}
