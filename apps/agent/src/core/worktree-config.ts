// Labs: Worktree setup file (app setting `labsWorktreeSeed`, off by default; Settings › Labs).
//
// A repository can keep `.mini/worktree.json` at its top level. When a worktree thread is made, the file names git-ignored
// folders to link from the main checkout (`share`), git-ignored files to copy (`copy`) and one shell script to run in the
// new folder (`setup`). The host does the linking and copying (`host.git worktreeAdd`) and checks every path again; the
// script runs only after the person approved that exact text, and the approval is remembered by its hash.
//
// Pure: parsing, the path rules, the approval list, the command line, the wording. The controller does the I/O.
import type { GitWorktreeSeeded } from "@mini/types";
import { sha256Hex } from "./store";

export const WORKTREE_CONFIG_PATH = ".mini/worktree.json";
export const worktreeSeedOn = (s: Record<string, unknown> | null | undefined): boolean => s?.labsWorktreeSeed === true;

export const MAX_CONFIG_BYTES = 64 * 1024;
export const MAX_SETUP_BYTES = 16 * 1024;
export const MAX_SHARE = 32;
export const MAX_COPY = 64;
const MAX_PATH_BYTES = 512;
/** Where the host puts worktrees; nothing in it, and no folder that holds it, may be linked or copied. */
const WORKTREE_DIR = ".mini/worktrees";

export interface WorktreeConfig { version: 1; share: string[]; copy: string[]; setup?: string }

const encoder = new TextEncoder();
const bytes = (text: string): number => encoder.encode(text).length;
const within = (inner: string, outer: string): boolean => inner === outer || inner.startsWith(`${outer}/`);

