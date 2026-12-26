// File names in an answer or a command's output, read as places to open: `src/a.ts:12`, `src/a.ts:12:5`, `src/a.ts#L12`. Pure.
//
// What is read here was written by a model or a program, so it is only ever a name to look up in the workspace: nothing with a
// scheme, a home folder or `..` counts, and a wrong link is worse than a missing one, so what could be an address, a version, a
// time, a package or a method (`res.json`, `console.log`) stays plain text. Whether the file is there is asked on the press
// (the Agent's openPlace.ts, the Editor for Terminal's chat), never while text streams. Imported by path, not from the kit's index.

export interface FileRef { path: string; line?: number; column?: number }
/** `code`: all of a code span. `text`: ordinary words, where only a name with a line counts. */
export type RefKind = "code" | "text";

const KNOWN = new Set(("ts tsx mts cts js jsx mjs cjs vue svelte astro json jsonc json5 yaml yml toml ini cfg conf xml html htm css scss sass less styl md mdx rst txt csv tsv sql graphql gql proto prisma " +
  "py pyi ipynb rb erb php java kt kts scala groovy gradle clj cljs ex exs erl hs ml mli fs fsx cs csproj sln vb swift m mm c h cc cpp cxx hh hpp hxx rs go mod sum zig nim dart lua r jl pl pm sh bash zsh fish ps1 psm1 bat cmd " +
  "tf tfvars hcl nix cmake mk bazel bzl lock patch diff snap svg env log tex sol wat wasm glsl wgsl vert frag plist").split(" "));
/** Endings that are as often a method, a property or an address when the name stands alone, with no folder and no line. */
const DOUBTFUL = new Set("log env mod sum m r c h fs patch diff snap mm pl pm ml cc cmd sh lock less map text".split(" "));
/** Words whose `.json` (or `.html`, `.css`) is a call, not a file. */
const OBJECTS = /^(?:res|resp|response|req|request|reply|ctx|this|self|el|elem|element|body|window|document|process|result|r|x|\$)$/i;
/** Libraries named like a file. */
const LIBRARIES = /^(?:node|next|nuxt|vue|react|three|d3|express|ember|backbone|chart|discord|moment|alpine|angular|socket\.io|p5|paper|pixi|matter|tone|video|hls|pdf|day|knockout|require|electron|solid|preact|deno|bun)\.js$/i;
const PLAIN_NAMES = /^(?:Makefile|Dockerfile|Justfile|Gemfile|Rakefile|Procfile|Cargo\.lock|yarn\.lock|poetry\.lock|Gemfile\.lock|composer\.lock|uv\.lock|flake\.lock|go\.mod|go\.sum|\.gitignore|\.gitattributes|\.editorconfig|\.dockerignore|\.prettierrc|\.eslintrc|\.nvmrc)$/;
const TLD = /^(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|ai|app|co|edu|gov|uk|de|fr|eu|us|in|jp|cn|info|me|sh|rs|gg|so|to|ly|xyz|cloud|tech|page|site|local)$/;
const PATH_CHARS = /^[\p{L}\p{N}_@.+\-/()[\]~,=]+$/u;
const EXT = /\.([A-Za-z][A-Za-z0-9]{0,9})$/;
const MAX = 300;

const balanced = (s: string) => {
  const open: string[] = [];
  for (const ch of s) {
    if (ch === "(" || ch === "[") open.push(ch);
    else if (ch === ")" || ch === "]") { if (open.pop() !== (ch === ")" ? "(" : "[")) return false; }
  }
  return !open.length;
};

