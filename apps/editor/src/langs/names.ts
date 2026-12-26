// Which language a file is written in, from its name or its first line, and what each one is called. No imports: the worker
// bundles it, and the Editor needs it before anything else of CodeMirror is there. The colours themselves are in load.ts.

/** Language, what people call it, the endings it goes by (the usual one first), and whole file names. */
const TABLE = [
  ["javascript", "JavaScript", "js mjs cjs"],
  ["jsx", "JSX", "jsx"],
  ["typescript", "TypeScript", "ts mts cts"],
  ["tsx", "TSX", "tsx"],
  ["rust", "Rust", "rs"],
  ["markdown", "Markdown", "md markdown mdx"],
  ["json", "JSON", "json webmanifest geojson jsonl ndjson ipynb har", ".prettierrc .babelrc .eslintrc composer.lock pipfile.lock"],
  ["jsonc", "JSON with comments", "jsonc json5 code-workspace", "tsconfig.json jsconfig.json"],
  ["css", "CSS", "css pcss"],
  ["html", "HTML", "html htm xhtml"],
  ["python", "Python", "py pyi pyw bzl star", "sconstruct sconscript build.bazel"],
  ["go", "Go", "go", "go.mod go.work"],
  ["java", "Java", "java"],
  ["kotlin", "Kotlin", "kt kts"],
  ["swift", "Swift", "swift"],
  ["c", "C", "c h"],
  ["cpp", "C++", "cpp cc cxx hpp hh hxx inl ino"],
  ["csharp", "C#", "cs csx"],
  ["php", "PHP", "php phtml"],
  ["ruby", "Ruby", "rb rake gemspec ru", "gemfile rakefile podfile fastfile brewfile guardfile vagrantfile"],
  ["lua", "Lua", "lua"],
  ["shell", "Shell script", "sh bash zsh fish ksh bats command", ".bashrc .bash_profile .bash_login .bash_logout .bash_aliases .profile .zshrc .zprofile .zshenv .zlogin .kshrc .envrc"],
  ["powershell", "PowerShell", "ps1 psm1 psd1"],
  ["sql", "SQL", "sql psql ddl"],
  ["yaml", "YAML", "yaml yml", ".clang-format .clang-tidy"],
  ["toml", "TOML", "toml", "cargo.lock poetry.lock uv.lock pipfile"],
  ["ini", "Settings file", "ini cfg conf env properties service desktop", ".env .editorconfig .gitconfig .gitmodules .npmrc .yarnrc .flake8 .pylintrc .coveragerc"],
  ["dockerfile", "Dockerfile", "dockerfile containerfile", "dockerfile containerfile"],
  ["makefile", "Makefile", "mk mak make", "makefile gnumakefile kbuild"],
  ["cmake", "CMake", "cmake", "cmakelists.txt"],
  ["scss", "SCSS", "scss"],
  ["sass", "Sass", "sass"],
  ["less", "Less", "less"],
  ["vue", "Vue", "vue"],
  ["svelte", "Svelte", "svelte"],
  ["xml", "XML", "xml svg xsd xsl xslt plist csproj fsproj vbproj props targets rss atom wsdl xaml resx storyboard xib"],
  ["graphql", "GraphQL", "graphql gql graphqls"],
  ["protobuf", "Protobuf", "proto"],
  ["diff", "Changes (diff)", "diff patch rej"],
  ["r", "R", "r", ".rprofile"],
  ["dart", "Dart", "dart"],
  ["scala", "Scala", "scala sc sbt"],
  ["groovy", "Groovy", "groovy gradle", "jenkinsfile"],
  ["haskell", "Haskell", "hs"],
  ["elixir", "Elixir", "ex exs", "mix.lock"],
  ["hcl", "Terraform", "tf tfvars hcl nomad", ".terraform.lock.hcl"],
  ["nginx", "nginx", "nginx nginxconf", "nginx.conf"],
  ["ignore", "Ignore list", "gitignore", ".gitattributes codeowners"],
] as const;

export type Lang = (typeof TABLE)[number][0] | null;

