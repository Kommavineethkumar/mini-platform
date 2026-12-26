/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import { defineMiniApp } from "@mini/sdk/vite";
import { build, type Plugin } from "vite";

/**
 * The page script for shared records, built from its source for the tests. The app's own build takes the one the SDK's build
 * made (`sdk/js/dist`), which a checkout that only runs tests does not have, or has from an earlier source.
 */
function teamRecordsFromSource(): Plugin {
  const id = "\0team-records-from-source";
  let text: Promise<string> | undefined;
  const make = async () => {
    const out = await build({ configFile: fileURLToPath(new URL("../../sdk/js/teamRecords.iife.config.ts", import.meta.url)), logLevel: "error", build: { write: false } });
    const first = (Array.isArray(out) ? out[0] : out) as { output: { code?: string }[] };
    return `export default ${JSON.stringify(first.output[0]?.code ?? "")}`;
  };
  return { name: "team-records-from-source", enforce: "pre", resolveId: (from) => (from === "@mini/sdk/team-records.iife?raw" ? id : undefined), load: (from) => (from === id ? (text ??= make()) : undefined) };
}

// Vitest swaps CSS for an empty string unless told otherwise; the preview embeds Mini's tokens.css as text, so tests need the real file.
export default defineMiniApp({
  root: import.meta.dirname,
  vite: { ...(process.env.VITEST ? { plugins: [teamRecordsFromSource()] } : {}), test: { css: { include: [/tokens\.css/] } } },
});
