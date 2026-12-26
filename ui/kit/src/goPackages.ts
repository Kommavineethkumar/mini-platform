// `go test ./...` names a failed test's file without its folder, and the package it is in after it ("FAIL shop/cart"). The module's
// name in go.mod turns that package into a folder, so the file can be opened. Beside ./testResults.ts, whose tests it completes.
// It reads through `io` and guesses nothing: the file has to be there, and in exactly one of the places it could be.
import { workFolder } from "./problems";
import { resolvePath } from "./resolvePath";
import type { TestRunFound } from "./testResults";

export interface GoIo { read(path: string): Promise<string>; exists(path: string): Promise<boolean> }

const MOST_UP = 24, MOST_MODULES = 40;
const bare = (s: string) => s.trim().replace(/^["`]|["`]$/g, "");
const lines = (text: string) => text.split(/\r\n?|\n/).map((l) => l.replace(/\/\/.*$/, "").trim());

/** The module's name in a go.mod. */
export function moduleName(text: string): string | null {
  for (const l of lines(text)) { const m = /^module\s+(\S+)$/.exec(l); if (m?.[1]) return bare(m[1]); }
  return null;
}
/** The folders a go.work uses, as written there. */
export function workUses(text: string): string[] {
  const out: string[] = [];
  let within = false;
  for (const l of lines(text)) {
    if (within) { if (l === ")") within = false; else if (l) out.push(bare(l)); continue; }
    if (/^use\s*\($/.test(l)) within = true;
    else { const m = /^use\s+(\S.*)$/.exec(l); if (m?.[1]) out.push(bare(m[1])); }
  }
  return out;
}

const readOr = (io: GoIo, path: string) => io.read(path).catch(() => null);
/** The modules a command in `from` can test: that of the go.mod above it, and those of a go.work. */
async function modules(from: string, io: GoIo): Promise<{ name: string; dir: string }[]> {
  const dirs = new Set<string>();
  let own = false;
  for (let d = from, i = 0; i < MOST_UP; i++) {
    if (!own && await io.exists(resolvePath("go.mod", d)).catch(() => false)) { own = true; dirs.add(d); }
    const work = await io.exists(resolvePath("go.work", d)).catch(() => false) ? await readOr(io, resolvePath("go.work", d)) : null;
    if (work !== null) { for (const use of workUses(work).slice(0, MOST_MODULES)) dirs.add(resolvePath(use, d)); break; }
    const up = resolvePath("..", d);
    if (up === d) break;
    d = up;
  }
  const all = await Promise.all([...dirs].map(async (dir) => ({ dir, name: moduleName(await readOr(io, resolvePath("go.mod", dir)) ?? "") })));
  return all.flatMap(({ dir, name }) => (name ? [{ dir, name }] : []));
}

/** Give each failed test of Go that has only a file's bare name its full path, where there is one. True when something was found. */
export async function placeGoTests(run: TestRunFound | null, at: { command: string | null; cwd: string }, io: GoIo): Promise<boolean> {
  const todo = run?.runner === "go" ? run.tests.filter((t) => t.path === null && t.file && t.pkg) : [], from = workFolder(at.command, at.cwd);
  if (!todo.length || !from) return false;
  const known = await modules(from, io), seen = new Map<string, Promise<string | null>>();
  const find = async (pkg: string, file: string): Promise<string | null> => {
    const could = known.flatMap((m) => (pkg === m.name ? [resolvePath(file, m.dir)] : pkg.startsWith(`${m.name}/`) ? [resolvePath(`${pkg.slice(m.name.length + 1)}/${file}`, m.dir)] : []));
    const there = (await Promise.all([...new Set(could)].map(async (p) => ((await io.exists(p).catch(() => false)) ? [p] : [])))).flat();
    return there.length === 1 ? there[0] ?? null : null;
  };
  let found = false;
  for (const t of todo) {
    const pkg = t.pkg ?? "", file = t.file ?? "", key = `${pkg}\n${file}`;
    if (!seen.has(key)) seen.set(key, find(pkg, file));
    const path = await seen.get(key);
    if (path) { t.path = path; found = true; }
  }
  return found;
}