export const LANG_LABEL: Record<string, string> = {};
/** The ending a new file in this language gets. */
export const LANG_EXT: Record<string, string> = {};
const BY_EXT = new Map<string, Lang>(), BY_NAME = new Map<string, Lang>();
for (const [lang, label, exts, names] of TABLE as readonly (readonly [Exclude<Lang, null>, string, string, string?])[]) {
  LANG_LABEL[lang] = label;
  exts.split(" ").forEach((e, i) => { if (!i) LANG_EXT[lang] = e; BY_EXT.set(e, lang); });
  for (const n of names?.split(" ") ?? []) BY_NAME.set(n, lang);
}

/** What a `#!` line runs, where the word is not a language or an ending already. */
const RUNS: Record<string, Lang> = { node: "javascript", nodejs: "javascript", bun: "typescript", deno: "typescript", "ts-node": "typescript", dash: "shell", ash: "shell", pwsh: "powershell", rscript: "r", runghc: "haskell", runhaskell: "haskell", make: "makefile", osascript: null };
/** Other words for a language, as people write them on a block of code. */
const WORDS: Record<string, Lang> = { ...RUNS, golang: "go", "c++": "cpp", "c#": "csharp", docker: "dockerfile", terraform: "hcl", shellscript: "shell", console: "shell", dotenv: "ini", proto3: "protobuf", postgresql: "sql", mysql: "sql", sqlite: "sql", viml: null };

/** A language by any name it goes by ("python", "py", "Golang", "c++"), or null. */
export function langNamed(word: string): Lang {
  const w = word.trim().toLowerCase();
  if (Object.hasOwn(WORDS, w)) return WORDS[w] ?? null;
  return Object.hasOwn(LANG_LABEL, w) ? w as Lang : BY_EXT.get(w) ?? null;
}

/** The language a file with no telling name says on its first line. */
function langOfFirstLine(text: string): Lang {
  const end = text.indexOf("\n"), line = text.slice(0, Math.min(end < 0 ? text.length : end, 200)).replace(/^\ufeff/, "");
  if (line.startsWith("<?xml")) return "xml";
  if (line.startsWith("<?php")) return "php";
  // `#!/usr/bin/env -S python3 -u`, `#!/bin/sh -e`: the program's own name, without its version.
  const run = /^#!\s*(\S+)(?:\s+(?:-\S+\s+|\w+=\S+\s+)*(\S+))?/.exec(line);
  if (!run) return null;
  const program = (run[1] ?? "").split("/").pop() ?? "", word = program === "env" ? (run[2] ?? "").split("/").pop() ?? "" : program;
  return langNamed(word.replace(/[\d.]+$/, ""));
}

/** The language of a file by its name. `text`, when it is known, decides for a file whose name says nothing. */
export function langOf(name: string, text?: string): Lang {
  const n = name.slice(name.lastIndexOf("/") + 1).toLowerCase(), known = BY_NAME.get(n);
  if (known) return known;
  // Dockerfile.dev, Makefile.am, .env.local, .dockerignore, tsconfig.build.json.
  if (/^(docker|container)file\./.test(n)) return "dockerfile";
  if (/^\.env\./.test(n)) return "ini";
  if (/^\..*ignore$/.test(n)) return "ignore";
  if (/^[tj]sconfig\..*\.json$/.test(n)) return "jsonc";
  const dot = n.lastIndexOf("."), byEnd = dot > 0 ? BY_EXT.get(n.slice(dot + 1)) : undefined;
  if (byEnd) return byEnd;
  if (/^(gnu)?makefile\./.test(n)) return "makefile";
  return dot <= 0 && text ? langOfFirstLine(text) : null;
}

/** Kinds of file with no colours of their own, by their ending: still named, not all called plain text. */
const KIND_LABEL: Record<string, string> = { csv: "CSV", tsv: "TSV", log: "Log" };
export const kindLabel = (name: string, lang: Lang): string => (lang && LANG_LABEL[lang]) || KIND_LABEL[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] || "Plain text";
