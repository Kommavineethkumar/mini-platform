// Test helper: the shell's modules, and the check that each one loads when it is the first import of a fresh module graph
// (why: importOrder.ui.test.ts). Every module means a whole graph of its own: over 110,000 module loads for 1,266 modules,
// some three and a half minutes and 2 GB of memory in one worker. So the work is shared out over PARTS test files, which run
// side by side where there are cores for it and give their memory back in between. Nothing is sampled: the parts add up to
// every module, which importOrder.ui.test.ts checks.
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const SRC = __dirname;
export const PARTS = 4;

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

/** The modules of part `n` (1 to PARTS). Dealt out like cards, so that the heavy ones (frame/, pages/) are spread evenly. */
export const partOf = (n: number): string[] => modules.filter((_, i) => i % PARTS === n - 1);

/** Declares the test for part `n`. One test per module would be slow to report; every failure is collected so a fix sees them all. */
export function loadsFirst(n: number): void {
  afterEach(() => { vi.resetModules(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

  it(`every module loads when it is the first import of a fresh module graph (part ${n} of ${PARTS})`, async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    const failed: string[] = [];
    for (const f of partOf(n)) {
      // A module may start loading another one by itself. Clearing the graph under a load that is still on its way can leave the next import waiting for ever.
      await vi.dynamicImportSettled();
      vi.resetModules();
      try { await import(/* @vite-ignore */ `./${f.replace(/\.tsx?$/, "")}`); }
      catch (e) { failed.push(`${f}: ${(e as Error).message.split("\n")[0]}`); }
    }
    expect(failed).toEqual([]);
  }, 300_000); // About a minute; several on a machine that is busy with other work.
}
