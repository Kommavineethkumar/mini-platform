// Where a script declares a name, so a helper of Mini's (kit.ts, blocks.ts) is added when the script calls it and never clashes
// with one of the script's own. Names like `board`, `month` and `chart` are ones an app also uses for its variables, its object
// keys and its methods, often inside one function while another calls the helper. A second declaration beside the script's own
// would stop the whole script, a missing helper fails one call: when the script cannot be read with certainty, any declaration
// of the name anywhere counts as one that is in the way.
// Pure: no DOM, no Preact.

/**
 * `script` with the insides of strings, template text, comments and regular expressions blanked: same length, same line breaks,
 * quotes kept, and the code in a template's `${…}` kept.
 */
export function codeOnly(script: string): string {
  const out = script.split("");
  const blank = (from: number, to: number) => {
    for (let i = from; i < to && i < out.length; i++) if (out[i] !== "\n") out[i] = " ";
  };
  /** Open `${` of template text: how many `{` are open inside each. */
  const holes: number[] = [];
  let last = "";
  let word = "";
  const n = script.length;
  /** Template text from `i` to its closing quote or its next `${`; returns the offset after it. */
  const template = (i: number): number => {
    let j = i;
    while (j < n && script[j] !== "`" && !(script[j] === "$" && script[j + 1] === "{")) j += script[j] === "\\" ? 2 : 1;
    blank(i, j);
    if (script[j] === "$") {
      out[j] = " ";
      out[j + 1] = " ";
      holes.push(0);
      last = "{";
      return j + 2;
    }
    last = "`";
    return j + 1;
  };
  for (let i = 0; i < n; ) {
    const c = script[i] ?? "";
    if (c === "/" && (script[i + 1] === "/" || script[i + 1] === "*")) {
      const found = script[i + 1] === "/" ? script.indexOf("\n", i) : script.indexOf("*/", i + 2);
      const end = found < 0 ? n : script[i + 1] === "/" ? found : found + 2;
      blank(i, end);
      i = end;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && script[j] !== c && script[j] !== "\n") j += script[j] === "\\" ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
      last = c;
      word = "";
      continue;
    }
    if (c === "`") {
      i = template(i + 1);
      word = "";
      continue;
    }
    // A slash starts a regular expression where a value may start.
    if (c === "/" && (last === "" || "(,=:[!&|?{};+-*%<>~^".includes(last) || /^(?:return|typeof|case|in|of|delete|void|do|else)$/.test(word))) {
      let j = i + 1;
      let set = false;
      while (j < n && script[j] !== "\n" && (set || script[j] !== "/")) {
        if (script[j] === "\\") j++;
        else if (script[j] === "[") set = true;
        else if (script[j] === "]") set = false;
        j++;
      }
      blank(i + 1, j);
      out[i] = '"';
      if (script[j] === "/") out[j] = '"';
      i = j + 1;
      last = '"';
      word = "";
      continue;
    }
    if (holes.length > 0) {
      const at = holes.length - 1;
      if (c === "{") holes[at] = (holes[at] ?? 0) + 1;
      else if (c === "}") {
        if (holes[at] === 0) {
          holes.pop();
          out[i] = " ";
          i = template(i + 1);
          word = "";
          continue;
        }
        holes[at] = (holes[at] ?? 0) - 1;
      }
    }
    if (/[\w$]/.test(c)) {
      word = /[\w$]/.test(script[i - 1] ?? "") ? word + c : c;
      last = c;
    } else if (!/\s/.test(c)) {
      last = c;
      word = "";
    }
    i++;
  }
  return out.join("");
}

/** Bracket pairs of masked code by the offset of each opening one, or null when they do not match up. */
function pairs(code: string): Map<number, number> | null {
  const close: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const open: number[] = [];
  const out = new Map<number, number>();
  for (let i = 0; i < code.length; i++) {
    const c = code[i] ?? "";
    if (close[c]) open.push(i);
    else if (c === ")" || c === "]" || c === "}") {
      const at = open.pop();
      if (at === undefined || close[code[at] ?? ""] !== c) return null;
      out.set(at, i);
    }
  }
  return open.length === 0 ? out : null;
}

const DECLARED = (name: string) => new RegExp(`(?<![\\w$.])(function\\s*\\*?|const|let|var|class)\\s+${name}(?![\\w$])`, "g");
const UNPACKED = (name: string) => new RegExp(`(?<![\\w$.])(const|let|var)\\s*[{[][^=;]*(?<![\\w$.])${name}(?![\\w$])[^=;]*[}\\]]\\s*(?:=|of\\b)`, "g");
const IMPORTED = (name: string) => new RegExp(`(?<![\\w$.])import\\b[^;]*(?<![\\w$.])${name}(?![\\w$])[^;]*\\bfrom\\b`);

export interface ScriptNames {
  /** The script calls `name` somewhere none of its own declarations of that name reaches. */
  calls(name: string): boolean;
  /** The script declares `name` for all of itself, so a second declaration would clash or be hidden. */
  takes(name: string): boolean;
}

/** How `script` uses names. The work is done only for a name that stands in the script. */
export function namesIn(script: string): ScriptNames {
  let read: ScriptNames | undefined;
  const has = (name: string) => new RegExp(`(?<![\\w$])${name}(?![\\w$])`).test(script);
  const once = () => (read ??= readNames(script));
  return { calls: (name) => has(name) && once().calls(name), takes: (name) => has(name) && once().takes(name) };
}

