// Code help (Labs, `labsCode`): which program for which file. Data only: nothing else in the Editor knows a language by name.
// Every command here is in the manifest's `host.service` list, and a program is only ever one that is already installed.
import { basename, dirname, extname } from "../paths";

export interface Command { command: string; args: string[] }
/** `short` ends "It marks mistakes as you type"; `rest` is the sentence after "The program <name> reads the files in this folder." */
export interface Runs { short: string; rest: string }
export interface LanguageServer {
  id: string;
  /** What the person calls the language. */
  language: string;
  /** In the order they are looked for. */
  commands: Command[];
  /** File ending → the protocol's language id. */
  files: Record<string, string>;
  /** What saying yes lets happen. */
  runs: Runs;
  /** The program uses the project's own copy of a tool when one of these files is there, and then this happens. `below`: only up to this major version. */
  own?: { at: string[]; below: number; runs: Runs };
  /** The line that installs the first command, for Terminal. Never run by Mini. */
  install: string;
  /** What a stand-in for a program that is not there prints (rustup leaves one). */
  absent?: RegExp;
  /** Files that mark a project, and how a file further out says that the inner ones are parts of it. */
  project: { marks: string[]; whole?: RegExp };
  /** How it sorts suggestions that are there in every file: they come after what this file and project have. */
  far?: RegExp;
  /** The setting that names projects below the workspace folder, by their mark's absolute path (`a.b`, or none where the program finds them itself). */
  projectsSetting?: string;
  /** Sent with the first message. Anything that would download is turned off here and in `settings`. */
  init?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  /** Part of what it finds is only looked for on a save, so a change made elsewhere has to be told as one. */
  looksOnSave?: boolean;
  /** Asked for its mistakes after each edit, beside what it tells of its own accord: rust-analyzer can leave a mistake standing that is long put right when it is only listened to. */
  asks?: boolean;
  /** The work whose percentage says how far the whole reading is; without one, any. */
  measured?: RegExp;
  /** How long the first answer may take, in ms. */
  startMs?: number;
}

const TS_PREFERENCES = { providePrefixAndSuffixTextForRename: false, includeCompletionsForModuleExports: true, includeCompletionsWithInsertText: true, includeCompletionsWithSnippetText: true, includeAutomaticOptionalChainCompletions: true };
const TS_SETTINGS = { suggest: { completeFunctionCalls: false }, tsserver: { maxTsServerMemory: 3072 }, disableAutomaticTypeAcquisition: true };
const RUST_OFFLINE = { CARGO_NET_OFFLINE: "true", RUSTUP_AUTO_INSTALL: "0" };
const RUST_SETTINGS = { cargo: { extraEnv: RUST_OFFLINE, targetDir: true }, check: { extraEnv: RUST_OFFLINE }, files: { watcher: "server" }, completion: { callable: { snippets: "fill_arguments" } } };
const PYTHON_SETTINGS = { analysis: { autoSearchPaths: true, useLibraryCodeForTypes: true, diagnosticMode: "openFilesOnly" } };

