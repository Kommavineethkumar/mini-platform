// The `pack.languagePack` block of a language pack (CR IDE4, CONTRACT § 2 "Language packs",
// docs/research/ide-language-packs.md § 8). Pure functions, no imports.
//
// Mirror of crates/mini-contract/src/language_pack.rs: same rules, same messages, same order. Both run the one shared
// fixture, sdk/js/contract/language-pack.cases.json. Change the Rust side, this file and the fixture together.
//
// A language pack is data. Every command it names must also be in the allowlist of the capability that runs it:
//   lsp, dap with a command -> host.service commands   format, tasks without stream -> host.process commands
//   tasks with stream: true -> the pack must ask for host.pty
//
// Rust reads JSON objects into sorted maps, so wherever "the first" key matters (unknown keys, artifact platforms)
// this side walks keys in sorted order too. Lengths are UTF-8 bytes, as in Rust.

type Json = Record<string, unknown>;

/** Keys a `languagePack` block may have. Anything else is refused, so a misspelt key fails at install. */
export const LANGUAGE_PACK_KEYS = ["languages", "activation", "grammar", "lsp", "dap", "format", "tasks", "runtimes", "artifacts", "icons", "snippets"] as const;
/** Platforms of `artifacts`, the same keys as an engine pack's (CONTRACT § 3.6). */
export const LANGUAGE_PACK_PLATFORMS = ["mac-arm64", "mac-x64", "linux64", "linux-arm64", "win64"] as const;
/** Archive types the host knows how to unpack (`file` is a single program, not unpacked). */
export const LANGUAGE_PACK_ARCHIVES = ["zip", "tar.gz", "tar.xz", "file"] as const;
/** Placeholders a command or argument may use. The host fills them in when it starts the command. */
export const LANGUAGE_PACK_PLACEHOLDERS = ["dataDir", "port", "workspace", "workspaceHash"] as const;
export const LANGUAGE_PACK_MAX_LANGUAGES = 32;
export const LANGUAGE_PACK_MAX_TASKS = 32;
/** The largest artifact a pack may ask the host to download (the engine-pack limit). */
export const LANGUAGE_PACK_MAX_ARTIFACT_BYTES = 4 * 1024 * 1024 * 1024;
export const LANGUAGE_PACK_READY_TIMEOUT_MS: readonly [number, number] = [1_000, 300_000];

/** One language a pack handles. */
export interface PackLanguage { id: string; suffixes?: string[]; aliases?: string[]; firstLine?: string }
/** A command the host runs for the pack; `${dataDir}`, `${port}`, `${workspace}` and `${workspaceHash}` are filled in. */
export interface PackCommand { command: string; args?: string[] }
/** The `pack.languagePack` block (docs/research/ide-language-packs.md § 8). */
export interface LanguagePack {
  languages: PackLanguage[];
  activation: { fileTypes?: string[]; workspaceContains?: string[] };
  grammar?: { lezer: string } | { wasm: string; sha256: string; size: number };
  lsp?: PackCommand & { id: string; transport?: "stdio" | "tcp"; initializationOptions?: Json; readyTimeoutMs?: number };
  dap?: { type: string; transport?: "stdio" | "tcp"; startRequest?: string } & Partial<PackCommand>;
  format?: PackCommand & { stdin?: boolean };
  tasks?: (PackCommand & { id: string; detect?: string; stream?: boolean })[];
  runtimes?: { id: string; minVersion?: number | string }[];
  artifacts?: Partial<Record<(typeof LANGUAGE_PACK_PLATFORMS)[number], { url: string; sha256: string; size: number; entry: string; archive?: (typeof LANGUAGE_PACK_ARCHIVES)[number] }>>;
  icons?: string;
  snippets?: string;
}

const P = "pack.languagePack";

// A plain field, not a parameter property: Node loads this file (through kinds.ts from sdk/js/src/vite.ts) by stripping types,
// and stripping cannot turn `constructor(readonly message)` into JavaScript.
class Refusal {
  readonly message: string;
  constructor(message: string) {
    this.message = message;
  }
}
const fail = (message: string): never => {
  throw new Refusal(message);
};

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (o: Json, k: string) => Object.hasOwn(o, k);
const sortedKeys = (o: Json) => Object.keys(o).sort();
const bytes = (s: string) => new TextEncoder().encode(s).length;
const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** A language or runtime id: starts with a lowercase letter, then lowercase letters, digits, `+`, `.` or `-`, at most 64. */
export function isPackId(s: unknown): s is string {
  return typeof s === "string" && s.length <= 64 && /^[a-z][a-z0-9+.-]*$/.test(s);
}

