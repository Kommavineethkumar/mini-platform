// Labs: Sessions by what they are doing. What a command line is, in words people use: `pnpm dev` is a dev server, `npx vitest` is
// tests, `ssh build-box` is being on build-box. Pure and table-driven: no DOM, no SDK, so Terminal's worker uses it too.
//
// It only ever reads the line. A command it does not know is called by its program and the plain words after it ("make deploy"),
// never by its options or their values, and a line that looks like it carries a secret by its program alone: a title is shown on
// tabs, in Mini's sidebar and in the launcher, where nobody expects a password.
import { AGENTS, KNOWN_AGENT_IDS } from "../agents";
import { isSecretLine } from "../history";

export type Kind = "server" | "tests" | "check" | "build" | "install" | "git" | "database" | "remote" | "containers" | "editor" | "log" | "agent" | "program" | "shell";

export interface Doing {
  kind: Kind;
  /** What it is called: "Vite", "Type check", "git push", "On build-box", "Editing app.ts". */
  name: string;
}

/** Kinds a person is inside of, and leaves: when one ends there is nothing to say about it. */
export const INSIDE: ReadonlySet<Kind> = new Set(["database", "remote", "editor", "log", "agent"]);
/** Kinds whose end is news, however short they ran. */
export const TELLS: ReadonlySet<Kind> = new Set(["tests", "check", "build", "install"]);

const NAME_MAX = 40;

// ------------------------------------------------------------------ reading the line

