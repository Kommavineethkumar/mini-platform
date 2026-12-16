// Persistent Vite build worker: imports Vite + Rollup + esbuild ONCE and builds multiple
// workspace packages sequentially over Node IPC, eliminating ~25x cold Node/Vite startups.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

let vitePromise = null;
function loadVite(root) {
  if (!vitePromise) {
    const viteEntry = join(root, "node_modules", "vite", "dist", "node", "index.js");
    vitePromise = import(pathToFileURL(viteEntry).href);
  }
  return vitePromise;
}

process.on("message", async (msg) => {
  if (!msg || msg.type !== "build") return;
  const { id, root, pkgDir, configFile, verbose } = msg;
  const prevCwd = process.cwd();
  try {
    const vite = await loadVite(root);
    const resolvedConfig = configFile
      ? join(pkgDir, configFile)
      : ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs"]
          .map((f) => join(pkgDir, f))
          .find(existsSync);
    if (!resolvedConfig || !existsSync(resolvedConfig)) {
      throw new Error(`No vite config found in ${pkgDir}`);
    }
    process.chdir(pkgDir);
    await vite.build({
      root: pkgDir,
      configFile: resolvedConfig,
      logLevel: verbose ? "info" : "error",
    });
    process.send?.({ id, ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.stack || err.message : String(err);
    process.send?.({ id, ok: false, error: message });
  } finally {
    try { process.chdir(prevCwd); } catch {}
  }
});
