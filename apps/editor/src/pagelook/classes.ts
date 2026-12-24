// The look of a part that comes from classes a tool makes (Tailwind and the like): other classes in the code that draws it. The one string
// that has them is looked for: the whole class list as the page has it, else the string with those classes on the lines of the element the
// page's build named. More than one, or none: nothing is written.
import { sameFile, type LookDeps } from "./change";

export interface ClassesAsk { /** The element's class list, as the page has it. */ all: string; swap: { from: string; to: string }[]; file?: string; line?: number; /** Only there: the way back of an earlier change. */ exact?: boolean }
export type ClassesAnswer = { state: "changed"; path: string; line: number } | { state: "several"; count: number } | { state: "none" };

const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|html?|mdx|php|erb|hbs|njk|liquid|twig|ejs|templ|heex)$/i;
const NOT_SOURCE = /(?:^|\/)(?:node_modules|dist|build|out|coverage|vendor|\.[^/]+)\/|\.(?:test|spec|stories|story|snap|min)\.[a-z]+$/i;
/** One class: what a class can be made of, so that it never ends the string it is in. */
const NAME = /^[\w!@:./#%()[\],&*+=~<>-]{1,120}$/;
const MAX_FILES = 80, MAX_CHARS = 1_500_000, NEAR = 14;

/** Where the template string that begins at `from` ends, and the code in it, `${…}`, each as [from, to]. */
function template(text: string, from: number): { end: number; code: [number, number][] } {
  const code: [number, number][] = [];
  let i = from;
  while (i < text.length && text[i] !== "`") {
    if (text[i] === "\\") i += 2;
    else if (text.startsWith("${", i)) {
      const at = i;
      let deep = 1;
      for (i += 2; i < text.length && deep; i++) {
        if (text[i] === "{") deep++;
        else if (text[i] === "}") deep--;
        else if (text[i] === "`") i = template(text, i + 1).end;
      }
      code.push([at, i]);
    } else i++;
  }
  return { end: i, code };
}
interface Text { start: number; end: number; line: number; tokens: string[] }
/** Every quoted string, with the words in it; those in the code of a template string too. */
export function stringsOf(text: string): Text[] {
  const out: Text[] = [];
  let line = 1, seen = 0;
  const next = /(["'])((?:\\.|(?!\1)[^\\])*?)\1|`/g;
  for (let m = next.exec(text); m; m = next.exec(text)) {
    const start = m.index + 1, { end, code } = m[1] ? { end: start + (m[2] ?? "").length, code: [] } : template(text, start), body = text.slice(start, end);
    // A quote in words ("Don't") is not one that opens a string: go on behind it, and not behind where it seems to end.
    if (body.length > 4000 || end >= text.length || (m[1] && body.includes("\n") && text[m.index - 1] !== "=") || (m[1] && /\w/.test(text[m.index - 1] ?? ""))) { next.lastIndex = start; continue; }
    next.lastIndex = end + 1;
    for (; seen < start; seen++) if (text[seen] === "\n") line++;
    // Code that stands against a word is part of that word, which is then not one to change.
    const words = code.reduceRight((t, [x, y]) => `${t.slice(0, x - start)}$${t.slice(y - start)}`, body);
    out.push({ start, end, line, tokens: words.split(/\s+/).filter((w) => w && w !== "$") });
    for (const [x, y] of code) {
      const before = text.slice(start, x).split("\n").length - 2;
      out.push(...stringsOf(text.slice(x + 2, y - 1)).map((t) => ({ ...t, start: t.start + x + 2, end: t.end + x + 2, line: t.line + line + before })));
    }
  }
  return out;
}
/** One class for another in a string, its white space as it is. */
const swapIn = (body: string, swap: ClassesAsk["swap"]): string => body.split(/(\s+)/).map((t) => swap.find((s) => s.from === t)?.to ?? t).join("");

export async function changeClasses(raw: unknown, d: LookDeps): Promise<ClassesAnswer> {
  const a = (raw ?? {}) as Partial<Record<keyof ClassesAsk, unknown>>;
  const all = typeof a.all === "string" ? a.all.trim().split(/\s+/).filter(Boolean) : [], file = typeof a.file === "string" ? a.file.replace(/\\/g, "/") : "", line = typeof a.line === "number" && a.line >= 1 ? Math.floor(a.line) : 0;
  const swap = (Array.isArray(a.swap) ? a.swap : []).slice(0, 12).map((x) => x as Partial<{ from: unknown; to: unknown }> | null).map((x) => {
    if (typeof x?.from !== "string" || typeof x.to !== "string" || !NAME.test(x.from) || !NAME.test(x.to)) throw new Error("A class that is not one");
    return { from: x.from, to: x.to };
  });
  if (!all.length || !swap.length || swap.some((s) => !all.includes(s.from))) throw new Error('"all" and "swap" say what to change');
  const from = swap.map((s) => s.from), whole = all.join(" "), found: { path: string; text: string; at: Text }[] = [], seen = new Set<string>();
  const read = async (path: string) => {
    if (seen.has(path) || seen.size >= MAX_FILES || NOT_SOURCE.test(path) || !CODE.test(path)) return;
    seen.add(path);
    const text = await d.read(path).catch(() => "");
    if (text.length > MAX_CHARS) return;
    const has = stringsOf(text).filter((s) => from.every((f) => s.tokens.includes(f)) && s.tokens.every((t) => t.includes("$") || all.includes(t)));
    const near = file && line && sameFile(path, file) ? has.filter((s) => s.line >= line && s.line <= line + NEAR).slice(0, 1) : [];
    // The lines the build named come before anything else that has the same classes.
    const exact = a.exact === true ? has.filter((s) => s.line === line) : near.length ? near : has.filter((s) => s.tokens.join(" ") === whole);
    found.push(...exact.map((at) => ({ path, text, at })));
    if (near.length) return true;
  };
  if (a.exact === true) await read(file);
  else for (const q of [whole, ...[...from].sort((x, y) => y.length - x.length).slice(0, 1)]) {
    const paths = await d.search(q);
    let sure = false;
    for (const p of [...paths].sort((x, y) => Number(!!file && sameFile(y, file)) - Number(!!file && sameFile(x, file)))) if (await read(p)) { sure = true; break; }
    if (sure) { found.splice(0, found.length - 1); break; }
    if (found.length) break;
  }
  const [one, more] = found;
  if (!one) return { state: "none" };
  if (more) return { state: "several", count: found.length };
  const { path, text, at } = one;
  if ((await d.read(path)) !== text) throw Object.assign(new Error("The file changed meanwhile. Nothing was written."), { code: "conflict" });
  await d.write(path, text.slice(0, at.start) + swapIn(text.slice(at.start, at.end), swap) + text.slice(at.end));
  return { state: "changed", path, line: at.line };
}
