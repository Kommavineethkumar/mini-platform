#!/usr/bin/env node
// The page library of `mini app new --stack …`: @mini/sdk as one packed file, because those projects are built with no Mini checkout.
//
//   node tools/build-starter-sdk.mjs [--check]     writes tools/templates/app-server/src/mini.js.gz, or says that it is out of date
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { build } = createRequire(createRequire(join(root, "ui/shell/package.json")).resolve("vite"))("esbuild");
const out = join(root, "tools/templates/app-server/src/mini.js.gz");
const { outputFiles } = await build({
  stdin: { contents: 'export { mini } from "./src/index.ts"; export { createHelper } from "./src/helper.ts";', resolveDir: join(root, "sdk/js"), loader: "ts" },
  bundle: true, minify: true, format: "esm", target: "es2022", legalComments: "none", write: false, logLevel: "warning",
});
const text = Buffer.from(outputFiles[0].contents);
if (process.argv.includes("--check")) {
  if (gunzipSync(readFileSync(out)).equals(text)) process.exit(0);
  console.error("The starter's copy of @mini/sdk is out of date. Run: node tools/build-starter-sdk.mjs");
  process.exit(1);
}
const packed = gzipSync(text, { level: 9 });
packed[9] = 255; // the operating system byte: the same file from every computer
writeFileSync(out, packed);
console.log(`Wrote mini.js.gz: ${text.length} bytes, ${packed.length} packed`);