/** A path inside the pack or the workspace: not empty, at most 256 bytes, relative, `/` separated, no `..` part. */
export function isRelativePath(s: unknown): s is string {
  return (
    typeof s === "string" && s !== "" && bytes(s) <= 256 && !s.startsWith("/") && !s.includes("\\") && !s.includes(":") &&
    s.split("/").every((p) => p !== "" && p !== "." && p !== "..")
  );
}

const isSha256 = (s: unknown) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);

function obj(v: unknown, path: string): Json {
  return isObj(v) ? v : fail(`${path} must be an object`);
}

function text(o: Json, key: string, path: string): string {
  const s = o[key];
  return typeof s === "string" && s.trim() !== "" && bytes(s) <= 256 ? s : fail(`${path}.${key} must be text of 1 to 256 characters`);
}

function strings(v: unknown, path: string): string[] {
  if (v === undefined) return [];
  const msg = `${path} must be a list of at most 64 strings`;
  if (!Array.isArray(v) || v.length > 64) fail(msg);
  return (v as unknown[]).map((s) => (typeof s === "string" && s !== "" && bytes(s) <= 256 ? s : fail(msg)));
}

function flag(o: Json, key: string, path: string): boolean {
  if (!has(o, key)) return false;
  return typeof o[key] === "boolean" ? (o[key] as boolean) : fail(`${path}.${key} must be true or false`);
}

/** `${name}` placeholders must be ones the host fills in; anything else would reach the program as literal text. */
function placeholders(s: string, path: string): void {
  let rest = s;
  for (let i = rest.indexOf("${"); i !== -1; i = rest.indexOf("${")) {
    const after = rest.slice(i + 2);
    const end = after.indexOf("}");
    if (end === -1) fail(`${path} has an unclosed \${`);
    const name = after.slice(0, end);
    if (!(LANGUAGE_PACK_PLACEHOLDERS as readonly string[]).includes(name)) {
      fail(`${path} uses \${${name}}; the host fills in only ${LANGUAGE_PACK_PLACEHOLDERS.map((p) => `\${${p}}`).join(", ")}`);
    }
    rest = after.slice(end + 1);
  }
}

/** The command and its arguments: text, known placeholders only. */
function command(o: Json, path: string): string {
  const c = text(o, "command", path);
  placeholders(c, `${path}.command`);
  for (const a of strings(o.args, `${path}.args`)) placeholders(a, `${path}.args`);
  return c;
}

/** The commands a capability of the manifest allows, or `null` when the manifest does not ask for it. */
function allowed(caps: unknown[], id: string): string[] | null {
  const c = caps.find((c) => isObj(c) && c.id === id);
  if (!isObj(c)) return null;
  return Array.isArray(c.commands) ? c.commands.filter((x): x is string => typeof x === "string") : [];
}

function listed(caps: unknown[], cap: string, cmd: string, path: string): void {
  const list = allowed(caps, cap);
  if (list === null) fail(`${path} runs a command, so the pack must ask for ${cap} and list ${cmd} in its commands`);
  else if (!list.includes(cmd)) fail(`${path}.command ${cmd} is not in the ${cap} commands the pack asks for; add it there`);
}

function transport(o: Json, path: string): void {
  if (has(o, "transport") && o.transport !== "stdio" && o.transport !== "tcp") fail(`${path}.transport must be stdio or tcp`);
}

function languages(v: unknown): string[] {
  const path = `${P}.languages`;
  if (!Array.isArray(v) || v.length === 0 || v.length > LANGUAGE_PACK_MAX_LANGUAGES) fail(`${path} must be a list of 1 to ${LANGUAGE_PACK_MAX_LANGUAGES} languages`);
  const ids: string[] = [];
  for (const [i, l] of (v as unknown[]).entries()) {
    const lp = `${path}[${i}]`;
    const o = obj(l, lp);
    const id = isPackId(o.id) ? o.id : fail(`${lp}.id must be a lowercase language id (letters, digits, + . -, starting with a letter)`);
    if (ids.includes(id)) fail(`${lp}.id ${id} is listed twice`);
    for (const s of strings(o.suffixes, `${lp}.suffixes`)) {
      if (!(s.startsWith(".") && bytes(s) >= 2 && bytes(s) <= 32 && !s.includes("/") && !s.includes("\\"))) {
        fail(`${lp}.suffixes must look like .java (a dot, then at most 31 characters, no slashes)`);
      }
    }
    strings(o.aliases, `${lp}.aliases`);
    if (has(o, "firstLine") && !(typeof o.firstLine === "string" && o.firstLine !== "" && bytes(o.firstLine) <= 200)) {
      fail(`${lp}.firstLine must be text of 1 to 200 characters`);
    }
    ids.push(id);
  }
  return ids;
}