/** The normalized path, or null when it is not a plain relative path inside the repository. Same rules as the host's `seed_rel`. */
export function seedPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let rel = raw.startsWith("./") ? raw.slice(2) : raw;
  if (rel.endsWith("/")) rel = rel.slice(0, -1);
  if (!rel || bytes(rel) > MAX_PATH_BYTES) return null;
  if (/^[/!#: ]/.test(rel) || rel.endsWith(" ")) return null;
  // Control characters, and what a git ignore pattern would read as a wildcard or an escape.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused here.
  if (/[\u0000-\u001f\u007f-\u009f\\*?[]/.test(rel)) return null;
  if (rel.split("/").some((seg) => !seg || seg === "." || seg === ".." || seg.toLowerCase() === ".git")) return null;
  const lower = rel.toLowerCase();
  if (within(lower, WORKTREE_DIR) || within(WORKTREE_DIR, lower)) return null;
  return rel;
}

function pathList(value: unknown, key: "share" | "copy", max: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`“${key}” must be a list of paths`);
  if (value.length > max) throw new Error(`“${key}” lists more than ${max} paths`);
  const out: string[] = [];
  for (const entry of value) {
    const rel = seedPath(entry);
    if (rel === null) {
      const shown = typeof entry === "string" ? `“${entry.replace(/[^\x20-\x7e]/g, "?").slice(0, 80)}”` : "an entry that is not text";
      throw new Error(`“${key}” has ${shown}, which is not a plain path inside the repository`);
    }
    if (!out.includes(rel)) out.push(rel);
  }
  return out;
}

/** Throws Error with a sentence a person can read; never returns a partly valid config. */
export function parseWorktreeConfig(raw: string): WorktreeConfig {
  if (bytes(raw) > MAX_CONFIG_BYTES) throw new Error("the file is larger than 64 KiB");
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("the file is not valid JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("the file must hold one JSON object");
  const file = value as Record<string, unknown>;
  if (file.version !== 1) throw new Error("“version” must be 1");
  const share = pathList(file.share, "share", MAX_SHARE);
  const copy = pathList(file.copy, "copy", MAX_COPY);
  if (file.setup === undefined) return { version: 1, share, copy };
  if (typeof file.setup !== "string") throw new Error("“setup” must be the text of a shell script");
  if (bytes(file.setup) > MAX_SETUP_BYTES) throw new Error("“setup” is larger than 16 KiB");
  if (file.setup.includes("\u0000")) throw new Error("“setup” holds a character a shell script cannot have");
  // The dialog shows this text and the person approves what they read. Control characters (a carriage return, an
  // escape), zero-width characters and the ones that reorder text would let a script read as something it is not.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused here.
  if (/[\u0001-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/.test(file.setup)) throw new Error("“setup” holds characters that cannot be shown as they are");
  const setup = file.setup.trim();
  return setup ? { version: 1, share, copy, setup } : { version: 1, share, copy };
}

/** SHA-256 (hex) of the trimmed script: the identity an approval is for. */
export function setupHash(script: string): string {
  return sha256Hex(script.trim());
}

/** Approved setup scripts by main checkout path, newest first. */
export type WorktreeTrust = Record<string, { hashes: string[]; at: number }>;
export const MAX_TRUSTED_HASHES = 20; // per repository
export const MAX_TRUSTED_REPOS = 200; // oldest `at` dropped first

const HASH = /^[0-9a-f]{64}$/;

/** A stored approval list with everything malformed dropped (it comes back from storage, so it is not taken on faith). */
export function readWorktreeTrust(value: unknown): WorktreeTrust {
  const out: WorktreeTrust = {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) return out;
  for (const [repo, entry] of Object.entries(value)) {
    if (typeof entry !== "object" || entry === null) continue;
    const { hashes, at } = entry as { hashes?: unknown; at?: unknown };
    if (!Array.isArray(hashes) || typeof at !== "number" || !Number.isFinite(at)) continue;
    const kept = hashes.filter((h): h is string => typeof h === "string" && HASH.test(h)).slice(0, MAX_TRUSTED_HASHES);
    if (kept.length) out[repo] = { hashes: kept, at };
  }
  return out;
}

export function setupTrusted(trust: WorktreeTrust | undefined, repo: string, hash: string): boolean {
  return !!trust && Object.hasOwn(trust, repo) && trust[repo].hashes.includes(hash);
}

/** `trust` with `hash` approved for `repo`, newest first. Returns `trust` itself when the hash is already the newest. */
export function withSetupTrusted(trust: WorktreeTrust | undefined, repo: string, hash: string, now: number): WorktreeTrust {
  const had = trust && Object.hasOwn(trust, repo) ? trust[repo].hashes : [];
  if (trust && had[0] === hash) return trust;
  const next: WorktreeTrust = { ...trust, [repo]: { hashes: [hash, ...had.filter((h) => h !== hash)].slice(0, MAX_TRUSTED_HASHES), at: now } };
  const repos = Object.keys(next);
  if (repos.length <= MAX_TRUSTED_REPOS) return next;
  const keep = repos.sort((a, b) => next[b].at - next[a].at).slice(0, MAX_TRUSTED_REPOS);
  return Object.fromEntries(keep.map((r) => [r, next[r]]));
}

export const SETUP_TIMEOUT_MS = 15 * 60_000;
/** How much of the script's output the Changes pane shows: the last 64 KiB. */
export const SETUP_OUTPUT_CHARS = 64 * 1024;

/**
 * `sh -c <script> mini-worktree-setup <repo> <worktree>`: the script reads the two paths as "$1" and "$2". They are
 * arguments, not variables, because the host starts commands with a cleared environment.
 */
export function setupCommand(script: string, repo: string, worktree: string): { command: "sh"; args: string[]; cwd: string; timeoutMs: number } {
  return { command: "sh", args: ["-c", script, "mini-worktree-setup", repo, worktree], cwd: worktree, timeoutMs: SETUP_TIMEOUT_MS };
}

/** What the "New worktree thread" dialog shows from `.mini/worktree.json`. */
export interface WorktreeSeedPlan {
  share: string[];
  copy: string[];
  setup?: { script: string; hash: string; trusted: boolean };
  /** Set when the preview cannot be used; nothing from it is applied. */
  problem?: string;
  /**
   * Set when the person took back the Agent's access to the folder (`ui/accessTaken.ts`): the file was not read, so nothing
   * from it is applied, and the dialog shows one line with Open in Library in its place.
   */
  taken?: true;
  /** A temporary read failure, not a missing, inaccessible, or invalid configuration. */
  retryableRead?: true;
}

/** What a person chose in the dialog: the lists as shown, and the hash of the script they approved (absent: do not run it). */
export interface WorktreeSeedChoice { share: string[]; copy: string[]; setupHash?: string }

const WHY: Record<NonNullable<GitWorktreeSeeded["reason"]>, string> = {
  missing: "it is not in the main checkout",
  symlink: "it is a link, or is behind one",
  not_directory: "it is not a folder",
  not_file: "it is not a file",
  too_large: "it is larger than 1 MiB",
  not_ignored: "it is not ignored by git",
  exists: "the branch already has it",
  failed: "it could not be made",
};

/** Seed entries as they come back from the host or from storage, with anything malformed dropped. */
export function readSeeded(value: unknown): GitWorktreeSeeded[] {
  if (!Array.isArray(value)) return [];
  const out: GitWorktreeSeeded[] = [];
  for (const entry of value.slice(0, MAX_SHARE + MAX_COPY)) {
    if (typeof entry !== "object" || entry === null) continue;
    const { path, kind, done, reason } = entry as Record<string, unknown>;
    if (typeof path !== "string" || (kind !== "share" && kind !== "copy") || typeof done !== "boolean") continue;
    if (done) out.push({ path, kind, done });
    else out.push({ path, kind, done, reason: typeof reason === "string" && Object.hasOwn(WHY, reason) ? (reason as keyof typeof WHY) : "failed" });
  }
  return out;
}

/**
 * One line about what was linked and copied, e.g. "Linked node_modules. Did not copy .env.local: it is not ignored by
 * git." Undefined unless at least one entry was left out: when everything asked for was done there is nothing to tell.
 */
export function seedNote(seeded: readonly GitWorktreeSeeded[] | undefined): string | undefined {
  if (!seeded?.some((e) => !e.done)) return undefined;
  const done = (kind: GitWorktreeSeeded["kind"]) => seeded.filter((e) => e.done && e.kind === kind).map((e) => e.path);
  const parts: string[] = [];
  const linked = done("share");
  const copied = done("copy");
  if (linked.length) parts.push(`Linked ${linked.join(", ")}.`);
  if (copied.length) parts.push(`Copied ${copied.join(", ")}.`);
  for (const e of seeded) if (!e.done) parts.push(`Did not ${e.kind === "share" ? "link" : "copy"} ${e.path}: ${WHY[e.reason ?? "failed"]}.`);
  return parts.join(" ");
}
