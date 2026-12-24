// What servers, bundlers and watchers print while they keep running, beside what problems.ts reads of everyone: Vite, webpack, Next
// and the compilers under them, stacks of handled errors in Node, Ruby and Go. For `problemReader` (its `live.also`). It is a part of
// its own because it is loaded only once something that keeps running is read. The same rule holds: a wrong row is worse than none,
// so each format is matched by its own words, and a place without a message says nothing. Pure: no DOM, no SDK.
import { NOT_YOURS as PACKAGES, type AddProblem } from "./problems";

/** ... and Go's modules, Ruby's gems, Go's and Ruby's own files where a version manager keeps them. */
const NOT_YOURS = new RegExp(`${PACKAGES.source}|/go/pkg/mod/|/gems/[\\w.-]+-\\d|/lib/ruby/|/(?:libexec|go[\\d.]*)/src/`);
const F = String.raw`((?:[^\s:|"'<>()]*\/)?[^\s:|"'<>()\/]+\.[A-Za-z]\w{0,9})`;
/** ... with a space or a bracket in it ("app/(shop)/page.tsx"), where something else says where it ends. */
const G = String.raw`([^\s:|"'<>][^:|"<>]*?\.[A-Za-z]\w{0,9})`;
const re = (s: string) => new RegExp(s);

