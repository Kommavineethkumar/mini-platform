// The names in a project's settings files (.env, and the .env.example that says which ones there are): which ones a person's own file
// does not have yet, and the lines that add them. Terminal says how many are missing after a pull, the Editor adds them on a press.
//
// A value of the person's own file never leaves `envNames`: it answers names alone. Pure. Import it as "@mini/kit/src/envNames" from a
// lazy module (it is not in index.ts).

export interface EnvRow { name: string; value: string }

/** What a project calls the file that lists its settings, the most usual first. */
export const ENV_EXAMPLES: readonly string[] = [".env.example", ".env.sample", ".env.template"];
/** Longer than this is not a list of settings. */
const MOST_CHARS = 512 * 1024, MOST_ROWS = 1000;
const ROW = /^\s*(?:export\s+)?([A-Za-z_][\w.]{0,199})\s*=\s*(.*)$/;

/** The settings of a file, in its order, the last of a name counting. A value in quotes may go on over several lines (a key does). */
export function envRows(text: string): EnvRow[] {
  const rows = new Map<string, string>(), lines = text.slice(0, MOST_CHARS).replace(/^\ufeff/, "").split(/\r\n|\n|\r/);
  for (let i = 0; i < lines.length && rows.size < MOST_ROWS; i++) {
    const m = ROW.exec(lines[i] ?? "");
    if (!m) continue;
    const said = m[2] ?? "", quote = /^["'`]/.exec(said)?.[0];
    let value = said;
    if (quote) {
      const ends = (s: string, from: number) => { let at = from; for (;;) { at = s.indexOf(quote, at); if (at < 0 || quote === "'" || s[at - 1] !== "\\") return at; at++; } };
      let end = ends(value, 1);
      for (let k = i; end < 0 && k + 1 < lines.length;) { value += `\n${lines[++k]}`; end = ends(value, 1); if (end >= 0) i = k; }
      // A quote that never ends is a value of one line.
      value = end < 0 ? said : value.slice(1, end);
    } else value = said.replace(/(?:^|\s+)#.*$/, "").trimEnd();
    rows.set(m[1] ?? "", value);
  }
  return [...rows].map(([name, value]) => ({ name, value }));
}

/** The names a file knows: the ones it sets, and the ones it holds behind a `#`, which somebody left out on purpose. */
export function envNames(text: string): Set<string> {
  const names = new Set(envRows(text).map((r) => r.name));
  for (const m of text.slice(0, MOST_CHARS).matchAll(/^\s*#+\s*(?:export\s+)?([A-Za-z_][\w.]{0,199})\s*=/gm)) if (m[1]) names.add(m[1]);
  return names;
}

/** What the example has and none of the person's own files knows. */
export const missingRows = (example: string, known: ReadonlySet<string>): EnvRow[] => envRows(example).filter((r) => !known.has(r.name));

const SECRET = /KEY|SECRET|TOKEN|PASS|PWD|CRED|AUTH|PRIVATE|SALT|CERT|SIGN|DSN|HASH|COOKIE|SESSION|WEBHOOK|USER|LOGIN|(?:^|_)(?:ID|SID|PIN)$/i;
const STAND_IN = /^(?:x+|change[-_ ]?me|replace[-_ ]?me|todo|example|placeholder|your[-_].*|my[-_].*|none|null|undefined)$/i;
/** The example's value, where it is plainly not a secret and not something to be filled in: a switch, a small number, a plain word, an address of this computer. Else "". */
export function plainValue({ name, value }: EnvRow): string {
  if (SECRET.test(name) || STAND_IN.test(value)) return "";
  if (/^\d{1,6}$/.test(value) || /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?(?:\/[A-Za-z][A-Za-z/_-]{0,40})?\/?$/.test(value)) return value;
  return value.length <= 24 && /^[A-Za-z]+(?:[-_][A-Za-z]+)*$/.test(value) ? value : "";
}

/** The lines to put at the end of a file that reads `text`: one for each name, with the file's own line breaks. */
export function addedLines(text: string, rows: readonly EnvRow[]): string {
  const br = /\r\n/.test(text) ? "\r\n" : "\n";
  return (text && !/[\r\n]$/.test(text) ? br : "") + rows.map((r) => `${r.name}=${plainValue(r)}${br}`).join("");
}