function activation(v: unknown, present: boolean, ids: string[]): void {
  const path = `${P}.activation`;
  if (!present) fail(`${path} is required: say which file types or workspace files turn the pack on`);
  const o = obj(v, path);
  const unknown = sortedKeys(o).find((k) => k !== "fileTypes" && k !== "workspaceContains");
  if (unknown !== undefined) fail(`${path}.${unknown} is not a known field (known: fileTypes, workspaceContains)`);
  const types = strings(o.fileTypes, `${path}.fileTypes`);
  const files = strings(o.workspaceContains, `${path}.workspaceContains`);
  if (types.length === 0 && files.length === 0) fail(`${path} needs fileTypes or workspaceContains`);
  const t = types.find((t) => !ids.includes(t));
  if (t !== undefined) fail(`${path}.fileTypes names ${t}, which is not in ${P}.languages`);
  const f = files.find((f) => !isRelativePath(f));
  if (f !== undefined) fail(`${path}.workspaceContains entry ${f} must be a path inside the workspace`);
}

function hashAndSize(o: Json, path: string, max: number): void {
  if (!isSha256(o.sha256)) fail(`${path}.sha256 must be 64 lowercase hex characters`);
  if (!(isWhole(o.size) && o.size > 0 && o.size <= max)) fail(`${path}.size must be a whole number of bytes from 1 to ${max}`);
}

/** `{lezer: "<package>"}` (a grammar Mini already ships) or `{wasm, sha256, size}` (a tree-sitter grammar in the pack). */
function grammar(v: unknown): void {
  const path = `${P}.grammar`;
  const o = obj(v, path);
  if (has(o, "lezer") === has(o, "wasm")) fail(`${path} needs exactly one of lezer or wasm`);
  if (has(o, "lezer")) {
    if (Object.keys(o).length !== 1) fail(`${path} with lezer takes no other fields`);
    const l = o.lezer;
    if (!(typeof l === "string" && l !== "" && bytes(l) <= 214 && !l.includes(" "))) fail(`${path}.lezer must be a package name`);
    return;
  }
  if (!(isRelativePath(o.wasm) && o.wasm.endsWith(".wasm"))) fail(`${path}.wasm must be a .wasm path inside the pack`);
  hashAndSize(o, path, 64 * 1024 * 1024);
}

function lsp(v: unknown, caps: unknown[]): void {
  const path = `${P}.lsp`;
  const o = obj(v, path);
  if (!isPackId(o.id)) fail(`${path}.id must be a lowercase server id`);
  const cmd = command(o, path);
  transport(o, path);
  if (has(o, "initializationOptions") && !isObj(o.initializationOptions)) fail(`${path}.initializationOptions must be an object`);
  if (has(o, "readyTimeoutMs")) {
    const [lo, hi] = LANGUAGE_PACK_READY_TIMEOUT_MS;
    const t = o.readyTimeoutMs;
    if (!(isWhole(t) && t >= lo && t <= hi)) fail(`${path}.readyTimeoutMs must be a whole number from ${lo} to ${hi}`);
  }
  listed(caps, "host.service", cmd, path);
}

/** A debug adapter is its own program (`command`, through `host.service`) or a session the language server starts (`startRequest`). */
function dap(v: unknown, hasLsp: boolean, caps: unknown[]): void {
  const path = `${P}.dap`;
  const o = obj(v, path);
  if (!isPackId(o.type)) fail(`${path}.type must be a lowercase adapter type`);
  transport(o, path);
  const hasCommand = has(o, "command");
  const start = has(o, "startRequest") ? o.startRequest : undefined;
  if (!hasCommand && start === undefined) fail(`${path} needs a command, or a startRequest the language server answers`);
  if (has(o, "startRequest") && !(typeof start === "string" && start !== "" && bytes(start) <= 256)) {
    fail(`${path}.startRequest must be text of 1 to 256 characters`);
  }
  if (!hasCommand) {
    if (!hasLsp) fail(`${path}.startRequest is sent to the language server, so the pack needs ${P}.lsp`);
    return;
  }
  listed(caps, "host.service", command(o, path), path);
}

function formatBlock(v: unknown, caps: unknown[]): void {
  const path = `${P}.format`;
  const o = obj(v, path);
  const cmd = command(o, path);
  flag(o, "stdin", path);
  listed(caps, "host.process", cmd, path);
}