const VITE = /\[vite\](?: \(\w+\))? (?:Internal server error|Pre-transform error|Error when evaluating SSR module [^\s:]+): (.+)$/;
const PLUGIN = /^(?:\w*Error: )?\[(?:plugin[: ])?(?:vite|postcss|rollup|unplugin|vue|svelte)[\w:@/.-]*\] (.+)$/;
const PLACE = re(String.raw`^\s+File: ${G}(?:\?[^:]*)?:(\d+):(\d+)$`);
/** esbuild's own words, as Vite, tsx and others pass them on: "/w/a.ts:1:23: ERROR: Expected …". */
const ESBUILD = re(String.raw`^${G}:(\d+):(\d+): ERROR: (.+)$`);
/** Babel: "SyntaxError: /w/src/App.js: Unexpected token (5:10)". */
const BABEL = re(String.raw`^(?:\w*Error: )?${G}: (.+?)\.? \((\d+):(\d+)\)$`);
const WEBPACK = re(String.raw`^(?:\[\w[\w-]*\] )?ERROR in ${G}(?:(?:[ :](\d+):(\d+)(?:-\d+(?::\d+)?)?)|\((\d+),(\d+)\))?$`);
const TS_LOADER = re(String.raw`^\s*${F} (\d+):(\d+)(?:-\d+(?::\d+)?)?$`);
/** Next: " ⨯ ./app/page.tsx:4:10", "error - ./pages/index.js:3:0", or after "Failed to compile" the place alone. */
const NEXT = re(String.raw`^(?:\s*⨯ |error - )?(\.\/${G.slice(1)}(?::(\d+):(\d+))?$`);
/** The place Next worked out itself, above a stack that names other lines. */
const NEXT_AT = re(String.raw`^\s*⨯ ${G} \((\d+):(\d+)\) @ `);
/** swc, Oxc and others draw a box: "╭─[/w/app/page.tsx:4:1]", and say what it is above it. */
const BOX = re(String.raw`^\s*(?:╭─+|,-+)\[\s?${G}:(\d+):(\d+)\s?\]`);
const BOX_SAYS = /^\s*(?:Error:\s+|⨯ )?(?:[×✖] |\[\w+_ERROR\] (?:Error: )?)(.+)$/;
const FRAME = re(String.raw`^\s+at (?:async )?(?:.*? \()?(?:file:\/\/)?${G}:(\d+):(\d+)\)?$`);
const ANY_FRAME = /^\s+at \S/;
const JS_NAMES = /(?:^|[\s:[])((?:[A-Z]\w*)?(?:Error|Exception)(?: \[\w+\])?: .+)$/;
const CAUSE = /^\s+\[(?:cause|errors)\]:/;
const GO_PANIC = /(?:^|: )(?:panic(?: serving \S+)?|fatal error): (.+?)(?: \[recovered\])?$/;
const GO_AT = re(String.raw`^\s+${G}:(\d+)(?: \+0x[\da-f]+)?$`);
/** Rails in development: "NameError (undefined local variable …):", an empty line, "app/controllers/a.rb:7:in 'index'". */
const RAILS = /^(?:\[[\w-]+\] )?([A-Z]\w*(?:::\w+)*) \((.+)\):$/;
const RUBY_AT = re(String.raw`^\s*(?:\[[\w-]+\] )?${G.replace("[A-Za-z]\\w{0,9}", "(?:rb|erb|haml|slim|rake)")}:(\d+)(?::in .+)?$`);
const RUBY = re(String.raw`^${F.replace("[A-Za-z]\\w{0,9}", "rb")}:(\d+):in [\`'].+?': (.+) \(([A-Z][\w:]*)\)$`);

/** A message is only waited for, and a place for its message, this many lines. */
const PATIENCE = 12;
/** The columns these count from 0. */
const col = (c: string | undefined): string => (c ? String(Number(c) + 1) : "");
/** Without the place it repeats, and without what only the bundler knows itself by. */
const tidy = (s: string): string => s.replace(/^(?:\[[\w:@/ .-]+\] )+/, "").replace(/^\/\S+?:(?:\d+:\d+:)? /, "").replace(/ \((?:\d+:\d+|x\d+)\)$/, "").replace(/^Module not found: Error: /, "Module not found: ").trim();

export function liveFormats(add: AddProblem): (line: string, at: string | null) => boolean {
  /** Said, and its place is to come. */
  let says: { text: string; age: number } | null = null;
  /** Named, and what is wrong there is to come. */
  let place: { file: string; line: string; col: string; age: number; trace: boolean } | null = null;
  let stack: { text: string; found: boolean } | null = null, thrown: { text: string; age: number } | null = null, before = "", quiet = false;
  /** Lines since "Failed to compile", under which a place stands alone. */
  let failed = Number.POSITIVE_INFINITY;
  let dump: { text: string; age: number; go: boolean } | null = null;

  const put = (at: string | null, text: string, where: NonNullable<typeof place>) => add(at, where.file, where.line, where.col, "error", tidy(text), where.trace);
  const compiler = (l: string, at: string | null): boolean => {
    let m = VITE.exec(l) ?? PLUGIN.exec(l);
    if (m) {
      const text = m[1] ?? "", b = BABEL.exec(text);
      place = null; quiet = false;
      says = /^Transform failed with \d+ errors?:/.test(text) ? null : { text: b?.[2] ?? text, age: 0 };
      return true;
    }
    m = PLACE.exec(l);
    if (m) {
      if (says) add(at, m[1] ?? "", m[2] ?? "", col(m[3]), "error", tidy(says.text), false);
      says = null; quiet = true; // the stack under it is the bundler's
      return true;
    }
    m = ESBUILD.exec(l);
    if (m) { add(at, m[1] ?? "", m[2] ?? "", col(m[3]), "error", tidy(m[4] ?? ""), false); says = place = null; quiet = true; return true; }
    m = NEXT_AT.exec(l);
    if (m) { place = { file: m[1] ?? "", line: m[2] ?? "", col: m[3] ?? "", age: 0, trace: true }; quiet = true; return true; }
    m = BOX.exec(l);
    if (m) {
      const text = says?.text;
      if (text) add(at, m[1] ?? "", m[2] ?? "", m[3] ?? "", "error", text, false);
      says = place = null;
      return true;
    }
    failed = /^\s*(?:⨯ )?Failed to compile\b/.test(l) ? 0 : failed + 1;
    m = WEBPACK.exec(l) ?? (failed <= PATIENCE || !l.startsWith("./") ? NEXT.exec(l) : null);
    if (m) { place = { file: m[1] ?? "", line: m[2] ?? m[4] ?? "", col: m[2] ? col(m[3]) : m[5] ?? "", age: 0, trace: false }; says = null; quiet = true; return true; }
    m = BABEL.exec(l);
    if (m) { add(at, m[1] ?? "", m[3] ?? "", col(m[4]), "error", tidy(m[2] ?? ""), false); says = place = null; quiet = true; return true; }
    m = BOX_SAYS.exec(l);
    if (m) { says = { text: m[1] ?? "", age: 0 }; return true; }
    if (says && ++says.age > PATIENCE) says = null;
    if (!place || !l.trim()) return false;
    m = TS_LOADER.exec(l);
    if (m) { place.line = m[2] ?? ""; place.col = col(m[3]); return true; }
    if (++place.age > PATIENCE) { place = null; return false; }
    if (/^\s*(?:Module build failed\b|Error:$|⨯$)/.test(l)) return true;
    const text = l.replace(/^\s*⨯ /, "").trim(), inside = /\((\d+):(\d+)\)$/.exec(text);
    if (!place.line && inside) { place.line = inside[1] ?? ""; place.col = col(inside[2]); }
    if (place.line) put(at, text, place);
    if (place.line) place = null; // no line in it: what follows may still name one
    return true;
  };

  const traces = (l: string, at: string | null): boolean => {
    if (ANY_FRAME.test(l)) {
      if (!stack) stack = { text: (thrown?.text ?? VITE.exec(before)?.[1] ?? before).replace(/^\s*⨯ /, ""), found: quiet };
      const m = stack.found ? null : FRAME.exec(l), file = m?.[1] ?? "";
      if (m && !NOT_YOURS.test(file) && stack.text) { stack.found = true; add(at, file, m[2] ?? "", m[3] ?? "", "error", tidy(stack.text), true); }
      return true;
    }
    if (stack) { stack = null; quiet = false; thrown = null; }
    if (CAUSE.test(l)) { quiet = true; return true; }
    let m = JS_NAMES.exec(l);
    if (m) { thrown = { text: m[1] ?? "", age: 0 }; if (!/^\s/.test(l)) quiet = false; } else if (thrown && ++thrown.age > PATIENCE) thrown = null;
    if (l.trim()) before = l.trim();
    m = RUBY.exec(l);
    if (m) { if (!NOT_YOURS.test(m[1] ?? "")) add(at, m[1] ?? "", m[2] ?? "", "", "error", `${m[4]}: ${m[3]}`, true); return true; }
    m = RAILS.exec(l);
    if (m) { dump = { text: `${m[1]}: ${m[2]}`, age: 0, go: false }; return true; }
    m = GO_PANIC.exec(l);
    if (m) { dump = { text: m[1] ?? "", age: 0, go: true }; return true; }
    if (!dump) return false;
    m = (dump.go ? GO_AT : RUBY_AT).exec(l);
    if (m && (!dump.go || /\.go$/.test(m[1] ?? ""))) {
      if (!NOT_YOURS.test(m[1] ?? "")) { add(at, m[1] ?? "", m[2] ?? "", "", "error", dump.text, true); dump = null; }
      return true;
    }
    if (++dump.age > PATIENCE * 4) dump = null;
    return false;
  };

  return (l, at) => {
    const theirs = compiler(l, at);
    return traces(l, at) || theirs;
  };
}
