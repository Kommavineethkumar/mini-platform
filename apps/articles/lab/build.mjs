// Writes the preview as ONE file with everything inside: node apps/articles/lab/build.mjs out.html
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const out = process.argv[2];
if (!out) { console.error("Say where to write it: node apps/articles/lab/build.mjs out.html"); process.exit(2); }
const from = createRequire(join(root, "package.json"));
const { build } = await import(pathToFileURL(from.resolve("vite")).href);
const plugin = await import(pathToFileURL(from.resolve("@preact/preset-vite")).href);
const preact = plugin.preact ?? plugin.default?.default ?? plugin.default;
const result = await build({
  root, configFile: false, logLevel: "warn", plugins: [preact()],
  resolve: { alias: [{ find: /^@mini\/sdk$/, replacement: join(root, "lab/mini.ts") }] },
  define: { "process.env.NODE_ENV": '"production"' },
  build: { write: false, target: "es2022", assetsInlineLimit: Number.MAX_SAFE_INTEGER, cssCodeSplit: false, lib: { entry: join(root, "lab/main.tsx"), formats: ["iife"], name: "ArticlesLab", fileName: "lab" } },
});
const files = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
const js = files.filter((f) => f.type === "chunk").map((f) => f.code).join("\n").replaceAll("\ufffd", "\\ufffd");
const css = files.filter((f) => f.type === "asset" && f.fileName.endsWith(".css")).map((f) => f.source).join("\n");
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Articles preview</title>
<style>${css.replaceAll("</style", "<\\/style")}</style></head>
<body><div id="app"></div>
<script>${js.replaceAll("</script", "<\\/script")}</script></body></html>
`;
mkdirSync(dirname(resolve(out)), { recursive: true });
writeFileSync(resolve(out), html);
console.log(`${resolve(out)}  ${Math.round(html.length / 1024)} KB`);
