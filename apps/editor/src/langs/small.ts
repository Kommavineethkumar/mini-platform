// Colours for the kinds of file CodeMirror has no package for: GraphQL, Elixir, Terraform, makefiles and ignore lists. Each is
// a few rules read from left to right, enough to tell names, words, text and comments apart. Never a real parser.
import type { StreamParser, StringStream } from "@codemirror/language";

type Style = string | null;
interface Rules {
  name: string;
  line?: RegExp;
  /** A comment over several lines. */
  block?: readonly [string, string];
  /** Texts by what opens and closes them, the longest first. `lines`: may go on over several lines. */
  texts?: readonly { open: string; close?: string; lines?: boolean; style?: string }[];
  words?: Record<string, Style>;
  word?: RegExp;
  /** Tried in order before anything else but a comment and a text. `start`: only at the start of a line, after white space. */
  rules?: readonly { is: RegExp; style: Style; start?: boolean }[];
  comments: { line?: string; block?: { open: string; close: string } };
  closers?: RegExp;
}
interface State { until: string | null; style: Style; lines: boolean }

const NUMBER = /^-?(?:0[xob][\da-f_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)/i;

function through(s: StringStream, st: State): Style {
  const style = st.style;
  while (!s.eol()) {
    if (st.until && s.match(st.until)) { st.until = null; return style; }
    if (s.next() === "\\") s.next();
  }
  if (!st.lines) st.until = null;
  return style;
}

function small(r: Rules): StreamParser<State> {
  const word = r.word ?? /^[\p{L}_][\p{L}\p{N}_]*/u;
  return {
    name: r.name,
    startState: () => ({ until: null, style: null, lines: false }),
    copyState: (s) => ({ ...s }),
    token(s, st) {
      if (st.until) return through(s, st);
      const start = s.sol();
      if (s.eatSpace() && s.eol()) return null;
      if (r.block && s.match(r.block[0])) { st.until = r.block[1]; st.style = "comment"; st.lines = true; return through(s, st); }
      if (r.line && s.match(r.line)) { s.skipToEnd(); return "comment"; }
      for (const rule of r.rules ?? []) if ((!rule.start || start || !s.string.slice(0, s.start).trim()) && s.match(rule.is)) return rule.style;
      for (const t of r.texts ?? []) if (s.match(t.open)) { st.until = t.close ?? t.open; st.style = t.style ?? "string"; st.lines = !!t.lines; return through(s, st); }
      if (s.match(NUMBER)) return "number";
      const w = s.match(word) as RegExpMatchArray | null;
      if (w) { const own = r.words?.[w[0]]; return own !== undefined ? own : r.words?.["*"] ?? null; }
      s.next();
      return null;
    },
    languageData: { commentTokens: r.comments, ...(r.closers ? { indentOnInput: r.closers } : {}) },
  };
}

const each = (words: string, style: Style): Record<string, Style> => Object.fromEntries(words.split(" ").map((w) => [w, style]));

export const graphql = small({
  name: "graphql",
  line: /^#/,
  texts: [{ open: '"""', lines: true }, { open: '"' }],
  words: { ...each("query mutation subscription fragment on type interface union enum input scalar schema directive extend implements repeatable", "keyword"), ...each("true false null", "atom"), ...each("Int Float String Boolean ID", "variableName.standard") },
  rules: [{ is: /^@[\w]+/, style: "meta" }, { is: /^\$[\w]+/, style: "variableName.special" }, { is: /^[A-Za-z_]\w*(?=\s*:)/, style: "propertyName" }, { is: /^(?!(?:Int|Float|String|Boolean|ID)\b)[A-Z]\w*/, style: "typeName" }],
  comments: { line: "#" }, closers: /^\s*[}\])]$/,
});