/** The path when it could be one file's in this workspace, tidied (`./` gone), or undefined. `lined`: a line stood after it. */
function pathOf(raw: string, kind: RefKind, lined: boolean): string | undefined {
  const p = raw.replace(/^(?:\.\/)+/, "");
  if (!p || p.length > MAX || !PATH_CHARS.test(p) || !balanced(p) || /^[~@=,+-]|\/\/|~\//.test(p)) return undefined;
  const parts = p.split("/");
  const name = parts.pop() ?? "";
  if (parts.some((x) => x === ".." || x === ".") || name === "" || name === ".." || parts.slice(1).includes("")) return undefined;
  const folders = parts.filter(Boolean);
  if (folders[0] && TLD.test(folders[0])) return undefined;
  if (PLAIN_NAMES.test(name)) return p;
  const base = name.slice(0, name.lastIndexOf("."));
  const ext = EXT.exec(name)?.[1]?.toLowerCase();
  // A version (`v1.2.x`), a dotted id (`files.read.v1`) and a media type (`application/vnd.api`) have no file's ending.
  if (!ext || !base || /^(?:v\d+|x)$/.test(ext) || (!KNOWN.has(ext) && (!folders.length || /^(?:application|text|image|audio|video|font)$/.test(folders[0] ?? "")))) return undefined;
  if (!lined && folders.length < 2 && !raw.startsWith("./") && LIBRARIES.test(name)) return undefined;
  if (!folders.length && !lined && !raw.startsWith("./") && (DOUBTFUL.has(ext) || OBJECTS.test(base))) return undefined;
  if (!folders.length && /^(?:docs|crates)\.rs$/.test(name)) return undefined;
  return kind === "text" && !lined ? undefined : p;
}

/** `:12`, `:12:5`, `:12-20`, `#L12`, `#L12C5`, `#L12-L20`, `(12,5)`; a range opens at its start. */
const PLACE = /(?::(\d{1,7})(?::(\d{1,5})|[-–]\d{1,7})?|#L(\d{1,7})(?:C(\d{1,5}))?(?:-L?\d{1,7}(?:C\d{1,5})?)?|\((\d{1,7}),(\d{1,5})\))/;
const WHOLE = new RegExp(`^(.*?)${PLACE.source}$`);
const LEADING = new RegExp(`^(.*?)${PLACE.source}(?![\\w/\\-]|\\.\\d|:\\d)`);

function refFrom(m: RegExpExecArray, kind: RefKind): FileRef | undefined {
  const line = Number(m[2] ?? m[4] ?? m[6]), column = Number(m[3] ?? m[5] ?? m[7]);
  const path = line >= 1 ? pathOf(m[1] ?? "", kind, true) : undefined;
  return path ? { path, line, ...(column >= 1 ? { column } : {}) } : undefined;
}

/** All of `text` as one place, or undefined. */
export function fileRefOf(text: string, kind: RefKind = "code"): FileRef | undefined {
  if (text.length > MAX + 20 || !(/[./]/.test(text) || PLACE.test(text))) return undefined;
  const m = WHOLE.exec(text);
  if (m) return refFrom(m, kind);
  const path = pathOf(text, kind, false);
  return path ? { path } : undefined;
}

/** Cheap: whether ordinary words can hold a place at all. Asked for every piece of text drawn, so it is one short search. */
const MAY_HOLD = /[A-Za-z0-9](?::\d|#L\d|\(\d+,\d)/;

export type Piece = string | { text: string; ref: FileRef };

/** Ordinary words cut at the places in them, or undefined when there are none. The pieces' text joined is always `text`. */
export function splitFileRefs(text: string): Piece[] | undefined {
  if (!MAY_HOLD.test(text)) return undefined;
  const out: Piece[] = [];
  let last = 0;
  for (const m of text.matchAll(/[^\s"'“”‘’`<>|;{}*]+/g)) {
    const word = m[0];
    if (!MAY_HOLD.test(word) || word.length > 1000 || word.includes("://")) continue;
    // Brackets that stand round the place, not in it: "(src/a.ts:12)", "[src/a.ts:12]". A list may have no spaces after its commas.
    let from = 0;
    for (const bit of /\(\d+,\d+\)/.test(word) ? [word] : word.split(",")) {
      // As it stands first (`(main)/page.tsx:3` is a path), then without the brackets it opens with.
      const open = /^[([]+/.exec(bit)?.[0].length ?? 0;
      for (const skip of open ? [0, open] : [0]) {
        const found = LEADING.exec(bit.slice(skip));
        const ref = found ? refFrom(found, "text") : undefined;
        if (!found || !ref) continue;
        const at = (m.index ?? 0) + from + skip;
        if (at > last) out.push(text.slice(last, at));
        out.push({ text: found[0], ref });
        last = at + found[0].length;
        break;
      }
      from += bit.length + 1;
    }
  }
  if (!out.length) return undefined;
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// ---------------------------------------------------------------- a command's output

const ESC = String.fromCharCode(27);
const ANSI = new RegExp(`${ESC}(?:\\[[0-9;?]*[ -/]*[@-~]|[@-Z\\\\-_])`, "g");
const PY_FRAME = /^\s*File "([^"<>]+)", line (\d+)/;
/** Code the person did not write: packages and the system. */
const NOT_THEIRS = /(?:^|\/)(?:node_modules|site-packages|dist-packages)\/|\/\.cargo\/registry\/|^\/(?:usr|rustc|System|Library|nix\/store)\/|\/lib\/python\d/;
const MAX_LINES = 2000, MAX_LINE = 2000, MAX_PLACES = 40;

/** The files with a line a failed command's output names, in order, each once. A smaller reading than the Terminal's own. */
export function placesIn(output: string): FileRef[] {
  const found = new Map<string, FileRef>();
  for (const raw of output.split("\n", MAX_LINES)) {
    const line = raw.slice(0, MAX_LINE).replace(ANSI, "").replace(/\bfile:\/\/(?=\/)/g, "").replace(/([\w.])\\(?=[\w.])/g, "$1/");
    const py = PY_FRAME.exec(line);
    const refs = py ? [refFrom(WHOLE.exec(`${py[1]}:${py[2]}`) as RegExpExecArray, "text")] : (splitFileRefs(line) ?? []).map((p) => (typeof p === "string" ? undefined : p.ref));
    for (const ref of refs) {
      if (!ref || NOT_THEIRS.test(ref.path) || found.has(`${ref.path}:${ref.line}`)) continue;
      found.set(`${ref.path}:${ref.line}`, ref);
      if (found.size >= MAX_PLACES) return [...found.values()];
    }
  }
  return [...found.values()];
}

/** "src/a.ts:12". */
export const refText = (r: FileRef) => `${r.path}${r.line ? `:${r.line}` : ""}`;
