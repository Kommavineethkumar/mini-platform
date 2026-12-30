// `editor.look.change.v1`: a person changed how a part looks on a page they are building (the Browser, Labs `labsPageLook`), and the style
// sheet that says so gets the new values. The one rule with that selector is looked for, first in the file the page names, then in the
// workspace's style sheets. More than one, or none: nothing is written, and the answer says which. ./css is the pure half.
import { rulesFor, rulesOf, setDecl, declFor, listOf, plain, type Rule } from "./css";

export interface LookValue { prop: string; /** Null: the declaration goes. */ value: string | null }
export interface LookAsk { selector: string; media?: string[]; set: LookValue[]; /** The sheet the page names. */ file?: string; /** Only there: the way back of an earlier change. */ exact?: boolean }
export type LookAnswer =
  | { state: "changed"; path: string; line: number; /** What stood there, for the way back. */ was: LookValue[] }
  | { state: "several"; count: number }
  | { state: "none" };
export interface LookDeps { search(query: string): Promise<string[]>; read(path: string): Promise<string>; write(path: string, content: string): Promise<void> }

/** What may be changed this way: how a part looks, never what it does or where it goes. */
export const PROPS = new Set(["color", "background-color", "font-size", "font-weight", "padding", "border-radius", "gap", "opacity", "text-align"]);
/** A value as a page's controls make it: one line, and nothing that ends the declaration or loads anything. */
const VALUE = /^(?!.*(?:url|expression|image|import)\s*\()[\w#%.,()\s/+*-]{1,200}$/i;
const STYLES = /\.(?:css|scss|sass|less|pcss|postcss|vue|svelte|astro|html?)$/i, INSIDE = /\.(?:vue|svelte|astro|html?)$/i, SASS = /\.(?:scss|less|vue|svelte)$/i;
const NOT_SOURCE = /(?:^|\/)(?:node_modules|dist|build|out|coverage|vendor|\.[^/]+)\/|\.min\.css$/i;
const MAX_FILES = 60, MAX_CHARS = 1_500_000;

export const sameFile = (a: string, b: string): boolean => {
  const x = a.split("/").filter(Boolean).reverse(), y = b.split("/").filter(Boolean).reverse(), n = Math.min(x.length, y.length);
  return n > 0 && x.slice(0, n).every((p, i) => p === y[i]);
};
interface Found { path: string; text: string; rule: Rule; /** Where the sheet begins in the file: in a `<style>` for one that holds other things too. */ at: number; sheet: string }

function look(path: string, text: string, selector: string, media: readonly string[]): Found[] {
  const sheets = INSIDE.test(path) ? [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => ({ at: m.index + m[0].indexOf(">") + 1, sheet: m[1] ?? "" })) : [{ at: 0, sheet: text }];
  return sheets.flatMap(({ at, sheet }) => rulesFor(rulesOf(sheet, SASS.test(path)), selector, media).map((rule) => ({ path, text, rule, at, sheet })));
}

/** The asker's to put right, which is said as such: never a fault of the Editor. */
export const wrong = (words: string): Error => Object.assign(new Error(words), { code: "invalid_input" });

export async function changeLook(raw: unknown, d: LookDeps): Promise<LookAnswer> {
  const a = (raw ?? {}) as Partial<Record<keyof LookAsk, unknown>>, selector = typeof a.selector === "string" ? a.selector.trim() : "";
  const media = (Array.isArray(a.media) ? a.media : []).filter((m): m is string => typeof m === "string").slice(0, 5);
  const set = (Array.isArray(a.set) ? a.set : []).slice(0, 12).map((x) => x as Partial<LookValue> | null).flatMap((x): LookValue[] => {
    if (typeof x?.prop !== "string" || !PROPS.has(x.prop) || !(x.value === null || (typeof x.value === "string" && VALUE.test(x.value.trim())))) throw wrong("A value that is not one of a part's look");
    return [{ prop: x.prop, value: x.value === null ? null : x.value.trim() }];
  });
  if (!selector || selector.length > 1000 || !set.length) throw wrong('"selector" and "set" say what to change');
  const file = typeof a.file === "string" ? a.file.replace(/\\/g, "/") : "", seen = new Set<string>(), found: Found[] = [];
  const read = async (path: string) => {
    if (seen.has(path) || seen.size >= MAX_FILES || NOT_SOURCE.test(path) || !STYLES.test(path)) return;
    seen.add(path);
    const text = await d.read(path).catch(() => "");
    if (text.length <= MAX_CHARS) found.push(...look(path, text, selector, media));
  };
  if (a.exact === true) await read(file);
  else {
    // The last name in it is what a file has, also when the rule is nested and its selector is nowhere in one piece.
    const name = plain(listOf(selector)[0] ?? "").match(/[.#]?[\w-]+(?=[^\w-]*(?:::?[\w-]+(?:\([^)]*\))?)*$)/)?.[0] ?? "";
    const base = file.split("/").at(-1) ?? "";
    for (const q of [...(base ? [base] : []), ...(name.length > 1 ? [name.replace(/^[.#]/, "")] : [])]) {
      const paths = (await d.search(q)).filter((p) => STYLES.test(p) && (q !== base || sameFile(p, file)));
      for (const p of paths) await read(p);
      if (found.length) break;
    }
  }
  // Of several, those of the sheet that the page named.
  const named = file ? found.filter((f) => sameFile(f.path, file)) : [];
  if (named.length) found.splice(0, found.length, ...named);
  const [one, more] = found;
  if (!one) return { state: "none" };
  // Said twice in one sheet: the last one is the one that counts. In two files, which of them the page has is not known.
  if (more && new Set(found.map((f) => f.path)).size > 1) return { state: "several", count: found.length };
  const { path, text, at, sheet } = found.at(-1) ?? one;
  let { rule } = found.at(-1) ?? one, next = sheet;
  const was: LookValue[] = [];
  for (const { prop, value } of set) {
    was.push({ prop, value: declFor(rule, prop)?.value ?? null });
    next = setDecl(next, rule, prop, value);
    // Everything behind it moved.
    const again = rulesFor(rulesOf(next, SASS.test(path)), selector, media).at(-1);
    if (!again) throw new Error("The sheet could not be read again. Nothing was written.");
    rule = again;
  }
  if ((await d.read(path)) !== text) throw Object.assign(new Error("The file changed meanwhile. Nothing was written."), { code: "conflict" });
  const whole = text.slice(0, at) + next + text.slice(at + sheet.length);
  if (whole !== text) await d.write(path, whole);
  return { state: "changed", path, line: text.slice(0, at).split("\n").length - 1 + rule.line, was };
}
