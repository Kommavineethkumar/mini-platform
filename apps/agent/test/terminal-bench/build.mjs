// Bundles the bridge, so Node runs Mini's TypeScript loop as it is.
import { build } from "vite";
const root = import.meta.dirname;
await build({ root, configFile: false, logLevel: "warn", build: { ssr: `${root}/bridge.ts`, outDir: `${root}/.build`, emptyOutDir: true, minify: false, target: "node24", rollupOptions: { output: { entryFileNames: "bridge.mjs" } } }, ssr: { noExternal: true } });
