// A line that names a place in a file (`OrderService.java:42`, `src/a.ts:10:3`, `File "sync.py", line 14`), and which file of the
// workspace it is. Only a file that is surely the one: its whole path as written, or a name no other file has. No imports.

export interface Ref { path: string; line: number; column?: number; /** Where it stands in the text. */ start: number; end: number }

const EXT = "java|kt|kts|scala|groovy|clj|js|mjs|cjs|jsx|ts|mts|cts|tsx|vue|svelte|py|rb|go|rs|c|cc|cpp|cxx|h|hpp|cs|php|swift|m|mm|ex|exs|erl|lua|pl|sql|dart";
const PLACE = new RegExp(String.raw`File "([^"\n]{1,300})", line (\d{1,7})|((?:[A-Za-z]:)?[\w@./\\+$-]{0,300}[\w$]\.(?:${EXT})):(\d{1,7})(?::(\d{1,7}))?`, "g");
/** `at com.acme.orders.OrderService.pay(OrderService.java:42)`: the package is the folder. */
const JAVA = /^\s*at (?:[\w.@-]*\/)*((?:[a-z_][\w$]*\.)+)[A-Z][\w$]*(?:\.[\w$<>]+)*\($/;

export function refsIn(text: string, most = 4): Ref[] {
  const out: Ref[] = [];
  if (text.length > 4000) return out;
  for (const m of text.matchAll(PLACE)) {
    const own = m[1] ?? m[3] ?? "", start = m.index + (m[1] ? 6 : 0);
    const folder = m[1] ? "" : JAVA.exec(text.slice(0, start))?.[1]?.replace(/\./g, "/") ?? "";
    out.push({ path: folder + own.replace(/\\/g, "/").replace(/^(?:\.{1,2}\/)+/, ""), line: Number(m[2] ?? m[4]), ...(m[5] ? { column: Number(m[5]) } : {}), start, end: m.index + m[0].length });
    if (out.length >= most) break;
  }
  return out;
}

/** The files of the workspace by their own name, to look one up at once. */
export function byName(files: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const f of files) { const n = f.slice(f.lastIndexOf("/") + 1), same = out.get(n); if (same) same.push(f); else out.set(n, [f]); }
  return out;
}
export function fileOf(names: ReadonlyMap<string, readonly string[]>, path: string): string | null {
  const same = names.get(path.slice(path.lastIndexOf("/") + 1));
  if (!same) return null;
  const within = same.filter((f) => f === path || f.endsWith(`/${path}`) || path.endsWith(`/${f}`));
  if (within.length === 1) return within[0] ?? null;
  // A folder that is written and is not there means another file with the same name.
  return !within.length && !path.includes("/") && same.length === 1 ? (same[0] ?? null) : null;
}
