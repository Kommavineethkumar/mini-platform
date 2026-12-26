// "a.mapp is not a function": nearly always a slip of the finger, and the name that was meant is one letter away. The message
// under a stopped script says it, when there is one good guess and only one.

/** How many letters are wrong, missing, extra or swapped; stops counting past `max`. */
export function slips(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [], last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let n = Math.min((last[j] as number) + 1, (row[j - 1] as number) + 1, (last[j - 1] as number) + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, (before[j - 2] as number) + 1);
      row.push(n);
    }
    before = last;
    last = row;
  }
  return last[b.length] as number;
}

/** The one name in `names` that `wrong` is a slip for: other capitals, or a letter or two in a longer word. Null when none or several are as near. */
export function nearest(wrong: string, names: Iterable<string>): string | null {
  const all = [...new Set(names)].filter((n) => n !== wrong && n.length > 1), low = wrong.toLowerCase();
  const cased = all.filter((n) => n.toLowerCase() === low);
  if (cased.length) return cased.length === 1 ? cased[0] as string : null;
  const max = wrong.length >= 6 ? 2 : wrong.length >= 3 ? 1 : 0;
  if (max === 0) return null;
  const near = all.map((n) => ({ n, d: slips(low, n.toLowerCase(), max) })).filter((x) => x.d <= max).sort((a, b) => a.d - b.d);
  return near[0] && near[0].d !== near[1]?.d ? near[0].n : null;
}

/** What a script can call on a list, a text, a number, a map or a set. Read once, from the app's own, never from the script's value. */
const OLD = new Set(["anchor", "big", "blink", "bold", "fixed", "fontcolor", "fontsize", "italics", "link", "small", "strike", "sub", "sup", "substr"]); // text as HTML of the nineties
const METHODS = [Array, String, Number, Map, Set, Date, Promise].flatMap((c) => Object.getOwnPropertyNames(c.prototype)).filter((n) => /^[a-z]\w*$/.test(n) && n !== "constructor" && !OLD.has(n));
const GLOBALS = ["console", "Math", "JSON", "Object", "Array", "Number", "String", "Boolean", "Date", "Map", "Set", "Promise", "parseInt", "parseFloat", "undefined", "inspect", "table", "list", "bars"];

/** "map" for "a.mapp is not a function", "rows" for "rowss is not defined"; null when there is no one good guess. `names`: what the script has. */
export function didYouMean(message: string, names: readonly string[]): string | null {
  const gone = /^([A-Za-z_$][\w$]*) is not defined$/.exec(message);
  if (gone) return nearest(gone[1] as string, [...names, ...GLOBALS]);
  const call = /(?:^|\.)([A-Za-z_$][\w$]*)(?:\(\.{3}\))? is not a function$/.exec(message);
  // "x.map is not a function" of something that is no list: the name is right, the value is not.
  if (!call || METHODS.includes(call[1] as string)) return null;
  return nearest(call[1] as string, message.includes(".") ? METHODS : [...names, ...GLOBALS]);
}

/** The script with `wrong` changed to `right` on that line (counted from 1), whole words only; null when the line does not hold it once. */
export function withWord(source: string, line: number, wrong: string, right: string): string | null {
  const lines = source.split("\n"), text = lines[line - 1];
  if (text === undefined) return null;
  const word = new RegExp(`(?<![\\w$])${wrong.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
  if ((text.match(word) ?? []).length !== 1) return null;
  lines[line - 1] = text.replace(word, () => right);
  return lines.join("\n");
}
