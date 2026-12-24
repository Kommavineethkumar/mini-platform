// Labs: Your project's commands. The command that runs one test again and no other, in the words of its own runner. Pure.
//
// It starts from the command that ran, so its folder, its settings and its options stay. When that cannot be told apart from the
// tests it named (a script with several steps), the runner is called by itself. No command is better than one that runs something else.
import { shellQuote } from "../projectCommands";
import { asSh } from "./model";
import type { FailedTest, Runner } from "./tests";

export interface OnlyCtx {
  /** What ran, as it was typed. */
  command: string | null;
  /** What the script in it runs, when that is known. */
  does?: string | null;
  windows?: boolean;
}

/** `cd here &&`, settings such as `CI=1`, and the brackets around them. */
const BEFORE = /^\(?\s*(?:cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*&&\s*)*/;
const SETTINGS = /^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"']*)\s+)*/;
/** A line that is one command and nothing else. */
const single = (s: string) => !/[;&|<>`$()\n]/.test(s);
const regex = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const EXEC: Readonly<Record<string, string>> = { npm: "npx", npx: "npx", pnpm: "pnpm exec", yarn: "yarn", bun: "bunx", bunx: "bunx" };
/** Options that take the next word with them, of any runner here. */
const TAKES = /^(?:--import|--require|-r|--loader|--experimental-loader|--conditions|-C|--env-file|--config|-c|--root|--project|-p|--package|--features|-F|--manifest-path|--target|--profile|--configuration|-tags|-timeout|-o|--options)$/;

/** The options of a command, without the names of tests and files. */
function options(words: readonly string[], drop: RegExp): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? "";
    if (w === "--") break;
    if (!w.startsWith("-")) continue;
    const pair = TAKES.test(w) || (drop.test(w) && !w.includes("="));
    if (!drop.test(w)) { out.push(w); if (pair && words[i + 1]) out.push(words[i + 1] ?? ""); }
    if (pair) i++;
  }
  return out;
}

/** The command for this test alone, or null when there is none to be sure of. */
export function onlyThis(t: Pick<FailedTest, "names" | "id" | "shown" | "line">, runner: Runner, ctx: OnlyCtx): string | null {
  const wrapped = /^sh -c '(cd .*)'$/.exec((ctx.command ?? "").trim())?.[1];
  if (wrapped !== undefined) { const inner = onlyThis(t, runner, { ...ctx, command: wrapped.replace(/'\\''/g, "'") }); return inner && asSh(inner); }
  const raw = (ctx.command ?? "").trim(), before = BEFORE.exec(raw)?.[0] ?? "", closing = before.startsWith("(") ? ")" : "";
  let rest = raw.slice(before.length);
  if (closing) rest = rest.replace(/\)\s*$/, "");
  // Of several steps the tests were the last; what the output was piped into is left out.
  rest = (rest.split("&&").pop() ?? "").split(/[|;]/)[0]?.trim() ?? "";
  const set = SETTINGS.exec(rest)?.[0] ?? "", typed = rest.slice(set.length), first = typed.split(/\s+/)[0] ?? "";
  const does = ctx.does && single(ctx.does) ? ctx.does.replace(SETTINGS, "").replace(/^cross-env\s+/, "").replace(SETTINGS, "") : null;
  const quote = (s: string) => shellQuote(s, ctx.windows);
  const whole = (line: string | null) => (line === null ? null : `${before}${set}${line}${closing}`);
  const file = t.id?.replace(/^\.\//, "") ?? null, one = (parts: (string | null)[]) => (parts.some((p) => p === null) ? null : parts.join(" "));

  /** The runner as it was called: by its own name in the line, through its script, or by itself. */
  const called = (name: string, sub: string, args: (string | null)[]): string | null => {
    const at = new RegExp(`^(.*?(?:^|[\\s/\\\\])${name})(?=\\s|$)(.*)$`).exec(typed);
    const inLine = (whole: string, tail: string) => one([whole + sub, ...options(tail.trim().split(/\s+/), /^(?:-t|--testNamePattern|--test-name-pattern|-g|--grep|--filter|--watch\w*|--ui)(?:=|$)/), ...args]);
    if (at && single(typed)) return inLine(at[1] ?? name, (at[2] ?? "").replace(new RegExp(`^${sub}(?=\\s|$)`), ""));
    const script = /^(npm|pnpm|yarn|bun)(?:\s+run)?\s+[^\s-]\S*/.exec(typed)?.[0];
    // A script that is just the runner keeps its options that way.
    if (script && does && new RegExp(`^(?:\\S+/)?${name}(?:\\s|$)`).test(does)) return one([script + (first === "npm" ? " --" : ""), ...args]);
    return one([`${EXEC[first] ?? "npx"} ${name}${sub}`, ...args]);
  };

  switch (runner) {
    case "vitest":
    case "jest": {
      if (!file) return null;
      const f = quote(file), name = t.names[0] === t.id ? null : quote(`^${t.names.map(regex).join(runner === "vitest" ? "( >)? " : " ")}$`); // newer versions put the sign between the names
      if (name === null && t.names[0] !== t.id) return null;
      return whole(called(runner, runner === "vitest" ? " run" : "", [f, ...(name ? ["-t", name] : [])]));
    }
    case "playwright": {
      const [project = "", at = ""] = (t.id ?? "").split("\n");
      return at ? whole(called("playwright", " test", [quote(at), ...(project ? [`--project=${quote(project)}`] : [])])) : null;
    }
    case "node": {
      if (!file) return null;
      const from = does && /^node\s/.test(does) ? does : /^node\s/.test(typed) && single(typed) ? typed : "node --test";
      const opts = options(from.split(/\s+/).slice(1), /^--(?:test$|test-(?:name-pattern|skip-pattern|only|reporter|reporter-destination)|watch)/);
      const name = quote(`${regex(t.names[t.names.length - 1] ?? "")}$`);
      return whole(one(["node", ...opts, "--test", name && `--test-name-pattern=${name}`, quote(file)]));
    }
    case "bun": {
      const name = quote(`${regex(t.names.join(" "))}$`);
      return file && name ? whole(one(["bun test", quote(file.includes("/") ? file : `./${file}`), "-t", name])) : null;
    }
    case "pytest": {
      const run = /^(.*?\bpytest)(?=\s|$)/.exec(typed)?.[1] ?? /^(.*?\bpytest)(?=\s|$)/.exec(does ?? "")?.[1] ?? "python3 -m pytest";
      return t.id && single(run) ? whole(one([run, quote(t.id)])) : null;
    }
    case "cargo": {
      const [target = "", name = ""] = (t.id ?? "").split("\n"), word = quote(name);
      if (!name || !word || target === "--doc") return null;
      const m = /^cargo\s+(?:\+\S+\s+)?(?:t|test)(?=\s|$)(.*)$/.exec(typed);
      const opts = m && single(typed) ? options((m[1] ?? "").trim().split(/\s+/), /^--(?:lib|bins?|tests?|examples?|benches|all-targets|doc|no-fail-fast)(?:=|$)/) : [];
      return whole(one(["cargo test", ...opts, ...(target ? [target] : []), word, "-- --exact"]));
    }
    case "go": {
      if (!t.id) return null;
      const m = /^go\s+test(?=\s|$)(.*)$/.exec(typed), opts = m && single(typed) ? options((m[1] ?? "").trim().split(/\s+/), /^-(?:run|v|count)(?:=|$)/) : [];
      const run = quote(t.names.map((n) => `^${regex(n)}$`).join("/"));
      return whole(one(["go test", ...opts, "-run", run, quote(t.id)]));
    }
    case "phpunit": {
      const id = /^(.+?::\w+(?:@[\w -]+?)?)(?: with data|$)/.exec(t.id ?? "")?.[1];
      // A row of data is asked for as `test@row`, which PHPUnit reads itself; any other name is a pattern.
      const name = id && quote(id.includes("@") ? id : `${regex(id)}$`);
      const run = /^(\S*phpunit)(?=\s|$)/.exec(typed)?.[1] ?? "vendor/bin/phpunit";
      return name && t.shown ? whole(one([run, "--filter", name, quote(t.shown)])) : null;
    }
    case "rspec": {
      const run = /^((?:bundle exec )?\S*rspec)(?=\s|$)/.exec(typed)?.[1] ?? "bundle exec rspec";
      return t.id ? whole(one([run, quote(t.id)])) : null;
    }
    case "tap": return null;
  }
}
