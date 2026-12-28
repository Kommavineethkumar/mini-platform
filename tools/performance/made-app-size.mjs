// What a package of an app made in Builder holds, and how large it is.
//
//   node tools/performance/made-app-size.mjs            every ready-made app of Builder, and one of blocks
//   APPS=desk,stock  only these      PARTS=1  each file of each package      OUT=file  every number, as JSON
//
// The first number is the package, the second what is in it: what it takes on the computer once it is installed. Builder's own code is
// bundled and minified the way its build does, because a package holds that code as text: a package made by the tests, from source, is
// larger. No Mini and no browser; it writes only in target/.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "../.."), BUILDER = join(ROOT, "apps/builder");
const vite = createRequire(join(BUILDER, "package.json")).resolve("vite/package.json"), esbuild = createRequire(vite)("esbuild");

/** Builder's own code that makes packages, minified as its build does it. */
export async function builderCode(entry = `
  export { installPackage } from "./src/core/package";
  export { unzipStored } from "./src/core/zip";
  export { withApp } from "./src/core/app/history";
  export { draftOf } from "./src/core/blueprints";
  export { applyVisual, block, visualOf } from "./src/core/visual";
  export { makeReady, READY } from "./src/core/ready/index";`) {
  const { Window } = await import(pathToFileURL(createRequire(join(BUILDER, "package.json")).resolve("happy-dom")).href);
  const win = new Window();
  for (const k of ["window", "document", "DOMParser", "Node", "Element", "HTMLElement", "NodeFilter", "XMLSerializer"]) globalThis[k] ??= k === "window" ? win : win[k];
  const raw = { name: "raw", setup(b) {
    b.onResolve({ filter: /\?raw$/ }, async (a) => ({ path: (await b.resolve(a.path.slice(0, -4), { resolveDir: a.resolveDir, kind: "import-statement" })).path, namespace: "raw" }));
    b.onLoad({ filter: /.*/, namespace: "raw" }, async (a) => ({ contents: (await import("node:fs")).readFileSync(a.path, "utf8"), loader: "text" }));
  } };
  const outfile = join(ROOT, "target/made-app-size/builder.mjs");
  await esbuild.build({ stdin: { contents: entry, resolveDir: BUILDER, loader: "ts" }, outfile, bundle: true, minify: true, charset: "utf8", target: "es2022", platform: "browser", format: "esm", jsx: "automatic", jsxImportSource: "preact", loader: { ".html": "text", ".txt": "text", ".svg": "text", ".css": "text" }, define: { "import.meta.env.DEV": "false" }, plugins: [raw], logLevel: "error" });
  return import(`${pathToFileURL(outfile).href}?${Date.now()}`);
}

/** Each package as its files: `{ id, bytes, unpacked, files: { path: text } }`. */
export async function madeFiles(code, ids) {
  const { installPackage, unzipStored, withApp, draftOf, makeReady, READY, applyVisual, block, visualOf } = code, base = draftOf("focus");
  const all = [{ id: "blocks", bytes: installPackage(applyVisual(base, { ...visualOf(base), blocks: [block("Hero"), block("List"), block("Form")] })) }];
  for (const id of ids ?? READY.map((r) => r.id)) {
    const { html, header } = await makeReady(id);
    all.push({ id, bytes: installPackage({ ...withApp({ ...base, id: `local.size${id}`, name: header.name }, { html, header, turns: [], head: -1, snapshots: {} }), teamKey: `size${id}`.slice(0, 16) }) });
  }
  return all.map(({ id, bytes }) => {
    const files = unzipStored(bytes);
    return { id, bytes: bytes.length, unpacked: Object.values(files).reduce((n, text) => n + Buffer.byteLength(text), 0), files };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const made = await madeFiles(await builderCode(), process.env.APPS?.split(","));
  const kb = (n) => `${(n / 1024).toFixed(1)} KB`.padStart(10);
  for (const m of made) {
    console.log(`${m.id.padEnd(14)}${kb(m.bytes)}  holds ${kb(m.unpacked)}`);
    if (process.env.PARTS) for (const [path, text] of Object.entries(m.files)) console.log(`    ${path.padEnd(28)}${kb(Buffer.byteLength(text))}`);
  }
  const total = made.reduce((n, m) => n + m.bytes, 0);
  console.log(`${"together".padEnd(14)}${kb(total)}  for ${made.length} apps`);
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(made.map(({ files, ...m }) => ({ ...m, files: Object.fromEntries(Object.entries(files).map(([p, t]) => [p, Buffer.byteLength(t)])) })), null, 1));
}
