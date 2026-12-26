// Run from apps/browser with node ../editor/test/run-browser.mjs src/siteApi/api.browser.mjs
import { chromium } from "playwright-core";
import { createRequire } from "node:module";
import { scenario } from "./scenario.fixture.mjs";

const { build } = createRequire(createRequire(import.meta.url).resolve("vite/package.json"))("esbuild");
const out = await build({ stdin: { contents: `export * from "./core/pageScript"; export * from "./core/learn"; export * from "./core/answer";`, resolveDir: new URL(".", import.meta.url).pathname, loader: "ts" }, bundle: true, write: false, format: "esm", logLevel: "error" });
const core = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH }), ctx = await browser.newContext(), pages = new Map();
const pageOf = async (name) => { if (!pages.has(name)) pages.set(name, ctx.newPage()); return pages.get(name); };
try {
  await scenario({ page: (name) => ({ open: async (url) => { await (await pageOf(name)).goto(url); }, eval: async (js) => (await pageOf(name)).evaluate(js) }), clear: () => ctx.clearCookies() }, core);
  console.log("ok");
} finally { await browser.close(); }
