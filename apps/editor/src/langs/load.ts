// The colours of every language the Editor knows. Each package is its own chunk, fetched with the first file that needs it;
// this list itself comes with the text editor (editorCore.ts), so an Editor with no file open has none of it.
// Colours, comments, how far in a new line goes and what folds: nothing here knows what a program means (docs/DECISIONS.md D1).
import { HighlightStyle, LanguageDescription, LanguageSupport, StreamLanguage, type StreamParser, syntaxHighlighting } from "@codemirror/language";
import { EditorState, type Extension, Prec } from "@codemirror/state";
import { Decoration, MatchDecorator, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { jsxComments } from "./jsxComments";
import { linesFold, linesIndent, type Shape } from "./lines";
import { type Lang, LANG_LABEL, langNamed } from "./names";

/** What cm.ts colours for every language, and here for the ones added after it: `$names`, `#include`, `@notes`, + and - lines. */
export const MORE_COLOURS = HighlightStyle.define([
  { tag: [t.special(t.variableName), t.self], color: "var(--code-value, var(--private))" },
  { tag: [t.standard(t.variableName), t.standard(t.name)], color: "var(--code-name, var(--link))" },
  { tag: [t.meta, t.processingInstruction, t.annotation, t.documentMeta], color: "var(--code-type, var(--progress-ink))" },
  { tag: [t.escape, t.character, t.unit, t.color], color: "var(--code-value, var(--private))" },
  { tag: [t.labelName], color: "var(--code-type, var(--progress-ink))" },
  { tag: [t.inserted], color: "var(--code-text, var(--ok-ink))" },
  { tag: [t.deleted], color: "var(--danger-ink)" },
]);
const more = syntaxHighlighting(MORE_COLOURS);

/** Files that are nothing but names and values (YAML, TOML, settings): the names have a colour, or the page is all one. */
const keys = Prec.highest(syntaxHighlighting(HighlightStyle.define([{ tag: [t.propertyName, t.definition(t.propertyName)], color: "var(--code-name, var(--link))" }])));

/** Names these older readers use for something else than the rest: a function's name in one, a setting's in another. */
type Names = Record<string, string>;
const FUNCTIONS: Names = { def: "variableName.function" };

/** One of CodeMirror's older readers, which has no tree: folding goes by how far in lines are, and `shape` by their ends. */
function stream<S>(mode: StreamParser<S>, o: { shape?: Shape; names?: Names; data?: Record<string, unknown>; also?: Extension } = {}): LanguageSupport {
  const { names, data } = o;
  const language = StreamLanguage.define<S>({
    ...mode,
    ...(names ? { token: (s, st) => { const n = mode.token(s, st); return n === null ? n : names[n] ?? n; } } : {}),
    languageData: { ...mode.languageData, ...data },
  });
  return new LanguageSupport(language, [o.also ?? [], linesFold, ...(o.shape ? [linesIndent(o.shape)] : []), more]);
}
const tree = (s: LanguageSupport, also: Extension = []): LanguageSupport => new LanguageSupport(s.language, [also, s.support, more]);
const react = (s: LanguageSupport): LanguageSupport => new LanguageSupport(s.language, [jsxComments, s.support]);

const BRACES: Shape = { opens: /[{([]$/, closes: /^[})\]]/ };
const hash = { commentTokens: { line: "#" } };
const clike = () => import("@codemirror/legacy-modes/mode/clike");
const small = () => import("./small");

/** JSON's reader has no comments, so in the settings files that allow them they are marked by hand. */
const jsonComments = (): Extension => {
  const mark = Decoration.mark({ attributes: { style: "color: var(--faint); font-style: italic" } });
  const find = new MatchDecorator({ regexp: /"(?:[^"\\]|\\.)*"|\/\/.*|\/\*.*?\*\//g, decoration: (m) => (m[0].startsWith("/") ? mark : null) });
  return ViewPlugin.fromClass(class {
    deco: DecorationSet;
    constructor(view: EditorView) { this.deco = find.createDeco(view); }
    update(u: ViewUpdate) { this.deco = find.updateDeco(u, this.deco); }
  }, { decorations: (p) => p.deco });
};

/** Settings files have two signs for a comment, and some programs know only one (php.ini only ";"), so a file goes on with the one it uses. */
const settingsComments = Prec.high(EditorState.languageData.of((state) => {
  let hashes = 0, semis = 0;
  for (let n = 1; n <= Math.min(state.doc.lines, 500); n++) { const first = state.doc.line(n).text.trimStart()[0]; if (first === "#") hashes++; else if (first === ";") semis++; }
  return semis > hashes ? [{ commentTokens: { line: ";" } }] : [];
}));

type Loader = () => Promise<LanguageSupport>;
const LOADERS: Record<Exclude<Lang, null>, Loader> = {
  // With JSX too: many React projects keep their markup in .js files, and plain code reads the same.
  javascript: async () => react((await import("@codemirror/lang-javascript")).javascript({ jsx: true })),
  jsx: async () => react((await import("@codemirror/lang-javascript")).javascript({ jsx: true })),
  typescript: async () => (await import("@codemirror/lang-javascript")).javascript({ typescript: true }),
  tsx: async () => react((await import("@codemirror/lang-javascript")).javascript({ typescript: true, jsx: true })),
  rust: async () => (await import("@codemirror/lang-rust")).rust(),
  // GitHub's Markdown, as Preview reads it: with plain Markdown a done task's `[x]` was drawn as a link.
  markdown: async () => { const md = await import("@codemirror/lang-markdown"); return md.markdown({ base: md.markdownLanguage, codeLanguages: blockLanguage }); },
  json: async () => (await import("@codemirror/lang-json")).json(),
  jsonc: async () => { const { language } = (await import("@codemirror/lang-json")).json(); return new LanguageSupport(language, [language.data.of({ commentTokens: { line: "//", block: { open: "/*", close: "*/" } } }), jsonComments()]); },
  css: async () => (await import("@codemirror/lang-css")).css(),
  html: async () => (await import("@codemirror/lang-html")).html(),
  python: async () => tree((await import("@codemirror/lang-python")).python()),
  go: async () => tree((await import("@codemirror/lang-go")).go()),
  java: async () => tree((await import("@codemirror/lang-java")).java()),
  c: async () => tree((await import("@codemirror/lang-cpp")).cpp()),
  cpp: async () => tree((await import("@codemirror/lang-cpp")).cpp()),
  php: async () => tree((await import("@codemirror/lang-php")).php()),
  // Without its list of words that opens while typing: Enter would take one of them.
  sql: async () => { const m = await import("@codemirror/lang-sql"); return new LanguageSupport(m.PostgreSQL.language, more); },
  yaml: async () => tree((await import("@codemirror/lang-yaml")).yaml(), keys),
  xml: async () => tree((await import("@codemirror/lang-xml")).xml()),
  scss: async () => tree((await import("@codemirror/lang-sass")).sass()),
  sass: async () => tree((await import("@codemirror/lang-sass")).sass({ indented: true })),
  less: async () => tree((await import("@codemirror/lang-less")).less()),
  vue: async () => tree((await import("@codemirror/lang-vue")).vue()),
  svelte: async () => tree((await import("@codemirror/lang-html")).html({ selfClosingTags: true })),
  kotlin: async () => stream((await clike()).kotlin, { names: FUNCTIONS }),
  csharp: async () => stream((await clike()).csharp, { names: FUNCTIONS }),
  scala: async () => stream((await clike()).scala, { names: FUNCTIONS }),
  dart: async () => stream((await clike()).dart, { names: FUNCTIONS }),
  groovy: async () => stream((await import("@codemirror/legacy-modes/mode/groovy")).groovy, { names: FUNCTIONS }),
  swift: async () => stream((await import("@codemirror/legacy-modes/mode/swift")).swift, { names: FUNCTIONS }),
  ruby: async () => stream((await import("@codemirror/legacy-modes/mode/ruby")).ruby, { names: FUNCTIONS }),
  lua: async () => stream((await import("@codemirror/legacy-modes/mode/lua")).lua, { names: FUNCTIONS }),
  r: async () => stream((await import("@codemirror/legacy-modes/mode/r")).r, { names: FUNCTIONS }),
  shell: async () => stream((await import("@codemirror/legacy-modes/mode/shell")).shell, {
    names: { def: "variableName.special" },
    shape: { opens: /(?:[{(]|\b(?:then|do|else|in)|^\s*[^()#]*\))\s*(?:#.*)?$/, closes: /^(?:[})]|(?:fi|done|esac|else|elif)\b)/ },
    data: { indentOnInput: /^\s*(?:fi|done|esac|else|elif|\})$/ },
  }),
  powershell: async () => stream((await import("@codemirror/legacy-modes/mode/powershell")).powerShell, { shape: BRACES, data: { indentOnInput: /^\s*\}$/ } }),
  haskell: async () => stream((await import("@codemirror/legacy-modes/mode/haskell")).haskell, { shape: { opens: /(?:\b(?:where|do|of|let)|=|\{)$/ } }),
  toml: async () => stream((await import("@codemirror/legacy-modes/mode/toml")).toml, { also: keys }),
  ini: async () => stream((await import("@codemirror/legacy-modes/mode/properties")).properties, { names: { def: "propertyName", quote: "string" }, data: hash, also: [keys, settingsComments] }),
  dockerfile: async () => stream((await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile),
  cmake: async () => stream((await import("@codemirror/legacy-modes/mode/cmake")).cmake, { names: FUNCTIONS, shape: BRACES, data: hash }),
  protobuf: async () => stream((await import("@codemirror/legacy-modes/mode/protobuf")).protobuf, { shape: BRACES, data: { commentTokens: { line: "//", block: { open: "/*", close: "*/" } }, indentOnInput: /^\s*\}$/ } }),
  nginx: async () => stream((await import("@codemirror/legacy-modes/mode/nginx")).nginx, { shape: BRACES, data: { ...hash, indentOnInput: /^\s*\}$/ } }),
  diff: async () => stream((await import("@codemirror/legacy-modes/mode/diff")).diff, { data: { closeBrackets: { brackets: [] } } }),
  graphql: async () => stream((await small()).graphql, { shape: BRACES }),
  hcl: async () => stream((await small()).hcl, { shape: BRACES, also: keys }),
  elixir: async () => stream((await small()).elixir, { shape: { opens: /(?:\bdo|->|\belse|[{([])$/, closes: /^(?:[})\]]|(?:end|else|rescue|catch|after)\b)/ } }),
  // A rule's lines start with a Tab, or make refuses the file.
  makefile: async () => stream((await small()).makefile, { shape: { opens: /^[^\s#=][^#=]*:[^=]*$/ } }),
  ignore: async () => stream((await small()).ignore, { data: { closeBrackets: { brackets: [] } } }),
};

/** Blocks of code inside Markdown, in the colours of the language written after the three ticks. */
const blocks = new Map<string, LanguageDescription>();
function blockLanguage(info: string): LanguageDescription | null {
  const lang = langNamed(/^[\w+#.-]+/.exec(info)?.[0] ?? "");
  if (!lang || lang === "markdown") return null;
  let d = blocks.get(lang);
  if (!d) { d = LanguageDescription.of({ name: LANG_LABEL[lang] ?? lang, load: LOADERS[lang] }); blocks.set(lang, d); }
  return d;
}

export async function loadColours(lang: Lang): Promise<Extension | null> {
  return lang ? LOADERS[lang]() : null;
}
