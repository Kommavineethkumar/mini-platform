// "It worked before" (part of Labs, What to do after a command fails): which commands say something about the code when they pass,
// and where the same words mean the same command. `ls` and `git status` pass whatever the code is. Pure.

const set = (words: string) => new Set(words.split(" "));
/** Runs what the project names itself: every script counts, but not what puts packages in, sends them out or never ends. */
const MANAGERS = set("npm pnpm yarn bun");
const NOT_SCRIPTS = set("install i add remove rm uninstall un update up upgrade ci init create publish pack link unlink login logout whoami config cache audit outdated ls list view info why help set get prune dedupe start dev serve preview import patch store version owner access search fund doctor exec dlx x");
const WITH_VALUE = set("-C --dir --cwd --prefix --filter -F --workspace -w");
/** Stand in front of the command itself. */
const BEFORE = set("npx bunx pnpx time command nice env uvx");
/** Their second word says whether they check something. */
const WITH_VERB: Readonly<Record<string, ReadonlySet<string>>> = {
  cargo: set("test t check c build b clippy nextest run r bench fmt doc"), go: set("test build vet run generate"), deno: set("test check lint task run bench fmt"),
  dotnet: set("test build run format"), swift: set("test build run"), mix: set("test compile credo dialyzer format run"), zig: set("build test run"), dart: set("test analyze compile run format"),
  flutter: set("test analyze build"), bazel: set("test build run"), buck2: set("test build run"), rails: set("test"), docker: set("build"), uv: set("run"), poetry: set("run"), pdm: set("run"), hatch: set("run test"), pipenv: set("run"), rye: set("run test lint"), bundle: set("exec"),
};
/** Hand on to the command after their verb. */
const HANDS_ON = new Set(["uv run", "poetry run", "pdm run", "hatch run", "pipenv run", "rye run", "bundle exec"]);
const TOOLS = set(`make gmake just task rake nox tox ninja cmake ctest meson scons mvn mvnw gradle gradlew sbt lein ant msbuild xcodebuild tsc tsgo vue-tsc svelte-check eslint oxlint biome prettier dprint stylelint vitest jest mocha ava tap cypress playwright wdio karma
 webpack vite rollup esbuild tsup turbo nx lerna parcel swc babel astro next nuxt knip madge pytest py.test mypy pyright basedpyright ruff flake8 pylint black isort bandit unittest rspec rubocop minitest standardrb sorbet srb phpunit pest phpstan psalm phpcs
 golangci-lint staticcheck gofmt govulncheck gotestsum shellcheck shfmt bats hadolint actionlint yamllint markdownlint ansible-lint tflint clang clang-tidy clang-format gcc g++ cc c++ rustc javac kotlinc scalac ghc cabal stack elm opam dune luacheck busted sqlfluff buf`.replace(/\s+/g, " "));
/** With a file to run, a script. */
const RUNS_FILE = set("node python python3 py ruby perl php bash sh zsh fish tsx ts-node lua Rscript julia pwsh powershell");
/** A tool that goes on until it is stopped, or that opens something, never "passes". */
const GOES_ON = /(?:^|\s)(?:--watch(?:All)?(?!=false)|-w|--ui|--serve|dev|serve|preview)(?=\s|$)/;

/** The words of one command, quotes taken off. */
const wordsOf = (part: string): string[] => [...part.matchAll(/(?:[^\s"']|"(?:\\.|[^"\\])*"|'[^']*')+/g)].map((m) => m[0].replace(/["']/g, ""));

function partChecks(words: string[]): boolean {
  let w = words;
  while (w[0] !== undefined && (/^\w+=/.test(w[0]) || BEFORE.has(w[0]) || (w[0].startsWith("-") && w !== words))) w = w.slice(1);
  // `pnpm --filter shop test`: the word after such an option is its own.
  if (MANAGERS.has(w[0] ?? "")) w = w.filter((x, i) => !WITH_VALUE.has(x) && !WITH_VALUE.has(w[i - 1] ?? ""));
  const [first = "", ...rest] = w, name = first.split("/").at(-1)?.replace(/\.(?:exe|cmd|bat|ps1)$/i, "") ?? "", verb = rest.find((x) => !x.startsWith("-") && !x.startsWith("+")) ?? "";
  if (MANAGERS.has(name)) return verb === "run" || verb === "run-script" ? !/^(?:start|dev|serve|preview|watch)(?::|$)/.test(rest.slice(rest.indexOf(verb) + 1).find((x) => !x.startsWith("-")) ?? "dev") : verb === "exec" || verb === "dlx" || verb === "x" ? partChecks(rest.slice(rest.indexOf(verb) + 1)) : !!verb && !NOT_SCRIPTS.has(verb);
  if (HANDS_ON.has(`${name} ${verb}`)) return partChecks(rest.slice(rest.indexOf(verb) + 1));
  const verbs = Object.hasOwn(WITH_VERB, name) ? WITH_VERB[name] : undefined;
  if (verbs) return verbs.has(verb);
  if (TOOLS.has(name)) return !rest.some((x) => x === "--version" || x === "--help");
  if (RUNS_FILE.has(name)) return !!verb || rest.includes("--test") || rest.includes("-m");
  // A script by its path: ./check.sh, scripts/test
  return (first.includes("/") && !/^\/(?:usr\/|s?bin\/)/.test(first)) || /\.(?:sh|bash|py|rb|mjs|cjs|js|ts|ps1|bat|cmd)$/.test(first);
}

/** Whether passing says that the code is fine, as far as the words of the command tell. */
export function checksSomething(command: string): boolean {
  const bare = command.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, (q) => "x".repeat(q.length));
  // Its exit code would be another command's, or say nothing: `npm test | tee log`, `npm test || true`, `npm test &`.
  if (!command.trim() || /\||(?<![&>])&(?![&>])/.test(bare) || GOES_ON.test(bare)) return false;
  // Of `a; b` only the last one's code is known.
  const cut = Math.max(bare.lastIndexOf(";"), bare.lastIndexOf("\n")), last = command.slice(cut + 1), lastBare = bare.slice(cut + 1);
  const parts: string[] = [];
  let from = 0;
  for (const m of lastBare.matchAll(/&&/g)) { parts.push(last.slice(from, m.index)); from = m.index + 2; }
  parts.push(last.slice(from));
  return parts.some((p) => partChecks(wordsOf(p)));
}

/** One spelling for a command: the Editor runs "npm run test" where a person types "npm test" or "npm t". */
export const spelled = (command: string): string => command.trim().replace(/^(npm|pnpm|yarn)\s+(?:run\s+|run-script\s+)?(?:test|t)(?=\s|$)/, "$1 test");

const UPWARDS: Readonly<Record<string, readonly string[]>> = {
  npm: ["package.json"], pnpm: ["package.json"], yarn: ["package.json"], bun: ["package.json"], cargo: ["Cargo.toml"], just: ["justfile", "Justfile", ".justfile"],
};
/** Tools that look for their project upwards do the same from any folder of it: the files that mark where that is. Null: the folder itself counts. */
export function looksUpFor(command: string): readonly string[] | null {
  const name = wordsOf(command)[0] ?? "";
  return /[;&\n]/.test(command) || !Object.hasOwn(UPWARDS, name) ? null : UPWARDS[name] ?? null;
}