export const elixir = small({
  name: "elixir",
  line: /^#/,
  texts: [{ open: '"""', lines: true }, { open: "'''", lines: true }, { open: '"', lines: true }, { open: "'" }, { open: "~r/", close: "/", style: "regexp" }, { open: "~w(", close: ")", lines: true }, { open: "~s(", close: ")", lines: true }, { open: '~H"""', close: '"""', lines: true }],
  words: { ...each("def defp defmodule defmacro defmacrop defstruct defprotocol defimpl defguard defguardp defdelegate defexception do end fn if unless else case cond with for when in and or not try catch rescue after raise throw receive import alias require use quote unquote super", "keyword"), ...each("true false nil", "atom"), ...each("self __MODULE__ __ENV__ __DIR__", "variableName.standard") },
  word: /^[\p{L}_][\p{L}\p{N}_]*[?!]?/u,
  rules: [
    { is: /^@(?:module)?doc\b|^@[a-z_]\w*/, style: "meta" },
    { is: /^:(?:[a-zA-Z_][\w@]*[?!]?|"(?:[^"\\]|\\.)*")/, style: "atom" },
    { is: /^[a-z_]\w*[?!]?:(?=\s)/, style: "atom" },
    { is: /^\?\\?./, style: "string" },
    { is: /^[A-Z]\w*(?:\.[A-Z]\w*)*/, style: "typeName" },
    { is: /^(?!(?:def|defp|defmodule|defmacro|if|unless|case|cond|with|for|fn|when|in|and|or|not|raise|throw|import|alias|require|use|quote|unquote)\b)[a-z_]\w*[?!]?(?=\()/, style: "variableName.function" },
  ],
  comments: { line: "#" }, closers: /^\s*(?:end|else|rescue|catch|after|[}\])])$/,
});

export const hcl = small({
  name: "hcl",
  line: /^(?:#|\/\/)/,
  block: ["/*", "*/"],
  texts: [{ open: '"' }],
  words: { ...each("for in if else endif endfor", "keyword"), ...each("true false null", "atom"), ...each("string number bool any list map set object tuple", "variableName.standard") },
  word: /^[\p{L}_][\p{L}\p{N}_-]*/u,
  rules: [
    { is: /^(?:resource|data|variable|output|module|provider|terraform|locals|backend|required_providers|dynamic|provisioner|lifecycle|moved|import|check|job|group|task|source|build|packer|plugin|service)\b(?=\s*(?:"[^"]*"\s*)*\{)/, style: "keyword", start: true },
    { is: /^[\w-]+(?=\s*=(?!=))/, style: "propertyName", start: true },
    { is: /^[a-z]\w*(?=\()/, style: "variableName.function" },
    { is: /^(?:var|local|module|data|each|count|self|path)(?=\.)/, style: "variableName.special" },
  ],
  comments: { line: "#", block: { open: "/*", close: "*/" } }, closers: /^\s*[}\])]$/,
});

export const makefile = small({
  name: "makefile",
  line: /^#/,
  texts: [{ open: '"' }, { open: "'" }],
  rules: [
    { is: /^-?(?:include|sinclude|define|endef|ifeq|ifneq|ifdef|ifndef|else|endif|export|unexport|override|vpath)\b/, style: "keyword", start: true },
    { is: /^\.[A-Z_]+(?=\s*:)/, style: "meta", start: true },
    { is: /^[^\s:#=$][^:#=$]*(?=::?(?!=))/, style: "variableName.function", start: true },
    { is: /^[\w.-]+(?=\s*(?:[:?+!]|::)?=)/, style: "propertyName", start: true },
    { is: /^\$(?:[@%<?^+*|$]|\([@%<?^+*][DF]\))/, style: "atom" },
    { is: /^\$\((?:subst|patsubst|strip|findstring|filter|filter-out|sort|word|wordlist|words|firstword|lastword|dir|notdir|suffix|basename|addsuffix|addprefix|join|wildcard|realpath|abspath|if|or|and|foreach|call|value|eval|origin|flavor|shell|error|warning|info)(?=\s)/, style: "variableName.standard" },
    { is: /^\$[({][\w.-]+[)}]/, style: "variableName.special" },
    { is: /^[@+-](?=\S)/, style: "meta", start: true },
  ],
  comments: { line: "#" },
});

export const ignore = small({
  name: "ignore",
  line: /^#/,
  rules: [{ is: /^!/, style: "keyword", start: true }, { is: /^\*+/, style: "atom" }, { is: /^[^\s*#!]+/, style: null }],
  comments: { line: "#" },
});
