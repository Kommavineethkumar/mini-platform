// A new name for a name in one file: each change that makes the file mean the same as before. Certain where the file's syntax
// tree says what each use means (JavaScript and TypeScript); elsewhere it is every place in the code with that name, which is
// said, with the count, before anything is changed.
import { type Scopes, usesOf } from "./jsScope";
import { mask } from "./mask";
import { familyOf } from "./model";
import { placesOf } from "./uses";

export interface Change { from: number; to: number; insert: string }
export interface Plan {
  name: string;
  /** Where the name is now, for the count and the marks. */
  places: number[];
  /** Every place is known to mean the same thing. */
  certain: boolean;
  /** Other files use it by this name: they are not changed here. */
  shared: boolean;
  changes(next: string): Change[];
  /** What is wrong with `next` as a name here, in words, or null. `stop`: it cannot be one at all. */
  wrong(next: string): { words: string; stop: boolean } | null;
}

const IDENT = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;
const RESERVED = new Set("break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static await async def elif lambda pass raise fn impl match mod mut pub ref struct trait type use where func go map package range select chan defer interface int float double char long short void boolean".split(" "));

export function planRename(path: string, text: string, name: string, from: number, scopes: Scopes | null): Plan | null {
  const own = scopes && usesOf(scopes, name, from);
  if (own) {
    const bindings = own.bindings, imported = bindings.find((b) => b.source);
    return {
      name, places: own.uses.map((u) => u.from), certain: true,
      shared: bindings.some((b) => b.exported) || own.uses.some((u) => u.listed),
      changes: (next) => own.uses.map((u) => {
        const to = u.from + name.length;
        // `{ a }` keeps its key, `export { a }` and `import { a }` keep the name the other file knows.
        if (u.short) return { from: u.from, to, insert: `${name}: ${next}` };
        if (u.listed && !/^\s+as\b/.test(text.slice(to, to + 20))) return { from: u.from, to, insert: `${next} as ${name}` };
        const b = u.def ? imported : undefined;
        if (b?.from === u.from && b.source && b.source.name === name && !/\bas\s+$/.test(text.slice(Math.max(0, u.from - 12), u.from))) return { from: u.from, to, insert: `${name} as ${next}` };
        return { from: u.from, to, insert: next };
      }),
      wrong: (next) => said(next) ?? (scopes.byName.has(next) || scopes.refs.some((r) => r.name === next) ? { words: `“${next}” is already a name in this file, and the two could be mixed up.`, stop: false } : null),
    };
  }
  const family = familyOf(path);
  if (!family || family === "md" || !IDENT.test(name)) return null;
  const places = placesOf(path, text, name).filter((p) => !p.said).map((p) => p.from);
  if (!places.length) return null;
  const masked = mask(text, family, path);
  return {
    name, places, certain: false, shared: false, changes: (next) => places.map((at) => ({ from: at, to: at + name.length, insert: next })),
    wrong: (next) => said(next) ?? (new RegExp(`(?<![\\p{L}\\p{N}_$])${next.replaceAll("$", "\\$")}(?![\\p{L}\\p{N}_$])`, "u").test(masked) ? { words: `“${next}” is already a name in this file, and the two could be mixed up.`, stop: false } : null),
  };
}
const said = (next: string): { words: string; stop: boolean } | null =>
  !next ? { words: "", stop: true } : !IDENT.test(next) ? { words: "A name has only letters, numbers and _, and starts with a letter.", stop: true } : RESERVED.has(next) ? { words: `“${next}” is a word of the language.`, stop: true } : null;
