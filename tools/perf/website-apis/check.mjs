#!/usr/bin/env node
// A website as an API, tried in WebKitGTK, the engine Mini uses on Linux (docs/design/website-apis.md): node tools/perf/website-apis/check.mjs
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pages } from "./webkit.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "../../.."), app = join(root, "apps/browser/src/siteApi");
const req = createRequire(join(root, "ui/kit/package.json")), { build } = createRequire(req.resolve("vite/package.json"))("esbuild");
const out = await build({ stdin: { contents: `export * from "./core/pageScript"; export * from "./core/learn"; export * from "./core/answer";`, resolveDir: app, loader: "ts" }, bundle: true, write: false, format: "esm", logLevel: "error" });
const core = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`), { scenario } = await import(join(app, "scenario.fixture.mjs")), b = await pages();
try { await scenario(b, core); console.log("ok"); } finally { b.close(); }
