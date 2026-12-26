// The shell's modules, and the check of importOrder.ui.test.ts for one part of them. Each module is loaded into a graph of its own, which
// takes a few tenths of a second, and there are some 1,500: in one file that outlasts any sensible limit, so each part is a test file
// (importOrder.1.ui.test.ts and on) and vitest runs as many side by side as the computer has room for.
import { afterEach, expect, it, vi } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** How many `importOrder.<n>.ui.test.ts` files there are; importOrder.ui.test.ts checks that none is missing. */
export const PARTS = 8;

const SRC = join(__dirname);
// A browser fixture is an entry for its own page (it renders into that page's markup), never a module the shell imports.
const skip = (f: string) => /\.(test|ui\.test|fixture)\.tsx?$/.test(f) || f.endsWith(".d.ts") || f.endsWith(".css");
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(n) && !skip(n)) out.push(p);
  }
  return out;
}
export const modules = walk(SRC).map((p) => relative(SRC, p)).filter((f) => f !== "main.tsx" && f !== "vite-env.d.ts").sort();
export const partOf = (part: number): string[] => modules.filter((_, i) => i % PARTS === part - 1);

export const freshAfterEach = (): void => { afterEach(() => { vi.resetModules(); vi.unstubAllGlobals(); document.body.innerHTML = ""; }); };

/** Every module of the part, first into a fresh graph. Every failure is collected, so a fix sees them all. */
export function loadsFirst(part: number): void {
  freshAfterEach();
  it(`every module loads when it is the first import of a fresh module graph, part ${part} of ${PARTS}`, async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    const failed: string[] = [];
    for (const f of partOf(part)) {
      vi.resetModules();
      try { await import(/* @vite-ignore */ `./${f.replace(/\.tsx?$/, "")}`); }
      catch (e) { failed.push(`${f}: ${(e as Error).message.split("\n")[0]}`); }
    }
    expect(failed).toEqual([]);
  }, 300_000);
}