function readNames(script: string): ScriptNames {
  const code = codeOnly(script);
  const match = pairs(code);
  const listed = listedNames(code);
  const all = code.length;

  /** The innermost pair of `kind` around `at`, as [open, close]. */
  const around = (at: number, kinds: string): [number, number] | null => {
    let best: [number, number] | null = null;
    for (const [open, close] of match ?? []) if (open < at && at < close && kinds.includes(code[open] ?? "") && (!best || open > best[0])) best = [open, close];
    return best;
  };
  /** Where the body that starts at or after `from` ends: a block's close, or the end of one expression or statement. */
  const bodyEnd = (from: number): number => {
    const start = from + (/\S/.exec(code.slice(from))?.index ?? 0);
    if (code[start] === "{") return match?.get(start) ?? all;
    for (let i = start; i < all; i++) {
      const c = code[i] ?? "";
      if (match?.has(i)) i = match.get(i) ?? i;
      else if (";,)]}".includes(c)) return i;
    }
    return all;
  };

  /** The stretches of the script where `name` is the script's own. */
  const own = (name: string): Array<[number, number]> => {
    const found = [...code.matchAll(DECLARED(name)), ...code.matchAll(UNPACKED(name))].map((m) => ({ at: m.index, word: m[1] ?? "" }));
    for (const l of listed) if (l.name === name) found.push(l);
    if (IMPORTED(name).test(code) || (!match && found.length > 0)) return [[0, all]];
    if (!match) return [];
    const covered: Array<[number, number]> = [];
    for (const { at, word } of found) {
      const round = around(at, "({");
      // `var` reaches out of its block, so it counts for the whole script. The name in `for (const month of …)` ends with the loop.
      if (word === "var") covered.push([0, all]);
      else if (round && code[round[0]] === "(" && /\bfor\s*(?:await\s*)?$/.test(code.slice(0, round[0]).slice(-12))) covered.push([round[0], bodyEnd(round[1] + 1)]);
      else covered.push(around(at, "{") ?? [0, all]);
    }
    // Parameters: `(board, month) => …`, `function draw(chart) { … }`, `catch (month) { … }`, and `month => …`.
    for (const m of code.matchAll(new RegExp(`(?<![\\w$.])${name}(?![\\w$])`, "g"))) {
      const arrow = new RegExp(`^${name}\\s*=>`).exec(code.slice(m.index, m.index + name.length + 40));
      if (arrow) covered.push([m.index, bodyEnd(m.index + arrow[0].length)]);
      const round = around(m.index, "(");
      if (!round) continue;
      const next = /^\s*(=>|\{)/.exec(code.slice(round[1] + 1, round[1] + 40));
      if (!next || (next[1] === "{" && /\b(?:if|for|while|switch|with|await)\s*$/.test(code.slice(0, round[0]).slice(-10)))) continue;
      covered.push([round[0], bodyEnd(round[1] + 1 + (next[1] === "=>" ? next[0].length : 0))]);
    }
    return covered;
  };
  const takes = (name: string) => own(name).some(([from, to]) => from === 0 && to === all);
  const calls = (name: string) => {
    const at = [...code.matchAll(new RegExp(`(?:(?<![\\w$.])|(?<=\\.\\.\\.))${name}\\s*\\(`, "g"))].filter((m) => {
      const open = m.index + m[0].length - 1;
      const end = match?.get(open);
      // `month(day) { … }` in an object or a class is a method of the app's, `function month(` its own function.
      return !/(?:function\s*\*?|\bget|\bset|\basync|\bnew)\s*$/.test(code.slice(0, m.index).slice(-12)) && !(end !== undefined && /^\s*\{/.test(code.slice(end + 1)));
    });
    // A declaration that covers the whole script leaves no call outside it, so nothing is ever declared twice.
    const mine = at.length > 0 ? own(name) : [];
    return at.some((c) => !mine.some(([from, to]) => from <= c.index && c.index <= to));
  };
  return { calls, takes };
}

/**
 * The names declared after a comma in a `const`, `let` or `var` list (`let items = [], uid = () => …`), with where the list
 * starts. Each list is read from its keyword to its end at bracket depth 0: a `;`, a closing bracket, or a line break with no
 * comma or operator beside it. When unsure it errs towards "declared": a missing helper fails one call, a second declaration
 * stops the whole script.
 */
function listedNames(code: string): Array<{ name: string; at: number; word: string }> {
  const names: Array<{ name: string; at: number; word: string }> = [];
  const after = /\s*([A-Za-z_$][\w$]*)[ \t]*(?:=(?![=>])|,|;|\r?\n|$)/y;
  for (const k of code.matchAll(/(?<![\w$.])(const|let|var)\s/g)) {
    let depth = 0;
    let last = "";
    for (let i = k.index + k[0].length; i < code.length; i++) {
      const c = code[i] ?? "";
      if (c === "(" || c === "[" || c === "{") {
        depth += 1;
        last = c;
      } else if (c === ")" || c === "]" || c === "}") {
        depth -= 1;
        if (depth < 0) break;
        last = c;
      } else if (depth === 0 && c === ";") {
        break;
      } else if (depth === 0 && c === "\n") {
        // A list goes on over a line break only beside a comma or an operator that needs more.
        const next = /\S/.exec(code.slice(i, i + 200))?.[0] ?? "";
        if (!",=+-*/%?:|&<>.".includes(last) && !",.?:".includes(next)) break;
      } else if (depth === 0 && c === ",") {
        after.lastIndex = i + 1;
        const m = after.exec(code);
        if (m?.[1]) names.push({ name: m[1], at: k.index, word: k[1] ?? "" });
        last = c;
      } else if (!/\s/.test(c)) {
        last = c;
      }
    }
  }
  return names;
}
