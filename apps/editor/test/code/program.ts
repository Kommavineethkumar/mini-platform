// A real language program for a test: its pipes as a Transport (the host's half of the job in the app), and a project in a folder
// of its own. Tests that need a program are skipped where it is not installed.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createCodeClient, type CodeClient } from "../../src/code/client";
import type { Transport } from "../../src/code/rpc";
import { SERVERS } from "../../src/code/servers";

/** rustup picks a toolchain by folder, and a test's folder has none: the one this repository uses, by its own path. */
const sysroot = spawnSync("rustc", ["--print", "sysroot"], { cwd: import.meta.dirname, timeout: 20_000 }).stdout?.toString().trim();
const PLACES = [...(sysroot ? [join(sysroot, "bin")] : []), ...(process.env.PATH ?? "").split(delimiter), "/opt/lsp/bin", join(homedir(), ".local/bin"), join(homedir(), ".cargo/bin"), join(homedir(), "go/bin")];
/** Where a program is, and for rust-analyzer only when it answers: rustup leaves a stand-in for one that is not installed. */
export function programAt(name: string): string | null {
  const found = PLACES.map((dir) => join(dir, name)).find((file) => existsSync(file));
  if (!found) return null;
  return name !== "rust-analyzer" || spawnSync(found, ["--version"], { timeout: 20_000 }).status === 0 ? found : null;
}

export interface Running extends Transport { stderr(): string; kill(): void }
export function runProgram(file: string, args: string[], cwd: string): Running {
  const child = spawn(file, args, { cwd, env: { ...process.env, PATH: PLACES.join(delimiter) } });
  let rest = Buffer.alloc(0), err = "", onMessage = (_: string) => {}, onClose = () => {}, over = false;
  child.stdout.on("data", (chunk: Buffer) => {
    rest = Buffer.concat([rest, chunk]);
    for (;;) {
      const head = rest.indexOf("\r\n\r\n");
      if (head < 0) return;
      const length = Number(/content-length: *(\d+)/i.exec(rest.subarray(0, head).toString("ascii"))?.[1]), end = head + 4 + length;
      if (rest.length < end) return;
      const body = rest.subarray(head + 4, end).toString("utf8");
      rest = rest.subarray(end);
      onMessage(body);
    }
  });
  child.stderr.on("data", (chunk: Buffer) => { err = (err + chunk.toString("utf8")).slice(-8000); });
  child.on("exit", () => { if (!over) { over = true; onClose(); } });
  child.stdin.on("error", () => { /* it ended first */ });
  return {
    send: (body) => { child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`); },
    onMessage: (fn) => { onMessage = fn; },
    onClose: (fn) => { onClose = fn; },
    close: () => { setTimeout(() => child.kill(), 300).unref(); },
    kill: () => { child.kill("SIGKILL"); },
    stderr: () => err,
  };
}

export interface Project { root: string; write(path: string, text: string): void; remove(): void }
export function projectWith(files: Record<string, string>): Project {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mini-code-")));
  const write = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  for (const [path, text] of Object.entries(files)) write(path, text);
  return { root, write, remove: () => { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } };
}

export function startClient(id: string, command: string, file: string, root: string, projects: string[] = []): { client: CodeClient; program: Running } {
  const server = SERVERS.find((s) => s.id === id), args = server?.commands.find((c) => c.command === command)?.args;
  if (!server || !args) throw new Error(`No ${command} for ${id}`);
  const program = runProgram(file, args, root);
  return { client: createCodeClient({ transport: program, root, server, projects, logTail: async () => program.stderr() }), program };
}

/** Wait for `look` to find something, asking again and again. */
export async function until<T>(look: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 60_000, what = "it"): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Waited ${ms} ms for ${what}`);
    await new Promise((r) => { setTimeout(r, 50); });
  }
}
/** The place of `needle` in `text`, moved `by` characters. */
export function placeOf(text: string, needle: string, by = 0): { line: number; col: number } {
  const at = text.indexOf(needle);
  if (at < 0) throw new Error(`No ${needle}`);
  const before = text.slice(0, at + by);
  return { line: before.split("\n").length - 1, col: before.length - (before.lastIndexOf("\n") + 1) };
}