function tasks(v: unknown, caps: unknown[]): void {
  const path = `${P}.tasks`;
  if (!Array.isArray(v) || v.length > LANGUAGE_PACK_MAX_TASKS) fail(`${path} must be a list of at most ${LANGUAGE_PACK_MAX_TASKS} tasks`);
  const ids: string[] = [];
  for (const [i, t] of (v as unknown[]).entries()) {
    const tp = `${path}[${i}]`;
    const o = obj(t, tp);
    const id = isPackId(o.id) ? o.id : fail(`${tp}.id must be a lowercase task id`);
    if (ids.includes(id)) fail(`${tp}.id ${id} is listed twice`);
    ids.push(id);
    const cmd = command(o, tp);
    if (has(o, "detect") && !isRelativePath(o.detect)) fail(`${tp}.detect must be a path inside the workspace`);
    if (flag(o, "stream", tp)) {
      if (allowed(caps, "host.pty") === null) fail(`${tp} streams its output, so the pack must ask for host.pty`);
    } else {
      listed(caps, "host.process", cmd, tp);
    }
  }
}

function runtimes(v: unknown): void {
  const path = `${P}.runtimes`;
  if (!Array.isArray(v) || v.length > 8) fail(`${path} must be a list of at most 8 runtimes`);
  for (const [i, r] of (v as unknown[]).entries()) {
    const rp = `${path}[${i}]`;
    const o = obj(r, rp);
    if (!isPackId(o.id)) fail(`${rp}.id must be a lowercase runtime id, for example jdk`);
    const m = o.minVersion;
    const ok = !has(o, "minVersion") || (typeof m === "number" && m > 0) || (typeof m === "string" && m !== "" && bytes(m) <= 32);
    if (!ok) fail(`${rp}.minVersion must be a positive number or a version like 3.10`);
  }
}

function artifacts(v: unknown): void {
  const path = `${P}.artifacts`;
  const o = obj(v, path);
  for (const platform of sortedKeys(o)) {
    if (!(LANGUAGE_PACK_PLATFORMS as readonly string[]).includes(platform)) {
      fail(`${path}.${platform} is not a platform (use ${LANGUAGE_PACK_PLATFORMS.join(", ")})`);
    }
    const ap = `${path}.${platform}`;
    const a = obj(o[platform], ap);
    const u = a.url;
    if (!(typeof u === "string" && u.startsWith("https://") && bytes(u) > 8 && bytes(u) <= 2048)) fail(`${ap}.url must be an https:// address`);
    hashAndSize(a, ap, LANGUAGE_PACK_MAX_ARTIFACT_BYTES);
    if (!isRelativePath(a.entry)) fail(`${ap}.entry must be a path inside the unpacked artifact`);
    if (has(a, "archive") && !(LANGUAGE_PACK_ARCHIVES as readonly unknown[]).includes(a.archive)) {
      fail(`${ap}.archive must be one of ${LANGUAGE_PACK_ARCHIVES.join(", ")}`);
    }
  }
}

/**
 * The first problem with a `languagePack` block, worded as an install error, or `null`.
 * `capabilities` is the manifest's `capabilities` list, used for the command allowlist checks.
 */
export function languagePackProblem(block: unknown, capabilities: unknown): string | null {
  const caps = Array.isArray(capabilities) ? capabilities : [];
  try {
    const o = obj(block, P);
    const unknown = sortedKeys(o).find((k) => !(LANGUAGE_PACK_KEYS as readonly string[]).includes(k));
    if (unknown !== undefined) fail(`${P}.${unknown} is not a known field (known: ${LANGUAGE_PACK_KEYS.join(", ")})`);
    const ids = languages(o.languages);
    activation(o.activation, has(o, "activation"), ids);
    if (has(o, "grammar")) grammar(o.grammar);
    if (has(o, "lsp")) lsp(o.lsp, caps);
    if (has(o, "dap")) dap(o.dap, has(o, "lsp"), caps);
    if (has(o, "format")) formatBlock(o.format, caps);
    if (has(o, "tasks")) tasks(o.tasks, caps);
    if (has(o, "runtimes")) runtimes(o.runtimes);
    if (has(o, "artifacts")) artifacts(o.artifacts);
    for (const k of ["icons", "snippets"]) if (has(o, k) && !isRelativePath(o[k])) fail(`${P}.${k} must be a path inside the pack`);
    return null;
  } catch (e) {
    if (e instanceof Refusal) return e.message;
    throw e;
  }
}