export const SERVERS: LanguageServer[] = [
  {
    id: "typescript", language: "TypeScript and JavaScript",
    commands: [{ command: "typescript-language-server", args: ["--stdio"] }, { command: "vtsls", args: ["--stdio"] }],
    files: { ts: "typescript", mts: "typescript", cts: "typescript", tsx: "typescriptreact", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascriptreact" },
    runs: { short: ", with the TypeScript on this computer.", rest: "It uses the TypeScript installed on this computer." },
    own: {
      at: ["node_modules/typescript/package.json", ".vscode/pnpify/typescript/package.json", ".yarn/sdks/typescript/package.json", ".pnpm/sdks/typescript/package.json"], below: 7,
      runs: { short: " and runs this project's own TypeScript.", rest: "It runs the project's own copy of TypeScript and any plugins its settings name, so turn it on for a project you trust." },
    },
    far: /^z?15/, // "z" is set before a name that is not to be used any more
    install: "npm install -g typescript-language-server typescript",
    project: { marks: ["tsconfig.json", "jsconfig.json", "package.json"] },
    // One TypeScript, not two: the quick second one answers before the project is read, with this file's part of the truth.
    init: { hostInfo: "mini", disableAutomaticTypingAcquisition: true, preferences: TS_PREFERENCES, tsserver: { useSyntaxServer: "never" } },
    settings: { typescript: TS_SETTINGS, javascript: TS_SETTINGS, vtsls: { autoUseWorkspaceTsdk: true } },
  },
  {
    id: "rust", language: "Rust",
    commands: [{ command: "rust-analyzer", args: [] }],
    files: { rs: "rust" },
    runs: { short: " and runs this project's build scripts.", rest: "It runs cargo, and with it the project's build scripts and macros, so turn it on for a project you trust." },
    install: "rustup component add rust-analyzer",
    absent: /Unknown binary 'rust-analyzer'|'rust-analyzer(?:\.exe)?' is not installed/,
    project: { marks: ["Cargo.toml"], whole: /^\s*\[workspace\]/m },
    projectsSetting: "rust-analyzer.linkedProjects",
    init: RUST_SETTINGS,
    settings: { "rust-analyzer": RUST_SETTINGS },
    looksOnSave: true, asks: true,
    measured: /^Indexing/,
    startMs: 60_000,
  },
  {
    id: "python", language: "Python",
    commands: [{ command: "pyright-langserver", args: ["--stdio"] }, { command: "basedpyright-langserver", args: ["--stdio"] }],
    files: { py: "python", pyi: "python" },
    runs: { short: " and runs this project's Python once.", rest: "It runs the Python this folder uses once, to find its packages, so turn it on for a project you trust." },
    install: "npm install -g pyright",
    project: { marks: ["pyrightconfig.json", "pyproject.toml", "setup.py"] },
    settings: { python: PYTHON_SETTINGS, basedpyright: PYTHON_SETTINGS },
  },
  {
    id: "go", language: "Go",
    commands: [{ command: "gopls", args: [] }],
    files: { go: "go", mod: "go.mod", work: "go.work" },
    runs: { short: " and runs the go command on this project.", rest: "It runs the go command on the project, so turn it on for a project you trust." },
    install: "go install golang.org/x/tools/gopls@latest",
    project: { marks: ["go.mod"] },
    settings: { gopls: { env: { GOPROXY: "off", GOTOOLCHAIN: "local", GOFLAGS: "-mod=readonly" }, usePlaceholders: true } },
  },
];

const endingOf = (path: string): string => extname(basename(path));
export const serverFor = (path: string): LanguageServer | null => {
  const ending = endingOf(path);
  // Only go.mod and go.work are Go's; any other file may end in those letters.
  if ((ending === "mod" || ending === "work") && basename(path) !== `go.${ending}`) return null;
  return SERVERS.find((s) => Object.hasOwn(s.files, ending)) ?? null;
};
export const languageId = (server: LanguageServer, path: string): string => server.files[endingOf(path)] ?? "plaintext";

/** The project a file is in: its folder ("" is the workspace folder) and the file that marks it. */
export interface Project { dir: string; mark: string }

/** Looks outwards from the file, never above the workspace folder. `read` answers null for a file that is not there. */
export async function projectOf(server: LanguageServer, path: string, read: (path: string) => Promise<string | null>): Promise<Project | null> {
  const { marks, whole } = server.project;
  let nearest: Project | null = null;
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    for (const mark of marks) {
      if (nearest && (!whole || mark !== nearest.mark)) continue;
      const text = await read(dir ? `${dir}/${mark}` : mark);
      if (text === null) continue;
      if (!nearest) nearest = { dir, mark };
      if (!whole || whole.test(text)) return { dir, mark };
    }
    if (!dir) return nearest;
  }
}

/** `a.b.c` inside nested settings; undefined when it is not there. */
export function settingAt(settings: unknown, section: string | undefined): unknown {
  let at = settings;
  for (const key of section ? section.split(".") : []) {
    if (typeof at !== "object" || at === null || !Object.hasOwn(at, key)) return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  return at;
}
/** The same settings with one more value in them. */
export function withSetting(settings: Record<string, unknown>, section: string, value: unknown): Record<string, unknown> {
  const [key = "", ...rest] = section.split(".");
  const inner = settings[key];
  return { ...settings, [key]: rest.length ? withSetting(typeof inner === "object" && inner !== null ? inner as Record<string, unknown> : {}, rest.join("."), value) : value };
}