/** The words of a line and what stands between its commands, with quotes and backslashes read as a shell does. */
function split(line: string): { words: string[]; joint: string }[] {
  const out: { words: string[]; joint: string }[] = [];
  let words: string[] = [], word = "", open = false, quote = "";
  const end = () => { if (open) words.push(word); word = ""; open = false; };
  const cut = (joint: string) => { end(); if (words.length || joint) out.push({ words, joint }); words = []; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i] ?? "";
    if (quote) { if (c === quote) quote = ""; else if (c === "\\" && quote === '"') word += line[++i] ?? ""; else word += c; continue; }
    if (c === "'" || c === '"') { quote = c; open = true; continue; }
    // A backslash before a letter is a folder on Windows (`node_modules\.bin\vite`), not an escape.
    if (c === "\\" && /[\s"'&|;()<>\\]/.test(line[i + 1] ?? "")) { word += line[++i] ?? ""; open = true; continue; }
    if (/\s/.test(c)) { if (c === "\n") cut(";"); else end(); continue; }
    if (c === "#" && !open) break;
    if (c === ";" || c === "|" || (c === "&" && !/[<>\d]$/.test(word + (open ? "" : line[i - 1] ?? "")))) {
      const two = line[i + 1] === c;
      if (two) i++;
      cut(two ? c + c : c);
      continue;
    }
    if (c === ">" || c === "<") { // `> file` is not a word of the command
      if (/^\d$/.test(word)) { word = ""; open = false; }
      end();
      while (/[<>&]/.test(line[i + 1] ?? "")) i++;
      while (line[i + 1] === " ") i++;
      while (i + 1 < line.length && !/[\s;|&]/.test(line[i + 1] ?? "")) i++;
      continue;
    }
    word += c; open = true;
  }
  cut("");
  return out;
}

/** Steps on the way to the command that counts. */
const ON_THE_WAY = new Set(["cd", "pushd", "popd", "export", "source", ".", "set", "clear", "echo", "true", ":", "mkdir", "umask", "ulimit"]);
/** Programs that only start another one, with the options of theirs that take a word. */
const STARTERS: Record<string, string> = { sudo: "ugh", doas: "u", env: "u", time: "", nohup: "", nice: "n", command: "", exec: "", caffeinate: "t", winpty: "", "cross-env": "", dotenv: "ef", stdbuf: "ioe", timeout: "ks", watch: "n", builtin: "", noglob: "", "aws-vault": "" };

/** `/usr/bin/vim`, `.\node_modules\.bin\vite.cmd` and `vim` are one program each. */
const program = (word: string): string => (word.split(/[\\/]/).pop() ?? word).replace(/\.(?:exe|cmd|bat|ps1)$/i, "");
const file = (word: string): string => word.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? word;

/** The command without the programs that only start it, and without the variables set for it. */
function bare(words: readonly string[]): string[] {
  let at = 0;
  for (;;) {
    while (/^[A-Za-z_]\w*=/.test(words[at] ?? "")) at++;
    const takes = STARTERS[program(words[at] ?? "")];
    if (takes === undefined || at + 1 >= words.length) return words.slice(at);
    const was = program(words[at] ?? "");
    at++;
    while (words[at]?.startsWith("-")) { const w = words[at++] ?? ""; if (w === "--") break; if (/^-\w$/.test(w) && takes.includes(w[1] ?? "-")) at++; }
    if (was === "timeout") at++; // its first word is how long
  }
}

/** The words that are not options; `takes` names the options whose next word is their value. */
function plain(args: readonly string[], takes = ""): string[] {
  const out: string[] = [], own = takes.split(" ");
  for (let i = 0; i < args.length; i++) {
    const w = args[i] ?? "";
    if (w === "--") { out.push(...args.slice(i + 1)); break; }
    if (w.startsWith("-") && w.length > 1) { if (own.includes(w)) i++; } else out.push(w);
  }
  return out;
}
const optionOf = (args: readonly string[], ...names: string[]): string | undefined => {
  for (const [i, w] of args.entries()) for (const n of names) {
    if (w === n) return args[i + 1];
    if (n.startsWith("--") && w.startsWith(`${n}=`)) return w.slice(n.length + 1);
  }
  return undefined;
};

// ------------------------------------------------------------------ the table

type Rule = (args: readonly string[], name: string) => Doing | null;
const is = (kind: Kind, name: string): Doing => ({ kind, name });
const always = (kind: Kind, name: string): Rule => () => is(kind, name);
/** By the first plain word: `{ test: …, build: … }`. */
const by = (takes: string, words: Record<string, Doing | Rule>, other: Rule = () => null): Rule => (args, name) => {
  const rest = plain(args, takes), first = rest[0] ?? "", hit = Object.hasOwn(words, first) ? words[first] : undefined;
  return typeof hit === "function" ? hit(args.slice(args.indexOf(first) + 1), `${name} ${first}`) : hit ?? other(args, name);
};

const TESTS = is("tests", "Tests"), BUILD = is("build", "Build"), TYPES = is("check", "Type check"), LINT = is("check", "Lint"), DEV = is("server", "Dev server"), PACKAGES = is("install", "Packages");

/** A script of a project says what it does by its name. */
export function byScript(script: string, line: string): Doing | null {
  const s = script.toLowerCase();
  if (/^(?:type-?check|tsc|types|check[-:]types|ts[-:]check)$/.test(s)) return TYPES;
  if (/^(?:e2e|spec|unit|vitest|jest|pytest)(?:$|[-:_.])|^tests?(?:$|[-:_.])|[-:_.]tests?$/.test(s)) return TESTS;
  if (/^(?:dev|develop|serve|preview|storybook)(?:$|[-:_.])/.test(s)) return DEV;
  if (/^(?:start|server)(?:$|[-:_.])/.test(s)) return is("server", line);
  if (/^lint(?:$|[-:_.])/.test(s)) return LINT;
  if (/^(?:build|bundle|compile|dist)(?:$|[-:_.])/.test(s)) return BUILD;
  if (/^(?:check|verify|validate|audit|precommit|ci)(?:$|[-:_.])/.test(s)) return is("check", line);
  return null;
}
const script = (tool: string, name: string): Doing => byScript(name, `${tool} ${name}`) ?? is("program", `${tool} ${name}`);

const FLAGS = "-w --workspace --filter -F -C --dir --prefix --cwd --loglevel --reporter";
/** npm, pnpm, yarn and bun: an install, one of the project's scripts, or a program that came with its packages. */
const packages: Rule = (args, tool) => {
  const rest = plain(args, FLAGS), [first = "", second = ""] = rest;
  if (!first) return tool === "yarn" ? PACKAGES : null;
  if (/^(?:install|i|ci|add|update|up|upgrade|remove|rm|uninstall|install-test|dedupe|import|link)$/.test(first)) return PACKAGES;
  if (first === "run" || first === "run-script") return second ? script(`${tool} run`, second) : null;
  if (first === "exec" || first === "x" || first === "dlx") return known(rest.slice(1));
  if (first === "test" || first === "t" || first === "tst") return TESTS;
  if (first === "start") return is("server", `${tool} start`);
  if (/^(?:create|init)$/.test(first)) return is("program", `${tool} ${first}`);
  if (tool === "npm" || /^(?:publish|login|logout|outdated|why|ls|list|audit|config|cache|store|version|pack|info|view|workspaces?)$/.test(first)) return null;
  return tool === "bun" && /\.\w+$/.test(first) ? null : known(rest) ?? script(tool, first);
};
/** Something that looks for a file to run as a script. */
const python: Rule = (args) => {
  const m = args.indexOf("-m");
  if (m >= 0 && args[m + 1]) return args[m + 1] === "http.server" ? is("server", "File server") : args[m + 1] === "venv" ? null : known(args.slice(m + 1));
  const [first = "", second = ""] = plain(args, "-c -W -X");
  if (file(first) === "manage.py") return second === "runserver" ? is("server", "Django") : second === "test" ? TESTS : second === "shell" || second === "dbshell" ? is("database", second === "shell" ? "Django console" : "Database console") : is("program", `manage.py ${second}`.trim());
  return !first && !args.includes("-c") ? is("program", "Python console") : null;
};
const database = (takes: string, ...flags: string[]): Rule => (args) => {
  const named = optionOf(args, ...flags) ?? plain(args, takes)[0];
  // An address names the database at its end, after a name and a password that are nobody's business.
  const name = named?.includes("://") ? /:\/\/[^/]*\/([\w.-]+)/.exec(named)?.[1] : named && file(named);
  return is("database", name && /^[\w.-]+$/.test(name) ? `Database ${name}` : "Database console");
};
const ssh: Rule = (args) => {
  const target = plain(args, "-p -i -l -L -R -D -o -F -J -W -b -c -e -m -S -w -E -B")[0];
  const host = target?.replace(/^ssh:\/\//, "").replace(/^.*@/, "").replace(/:\d+$/, "");
  return host && /^[\w.:[\]-]+$/.test(host) ? is("remote", `On ${host}`) : null;
};
const COMPOSE = "-f --file -p --project-name --profile --env-file --project-directory";
const compose: Rule = (args, name) => { const [first = ""] = plain(args, COMPOSE); return first === "logs" ? is("log", "Container logs") : first === "build" || first === "pull" ? is("build", "Containers") : is("containers", `${name} ${first}`.trim()); };
const docker = by("-H --host --context --config --log-level", {
  compose, logs: is("log", "Container logs"), build: is("build", "Container image"), buildx: is("build", "Container image"), pull: is("install", "Container image"),
  run: is("containers", "Container"), exec: is("containers", "In a container"), attach: is("containers", "In a container"), up: is("containers", "docker up"),
});
const editor = (label: string): Rule => (args) => { const first = plain(args, "-c -u -S -t -i --cmd").find((w) => !w.startsWith("+")); return is("editor", first && first !== "." ? `Editing ${file(first)}` : label); };
const pager: Rule = (args) => { const [first] = plain(args); return first ? is("log", `Reading ${file(first)}`) : null; };
const typescript: Rule = (args) => (args.some((a) => a === "--noEmit" || a === "-noEmit") ? TYPES : args.includes("--init") ? null : TYPES);
const GO: Record<string, Doing> = { test: TESTS, build: BUILD, vet: is("check", "go vet"), get: PACKAGES, mod: PACKAGES };
const PIP = by("-r -c", { install: PACKAGES, uninstall: PACKAGES, sync: PACKAGES });

const RULES: Record<string, Rule> = {
  npm: packages, pnpm: packages, yarn: packages, bun: packages,
  npx: (a) => known(afterOptions(a, "-p --package")), pnpx: (a) => known(afterOptions(a)), bunx: (a) => known(afterOptions(a)), uvx: (a) => known(afterOptions(a)), pipx: (a) => (a[0] === "run" ? known(afterOptions(a.slice(1))) : null),
  corepack: (a) => known(a), deno: by("", { test: TESTS, task: (a) => { const [s] = plain(a); return s ? script("deno task", s) : null; }, check: TYPES, lint: LINT, install: PACKAGES }),
  uv: by("--project --directory", { run: (a) => known(afterOptions(a, "--with --extra --group --python -p")), sync: PACKAGES, add: PACKAGES, lock: PACKAGES, pip: PIP }),
  poetry: by("", { run: (a) => known(a), install: PACKAGES, add: PACKAGES, update: PACKAGES }), pipenv: by("", { run: (a) => known(a), install: PACKAGES, sync: PACKAGES }),
  bundle: by("", { exec: (a) => known(a), install: PACKAGES, update: PACKAGES }, always("install", "Packages")),
  node: (a) => (a.includes("--test") ? TESTS : a.length ? null : is("program", "Node console")), nodemon: (a) => { const [f] = plain(a, "-e -w --ext --watch --exec -x"); return is("server", f ? `nodemon ${file(f)}` : "nodemon"); },
  python, python3: python, py: python, ipython: always("program", "Python console"), irb: always("program", "Ruby console"),

  vite: by("--port --host --mode -m --config -c", { build: BUILD }, always("server", "Vite")), next: by("", { build: BUILD, lint: LINT, dev: is("server", "Next.js"), start: is("server", "Next.js") }), nuxt: by("", { build: BUILD, dev: is("server", "Nuxt") }), nuxi: by("", { build: BUILD, dev: is("server", "Nuxt") }),
  astro: by("", { build: BUILD, check: TYPES, dev: is("server", "Astro"), preview: is("server", "Astro") }), remix: by("", { dev: is("server", "Remix"), build: BUILD }), ng: by("", { serve: is("server", "Angular"), build: BUILD, test: TESTS, lint: LINT }),
  storybook: by("", { dev: is("server", "Storybook"), build: BUILD }), gatsby: by("", { develop: is("server", "Gatsby"), build: BUILD }), expo: by("", { start: is("server", "Expo") }), parcel: by("", { build: BUILD }, always("server", "Parcel")),
  webpack: by("--config -c --mode", { serve: is("server", "webpack") }, always("build", "Build")), "webpack-dev-server": always("server", "webpack"), hugo: by("", { server: is("server", "Hugo"), serve: is("server", "Hugo") }, always("build", "Build")), jekyll: by("", { serve: is("server", "Jekyll"), build: BUILD }),
  rails: by("", { server: is("server", "Rails"), s: is("server", "Rails"), test: TESTS, console: is("database", "Rails console"), c: is("database", "Rails console"), dbconsole: is("database", "Database console") }), puma: always("server", "Puma"),
  flask: by("--app -A", { run: is("server", "Flask"), shell: is("program", "Python console") }), uvicorn: always("server", "Uvicorn"), gunicorn: always("server", "Gunicorn"), fastapi: by("", { dev: is("server", "FastAPI"), run: is("server", "FastAPI") }), "django-admin": by("", { runserver: is("server", "Django"), test: TESTS }),
  php: (a) => (a.includes("-S") ? is("server", "PHP server") : a.some((w) => file(w) === "artisan") ? (a.includes("serve") ? is("server", "Laravel") : a.includes("test") ? TESTS : null) : null), "http-server": always("server", "File server"), serve: always("server", "File server"), "live-server": always("server", "File server"),
  wrangler: by("", { dev: is("server", "Wrangler") }), vercel: by("", { dev: is("server", "Vercel dev") }), netlify: by("", { dev: is("server", "Netlify dev") }), caddy: by("", { run: is("server", "Caddy") }), air: always("server", "air"),

  vitest: by("--config -c --root -r --project -t", { bench: is("tests", "Tests") }, always("tests", "Tests")), jest: () => TESTS, mocha: () => TESTS, ava: () => TESTS, pytest: () => TESTS, "py.test": () => TESTS, unittest: () => TESTS, tox: () => TESTS, nox: () => TESTS, rspec: () => TESTS, phpunit: () => TESTS, pest: () => TESTS, ctest: () => TESTS, bats: () => TESTS,
  playwright: by("", { test: TESTS, install: PACKAGES }), cypress: by("", { run: TESTS, open: TESTS }), karma: () => TESTS, nextest: () => TESTS,
  tsc: typescript, "vue-tsc": typescript, "svelte-check": always("check", "Type check"), pyright: always("check", "Type check"), mypy: always("check", "Type check"), eslint: () => LINT, biome: by("", { format: is("program", "biome format") }, always("check", "Lint")), oxlint: () => LINT, ruff: by("", { format: is("program", "ruff format") }, always("check", "Lint")), flake8: () => LINT, pylint: () => LINT, clippy: () => LINT, shellcheck: () => LINT, rubocop: () => LINT, "golangci-lint": () => LINT, stylelint: () => LINT,

  cargo: by("--manifest-path --target-dir --config -Z", { test: TESTS, t: TESTS, nextest: TESTS, build: BUILD, b: BUILD, check: TYPES, c: TYPES, clippy: LINT, install: PACKAGES, add: PACKAGES, fetch: PACKAGES }), go: by("", GO), mvn: by("-f -P -pl", { test: TESTS, verify: TESTS, package: BUILD, compile: BUILD, install: BUILD, clean: BUILD }), mvnw: by("", { test: TESTS, verify: TESTS, package: BUILD, install: BUILD, clean: BUILD }),
  gradle: by("-p", { test: TESTS, check: TESTS, build: BUILD, assemble: BUILD, bootRun: is("server", "Spring Boot") }), gradlew: by("-p", { test: TESTS, check: TESTS, build: BUILD, assemble: BUILD, bootRun: is("server", "Spring Boot") }), dotnet: by("--project", { test: TESTS, build: BUILD, restore: PACKAGES, watch: is("server", "dotnet watch") }), swift: by("", { test: TESTS, build: BUILD }), zig: by("", { test: TESTS, build: BUILD }), mix: by("", { test: TESTS, compile: BUILD, "deps.get": PACKAGES, "phx.server": is("server", "Phoenix") }),
  xcodebuild: (a) => (a.includes("test") ? TESTS : BUILD), cmake: (a) => (a.includes("--build") ? BUILD : null), ninja: () => BUILD, bazel: by("", { test: TESTS, build: BUILD }), esbuild: () => BUILD, rollup: () => BUILD, tsup: () => BUILD, turbo: by("--filter -F", { run: (a) => byScript(plain(a, "--filter -F")[0] ?? "", "turbo") }, (a) => byScript(plain(a, "--filter -F")[0] ?? "", "turbo")),
  // A target says what it does by its name, as a script does.
  ...Object.fromEntries(["make", "gmake", "just", "task", "rake", "nx"].map((t): [string, Rule] => [t, (a, name) => { const [first] = plain(a, "-C -f -j"); return first ? byScript(first, `${name} ${first}`) ?? (says(first) ? is("program", `${name} ${first}`) : null) : name === "make" || name === "gmake" ? BUILD : null; }])),

  pip: PIP, pip3: PIP, brew: by("", { install: PACKAGES, upgrade: PACKAGES, update: PACKAGES, reinstall: PACKAGES }), apt: by("", { install: PACKAGES, update: PACKAGES, upgrade: PACKAGES }), "apt-get": by("-o -t", { install: PACKAGES, update: PACKAGES, upgrade: PACKAGES }), dnf: by("", { install: PACKAGES, upgrade: PACKAGES }), pacman: () => PACKAGES, apk: by("", { add: PACKAGES }), gem: by("", { install: PACKAGES }), composer: by("", { install: PACKAGES, update: PACKAGES, require: PACKAGES }), winget: by("", { install: PACKAGES, upgrade: PACKAGES }), choco: by("", { install: PACKAGES }),
  git: (a) => { const [first] = plain(a, "-C -c --git-dir --work-tree"); return first && /^[\w-]+$/.test(first) ? is("git", `git ${first}`) : null; }, gh: (a) => { const [x, y] = plain(a, "-R --repo"); return x && /^[\w-]+$/.test(x) ? is("git", `gh ${x}${y && /^[a-z-]+$/.test(y) ? ` ${y}` : ""}`) : null; },
  lazygit: always("git", "lazygit"), tig: always("git", "tig"),

  psql: database("-h -p -U -d -c -f", "-d", "--dbname"), mysql: database("-h -P -u -e -D", "-D", "--database"), mariadb: database("-h -P -u -e -D", "-D", "--database"), sqlite3: database("-cmd"), duckdb: database("-c"), mongosh: database("--port --host -u -p"), "redis-cli": always("database", "Redis console"), pgcli: database("-h -p -U -d", "-d"), litecli: database(""),
  ssh, mosh: ssh, autossh: ssh, telnet: ssh, sftp: ssh,
  docker, podman: docker, "docker-compose": compose, kubectl: by("-n --namespace --context", { logs: is("log", "Container logs"), exec: is("containers", "In a container") }), k9s: always("containers", "k9s"), lazydocker: always("containers", "lazydocker"),
  vim: editor("Vim"), vi: editor("Vi"), nvim: editor("Neovim"), nano: editor("Nano"), hx: editor("Helix"), helix: editor("Helix"), emacs: editor("Emacs"), micro: editor("Micro"), joe: editor("joe"), kak: editor("Kakoune"),
  tail: (a) => { const [f] = plain(a, "-n -c --lines --bytes"); return a.some((w) => /^-\w*[fF]/.test(w) || w === "--follow" || w === "--retry") ? is("log", f ? `Following ${file(f)}` : "Following a log") : null; }, journalctl: (a) => { const unit = optionOf(a, "-u", "--unit"); return is("log", unit ? `Log of ${unit.replace(/\.service$/, "")}` : "System log"); },
  less: pager, more: pager, man: (a) => { const w = plain(a).pop(); return w ? is("log", `Manual: ${w}`) : null; },
  top: always("program", "top"), htop: always("program", "htop"), btop: always("program", "btop"),
  // The host says more of a coding agent (agents.ts); this is its name where that is off, and until it has.
  ...Object.fromEntries(KNOWN_AGENT_IDS.map((id): [string, Rule] => [({ cursor: "cursor-agent", kiro: "kiro-cli" } as Partial<Record<string, string>>)[id] ?? id, always("agent", AGENTS[id].label)])),
  bash: shellScript, sh: shellScript, zsh: shellScript, fish: shellScript,
};

/** What a starter runs: everything after its own options. */
function afterOptions(args: readonly string[], takes = ""): string[] {
  const own = takes.split(" ");
  let i = 0;
  while (args[i]?.startsWith("-")) { const w = args[i++]; if (w === "--") break; if (w && own.includes(w)) i++; }
  return args.slice(i);
}

/** `bash deploy.sh staging` is deploy.sh; a bare `bash` is another shell. */
function shellScript(args: readonly string[], name: string): Doing | null {
  if (args.some((a) => /^-\w*c$/.test(a))) return null;
  const [f, ...more] = plain(args, "-o +o");
  return f ? is("program", named([file(f), ...more])) : is("program", `Another shell (${name})`);
}

function known(words: readonly string[]): Doing | null {
  const own = bare(words), head = own[0];
  if (!head) return null;
  // `vitest@latest` is vitest, and `python3.12` is Python.
  const name = program(head).replace(/(?<=\w)@[\w.^~-]+$/, "").replace(/^(python|pip)3\.\d+$/, "$13");
  const rule = Object.hasOwn(RULES, name) ? RULES[name] : undefined;
  return rule ? rule(own.slice(1), name) : null;
}

// ------------------------------------------------------------------ what nobody listed

/** A word that says something and gives nothing away: no option, no value of one, nothing that could be a key. */
const says = (w: string): boolean => /^[\w@][\w@.:+-]*$/.test(w) && w.length <= 24 && !(w.length >= 16 && /\d/.test(w) && /[a-z]/i.test(w));

/** The program and up to two plain words after it, stopping at the first thing that is not one: "make deploy", "node server.js". */
function named(words: readonly string[]): string {
  const out = [program(words[0] ?? "").slice(0, NAME_MAX)];
  for (const w of words.slice(1, 3)) {
    // The end of a path says which file; an address says only where.
    const at = /^https?:\/\/([\w.-]+)/i.exec(w)?.[1];
    const word = at ?? (/[\\/]/.test(w) && !w.startsWith("-") ? file(w) : w);
    if (!says(word)) break;
    out.push(word);
  }
  return out.join(" ").slice(0, NAME_MAX);
}

/**
 * What a command line is, or null when there is nothing to say (an empty line, one that was sent to the background, which leaves
 * the prompt free at once). Of several commands in one line the last counts, since its end is the line's end, and of a pipe the first.
 */
export function recognise(line: string): Doing | null {
  const had = seen.get(line);
  if (had !== undefined) return had;
  const d = read(line);
  if (seen.size >= SEEN_MAX) seen.clear();
  seen.set(line, d);
  return d;
}
/** The same lines are asked about again and again: at each change, for each session. */
const seen = new Map<string, Doing | null>(), SEEN_MAX = 500;

function read(line: string): Doing | null {
  const parts = split(line.slice(0, 4000));
  while (parts.length && !parts[parts.length - 1]?.words.length) parts.pop();
  if (!parts.length || parts[parts.length - 1]?.joint === "&") return null;
  let at = parts.length - 1;
  while (at > 0 && (parts[at - 1]?.joint === "|" || parts[at - 1]?.joint === "||")) at--;
  let words = bare(parts[at]?.words ?? []);
  while (at > 0 && ON_THE_WAY.has(program(words[0] ?? ""))) { at--; words = bare(parts[at]?.words ?? []); }
  if (!words[0]) return null;
  const hit = known(words);
  if (hit) return { kind: hit.kind, name: hit.name.slice(0, NAME_MAX) };
  return is("program", isSecretLine(line) ? program(words[0]).slice(0, NAME_MAX) : named(words));
}

/** Programs that say who they are in what they print, for a server that a script or a make target started. */
const BANNERS: readonly [RegExp, string][] = [
  [/\bVITE v\d/, "Vite"], [/\bNext\.js\b/, "Next.js"], [/\bNuxt\b/, "Nuxt"], [/\bastro\b.*\bready\b/i, "Astro"], [/\bStorybook\b/, "Storybook"], [/\bwebpack-dev-server\b/, "webpack"], [/\bAngular\b.*\bServer\b/i, "Angular"], [/\bParcel\b/, "Parcel"],
  [/\bDjango version\b/, "Django"], [/\bServing Flask app\b/, "Flask"], [/\bUvicorn running\b/, "Uvicorn"], [/\bStarting gunicorn\b/, "Gunicorn"], [/\bPuma (?:starting|version)\b/i, "Rails"], [/\bLaravel\b/, "Laravel"], [/\bTomcat\b.*\bport/, "Spring Boot"], [/\bPhoenix\.?\b.*\bEndpoint\b|\bRunning \w+Web\.Endpoint/, "Phoenix"], [/\bWeb Server is available\b/, "Hugo"], [/\bWebpack\b|\bwebpack \d/, "webpack"],
];
export function serverName(lines: readonly string[]): string | null {
  for (const l of lines) for (const [what, name] of BANNERS) if (what.test(l)) return name;
  return null;
}
