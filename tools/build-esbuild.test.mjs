import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { SHARED_DOCUMENTS_HREF, buildAppWithEsbuild, buildSharedDocuments, repeatedStyles, runtimeNames, sharedDocumentsPlugin } from "./build-esbuild.mjs";
import { runsAlone } from "./esbuild-barrels.mjs";
import { readStatements } from "./esbuild-split.mjs";

/** A folder with stand-ins for the kit, the SDK and Preact, and the given apps (`src/main.ts` text, and the group it names). */
function workspace(t, apps) {
  const root = mkdtempSync(join(tmpdir(), "mini-runtime-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const lib = (name, files) => {
    put(`node_modules/${name}/package.json`, JSON.stringify({ name, type: "module", exports: Object.fromEntries(Object.keys(files).filter((f) => f.endsWith(".js")).map((f) => [f === "index.js" ? "." : `./${f.slice(0, -3)}`, `./${f}`])) }));
    for (const [file, text] of Object.entries(files)) put(`node_modules/${name}/${file}`, text);
  };
  lib("@mini/kit", { "index.js": `import "./kit.css";\nexport const Button = () => "kit-button-code";\nexport const Field = () => "kit-field-code";\nexport const Unused = () => "kit-unused-code";`, "kit.css": ".kit{color:red}" });
  lib("@mini/sdk", { "index.js": `export const mini = { name: "sdk-code", late: () => import("./late.js") };`, "late.js": `export const late = "late-code";` });
  lib("preact", { "index.js": `export const render = () => "preact-code";\nexport const Fragment = {};`, "hooks.js": `export const useState = () => "hooks-code";`, "jsx-runtime.js": `export const jsx = () => 1, jsxs = () => 2, Fragment = {};` });
  for (const [name, { main, runtime, css }] of Object.entries(apps)) {
    put(`apps/${name}/package.json`, JSON.stringify({ name: `@mini-app/${name}`, ...(runtime ? { mini: { runtime } } : {}) }));
    put(`apps/${name}/manifest.json`, JSON.stringify({ id: `dev.test.${name}` }));
    put(`apps/${name}/index.html`, `<!doctype html><html><head></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>`);
    put(`apps/${name}/src/main.ts`, main);
    if (css) put(`apps/${name}/src/styles.css`, css);
  }
  const dir = (name) => join(root, "apps", name);
  const assets = (name) => { const at = join(dir(name), "dist/ui/assets"); return Object.fromEntries(readdirSync(at).sort().map((f) => [f, readFileSync(join(at, f), "utf8")])); };
  return { root, put, dir, assets, html: (name) => readFileSync(join(dir(name), "dist/ui/index.html"), "utf8") };
}
const pick = (files, re) => Object.keys(files).filter((f) => re.test(f));
const scripts = (files, re) => pick(files, /\.js$/).filter((f) => re.test(f)).map((f) => files[f]).join("\n");
/** The scripts a page asks for before it can run. */
const atStart = (html, files) => [...html.matchAll(/(?:modulepreload"|type="module")[^>]*\/([^"/]+\.js)"/g)].map(([, f]) => files[f]).join("\n");

const ONE = { runtime: "small", css: ".one{color:blue}", main: `import "@mini/kit";\nimport { mini } from "@mini/sdk";\nimport { Button } from "@mini/kit";\nimport "./styles.css";\nconsole.log(Button(), mini.late(), "one-code");` };
const TWO = { runtime: "small", main: `import "@mini/kit";\nimport { Field as F, Unsaid, type FieldProps } from "@mini/kit";\n/* a comment may say\nimport, and later from "@mini/kit" */\nimport { useState } from "preact/hooks";\nimport type { Nothing } from "@mini/kit";\nconsole.log(F(), useState(), "two-code" as string as FieldProps | Nothing | Unsaid);` };

test("what apps of one group share is the same files, and their own code is beside them", async (t) => {
  const w = workspace(t, { one: ONE, two: TWO, alone: { main: ONE.main.replace(`import "./styles.css";\n`, "") } });
  await Promise.all(["one", "two", "alone"].map((a) => buildAppWithEsbuild(w.dir(a))));
  const one = w.assets("one"), two = w.assets("two"), alone = w.assets("alone");

  const shared = Object.keys(one).filter((f) => f in two);
  for (const f of shared) assert.equal(one[f], two[f], `${f} is the same in both`);
  assert.equal(pick(one, /^small-.*\.css$/).filter((f) => shared.includes(f)).length, 1, "their stylesheet");
  assert.ok(shared.some((f) => /^late-/.test(f)), "a part of the SDK loaded later");

  const runtime = shared.map((f) => one[f]).join("\n"), own = one[pick(one, /^index-.*\.js$/)[0]];
  for (const code of ["kit-button-code", "kit-field-code", "sdk-code", "hooks-code"]) assert.ok(runtime.includes(code), code);
  assert.ok(!runtime.includes("kit-unused-code"), "what no app of the group uses is left out");
  assert.ok(own.includes("one-code") && !own.includes("kit-button-code") && !own.includes("sdk-code"));

  assert.ok(runtime.includes("preact-code"), "all of Preact is there, for the libraries an app uses");

  // An app that names no group is one bundle, as before.
  assert.equal(pick(alone, /^small-/).length, 0);
  assert.ok(scripts(alone, /^index-/).includes("kit-button-code"));
});

test("the page loads the kit's styles before the app's, and the runtime at the same time as the app", async (t) => {
  const w = workspace(t, { one: ONE });
  await buildAppWithEsbuild(w.dir("one"));
  const html = w.html("one");
  const at = (re) => { const i = html.search(re); assert.ok(i >= 0, `${re} in ${html}`); return i; };
  assert.ok(at(/rel="stylesheet"[^>]*small-[^"]*\.css/) < at(/rel="stylesheet"[^>]*index-[^"]*\.css/));
  assert.ok(at(/rel="modulepreload"[^>]*small-[^"]*\.js/) < at(/type="module"[^>]*index-[^"]*\.js/));
  assert.match(w.assets("one")[pick(w.assets("one"), /^index-.*\.js$/)[0]], /from\s*"\.\/small-[^"/]+\.js"/);
});

test("the names a group needs: aliases and several lines count, types and tests do not", (t) => {
  const w = workspace(t, { one: ONE, two: TWO });
  w.put("apps/one/src/more.tsx", `import {\n  Button,\n  Field as Box,\n} from "@mini/kit";\n`);
  w.put("apps/one/src/more.test.tsx", `import { Unused } from "@mini/kit";\n`);
  const names = runtimeNames([w.dir("one"), w.dir("two")]);
  assert.deepEqual(names["@mini/kit"], ["Button", "Field", "Unsaid"]);
  assert.deepEqual(names["@mini/sdk"], ["mini"]);
  assert.deepEqual(names["preact/hooks"], ["useState"]);
});

test("an import the runtime cannot name stops the build with the file and what to do", (t) => {
  const w = workspace(t, { one: { runtime: "small", main: `import * as kit from "@mini/kit";\nconsole.log(kit);` } });
  assert.throws(() => runtimeNames([w.dir("one")]), /main\.ts: import and export names from @mini\/kit in braces/);
});

test("what a file of an app passes on from the kit is in the runtime too", async (t) => {
  const w = workspace(t, { one: { runtime: "small", main: `import { Field } from "./parts";\nconsole.log(Field());` } });
  w.put("apps/one/src/parts.ts", `export { Field } from "@mini/kit";`);
  await buildAppWithEsbuild(w.dir("one"));
  const files = w.assets("one");
  assert.ok(scripts(files, /^(?!index-)/).includes("kit-field-code"));
  assert.match(files[pick(files, /^index-.*\.js$/)[0]], /import\s*\{\s*m0_Field\b/);
});

test("a part loaded later adds no second copy of the page's styles, and its own are in the page's", async (t) => {
  const w = workspace(t, { lazy: { css: ".base{color:blue}", main: `import "@mini/kit";\nimport "./styles.css";\nimport("./later").then((m) => m.later());` } });
  w.put("apps/lazy/src/later.ts", `import "./styles.css";\nimport "./later.css";\nexport const later = () => console.log("later-code");`);
  w.put("apps/lazy/src/later.css", ".later{color:green}");
  await buildAppWithEsbuild(w.dir("lazy"));
  const files = w.assets("lazy"), sheets = pick(files, /\.css$/);
  assert.equal(sheets.length, 1, `one stylesheet: ${Object.keys(files)}`);
  assert.ok(w.html("lazy").includes(sheets[0]), "and the page loads it");
  for (const rule of [".kit{", ".base{", ".later{"]) assert.ok(files[sheets[0]].includes(rule), rule);
  assert.ok(pick(files, /\.js$/).length > 1, "the later part is still its own file");
});

test("a script for beside the window is bundled into the app as text", async (t) => {
  const w = workspace(t, { one: { main: `import "@mini/kit";\nimport Beside from "./beside.worker?worker&inline";\nconsole.log(new Beside());` } });
  w.put("apps/one/src/beside.worker.ts", `import { sum } from "./sum";\nself.onmessage = (e: MessageEvent) => { postMessage(sum(e.data, "beside-code")); };`);
  w.put("apps/one/src/sum.ts", `export const sum = (a: unknown, b: string) => [a, b];`);
  await buildAppWithEsbuild(w.dir("one"));
  const files = w.assets("one"), own = files[pick(files, /^index-.*\.js$/)[0]];
  assert.ok(own.includes("beside-code") && own.includes("createObjectURL"), "its code is in the app, and starts from a blob");
  assert.ok(!own.includes("?worker"), "no import is left over");
});

test("a stylesheet with a file of its own is kept", () => {
  const css = (...files) => ({ inputs: Object.fromEntries(files.map((f) => [f, {}])) });
  const outputs = { "out/index.css": css("a.css", "b.css"), "out/same.css": css("b.css"), "out/own.css": css("b.css", "c.css"), "out/index.js": css("a.ts") };
  assert.deepEqual(repeatedStyles({ outputs }, "out/index.css"), ["out/same.css"]);
});

test("a name that only a library of the workspace asks for is in the runtime", async (t) => {
  const w = workspace(t, { one: { runtime: "small", main: `import { past } from "@mini/past";\nconsole.log(past());` } });
  w.put("apps/one/package.json", JSON.stringify({ name: "@mini-app/one", mini: { runtime: "small" }, dependencies: { "@mini/past": "workspace:*" } }));
  w.put("apps/one/node_modules/@mini/past/package.json", JSON.stringify({ name: "@mini/past", type: "module", exports: "./src/index.ts" }));
  w.put("apps/one/node_modules/@mini/past/src/index.ts", `import { Unused } from "@mini/kit";\nexport const past = () => Unused();`);
  await buildAppWithEsbuild(w.dir("one"));
  const files = w.assets("one");
  assert.ok(scripts(files, /^(?!index-)/).includes("kit-unused-code"));
});

test("a file that does something when it is read is there once, also for an app that asks for it, or for one that uses it, by its path", async (t) => {
  const w = workspace(t, {
    one: { runtime: "small", main: `import { days } from "@mini/sdk/days";\nimport { mini } from "@mini/sdk";\nconsole.log(days(), mini.today());` },
    two: { runtime: "small", main: `import { days, type Day } from "@mini/sdk/days";\nimport("./later").then((m) => console.log(m.later()));\nconsole.log(days());` },
  });
  const json = join(w.root, "node_modules/@mini/sdk/package.json"), sdk = JSON.parse(readFileSync(json, "utf8"));
  w.put("node_modules/@mini/sdk/package.json", JSON.stringify({ ...sdk, sideEffects: ["days.js"], exports: { ...sdk.exports, "./days": "./days.js", "./weeks": "./weeks.js", "./plain": "./plain.js" } }));
  w.put("node_modules/@mini/sdk/days.js", `export const days = () => "days-code";`);
  w.put("node_modules/@mini/sdk/weeks.js", `import { days } from "./days.js";\nexport const weeks = () => [days(), "weeks-code", "${"weeks ".repeat(4000)}"];`);
  w.put("node_modules/@mini/sdk/index.js", `import { days } from "./days.js";\nexport const mini = { name: "sdk-code", today: () => days() };`);
  w.put("node_modules/@mini/sdk/plain.js", `export const plain = () => "plain-code";`);
  w.put("apps/two/src/plain.ts", `import { plain } from "@mini/sdk/plain";\nexport { plain };`);
  w.put("apps/two/src/later.ts", `import { weeks } from "@mini/sdk/weeks";\nimport { plain } from "./plain";\nexport const later = () => [weeks(), plain()];`);
  await Promise.all(["one", "two"].map((a) => buildAppWithEsbuild(w.dir(a))));
  for (const name of ["one", "two"]) {
    const files = w.assets(name);
    assert.equal(scripts(files, /./).split("days-code").length, 2, name);
    assert.ok(scripts(files, /^small-|^chunk-/).includes("days-code"), name);
  }
  assert.ok(!scripts(w.assets("one"), /./).includes("weeks-code"), "what only the other app asks for");
  assert.ok(!atStart(w.html("two"), w.assets("two")).includes("weeks-code") && scripts(w.assets("two"), /./).includes("weeks-code"), "what a later part asks for comes later");
  assert.ok(!Object.entries(w.assets("two")).some(([f, text]) => text.includes("plain-code") && f in w.assets("one")), "a file that does nothing stays with the app that asks for it");
  assert.deepEqual(runtimeNames([w.dir("one"), w.dir("two")])["@mini/sdk/days"], ["days"]);
});

/** A kit of several files behind an `index.ts`, as the real one is. */
function kitOfFiles(w, sideEffects = ["src/runs.ts", "**/*.css"]) {
  // Big enough for a file of its own (a small part goes with the rest, for a file fewer to read).
  const big = (name) => `export const ${name} = () => ["kit-${name.toLowerCase()}-code", ${JSON.stringify(name.repeat(4000))}];`;
  // A folder of the workspace, which `node_modules` links to.
  w.put("kit/package.json", JSON.stringify({ name: "@mini/kit", type: "module", exports: "./src/index.ts", sideEffects }));
  w.put("kit/src/index.ts", `import "./runs";\nexport { Button } from "./Button";\nexport { Field, type FieldProps } from "./Field"; // a remark\nexport * from "./more";`);
  w.put("kit/src/runs.ts", `globalThis.kitRuns = "kit-runs-code";`);
  rmSync(join(w.root, "node_modules/@mini/kit"), { recursive: true });
  symlinkSync(join(w.root, "kit"), join(w.root, "node_modules/@mini/kit"), "junction");
  w.put("kit/src/Field.ts", `export type FieldProps = {};\n${big("Field")}`);
  for (const name of ["Button", "Later"]) w.put(`kit/src/${name === "Later" ? "more" : name}.ts`, big(name));
}

test("an app has only what it uses of the group's runtime, and loads what a later part uses later", async (t) => {
  const w = workspace(t, {
    one: { runtime: "small", main: `import { Button } from "@mini/kit";\nconsole.log(Button());\nimport("./later").then((m) => m.later());` },
    two: { runtime: "small", main: `import { Field } from "@mini/kit";\nconsole.log(Field());` },
  });
  kitOfFiles(w);
  w.put("apps/one/src/later.ts", `import { Later } from "@mini/kit";\nexport const later = () => console.log(Later());`);
  await Promise.all(["one", "two"].map((a) => buildAppWithEsbuild(w.dir(a))));
  const one = w.assets("one"), two = w.assets("two"), first = atStart(w.html("one"), one);
  assert.ok(first.includes("kit-button-code") && !first.includes("kit-later-code"), "at start: what the start uses");
  assert.ok(scripts(one, /./).includes("kit-later-code"), "the rest is in the package");
  assert.ok(!scripts(one, /./).includes("kit-field-code"), "what only another app uses is not");
  assert.ok(atStart(w.html("two"), two).includes("kit-field-code") && !scripts(two, /./).includes("kit-button-code"));
  assert.equal(pick(one, /^small-.*\.js$/).filter((f) => first.includes(f)).length, 1, "the start does not ask for the names of later");
  for (const files of [one, two]) assert.ok(scripts(files, /^(?!index-)/).includes("kit-runs-code"), "a file that does something when read is in every app");
  for (const [f, text] of Object.entries(one)) assert.ok(text.trim(), `${f} is not empty`);
});

test("an app without a group loads a later part's share of the kit later too", async (t) => {
  const w = workspace(t, { one: { main: `import { Button } from "@mini/kit";\nconsole.log(Button());\nimport("./later").then((m) => m.later());` } });
  kitOfFiles(w);
  w.put("apps/one/src/later.ts", `import { Button, Later } from "@mini/kit";\nexport const later = () => console.log(Later(), Button());`);
  await buildAppWithEsbuild(w.dir("one"));
  const files = w.assets("one"), first = atStart(w.html("one"), files);
  assert.ok(first.includes("kit-button-code") && first.includes("kit-runs-code") && !first.includes("kit-later-code"));
  assert.ok(scripts(files, /./).includes("kit-later-code"));
});

test("a library that is no module is loaded later whole, beside a file that waits for something as it is read", async (t) => {
  const w = workspace(t, { one: { main: `import { read } from "./read";\nimport { Late } from "./later";\nconsole.log(read, Late);` } });
  w.put("apps/one/src/later.ts", `import { big } from "./big";\nexport const Late = () => import("./form").then((m) => m.form + big);\nif (import.meta.env.MODE === "test") for (const part of [Late]) await part();`);
  w.put("apps/one/src/big.ts", `export const big = ${JSON.stringify("big".repeat(4000))};`);
  w.put("apps/one/src/form.ts", `import { read } from "./read";\nexport const form = ["form-code", read];`);
  w.put("apps/one/src/read.ts", `export const read = () => import("./old.js").then((m) => m.default());`);
  w.put("apps/one/src/old.js", `module.exports = function () { return "old-code"; };`);
  await buildAppWithEsbuild(w.dir("one"));
  const files = w.assets("one");
  assert.ok(scripts(files, /./).includes("old-code"));
  for (const [f, text] of Object.entries(files)) if (f.endsWith(".js")) {
    const at = join(w.root, "check.mjs");
    writeFileSync(at, text);
    assert.equal(spawnSync(process.execPath, ["--check", at], { encoding: "utf8" }).stderr, "", `${f} can be read`);
  }
});

test("a library that says it does nothing when it is read says so of every file", () => {
  const root = join(import.meta.dirname, "..");
  // Those only fill a table of their own, or listen for what their own names tell.
  const own = new Set(["ui/bring/src/html.ts", ...["acted", "exit", "popup", "parts/homePictures"].map((name) => `ui/kit/src/${name}.ts`)]);
  for (const dir of ["ui/boardkit", "ui/bring", "ui/deck", "ui/draw", "ui/filetext", "ui/genui", "ui/kit", "ui/moldscript", "sdk/types"]) {
    for (const file of readdirSync(join(root, dir), { recursive: true })) {
      const path = join(root, dir, file);
      if (!/\.tsx?$/.test(file) || /(?:^|[\\/])(?:node_modules|dist|test)[\\/]|\.(?:test|config|d)\.ts/.test(file) || runsAlone(path)) continue;
      for (const s of readStatements(readFileSync(path, "utf8"), path) ?? []) {
        if (s.kind === "import" && s.bare) assert.ok(runsAlone(resolve(dirname(path), s.from)), `${dir}/${file} imports ${s.from}, which its package.json does not name in sideEffects`);
        else if (s.kind === "code" && !s.isDefault) assert.ok(own.has(`${dir}/${file.replaceAll("\\", "/")}`), `${dir}/${file} does something when it is read: ${s.code.slice(0, 80)}`);
      }
    }
  }
});

test("pdf.js is once in the shell: in the script that shows documents, which the shell asks for too", async (t) => {
  const dist = mkdtempSync(join(tmpdir(), "mini-documents-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  const root = resolve(import.meta.dirname, "..");
  await buildSharedDocuments(join(root, "ui/shell"), dist);
  const shared = readFileSync(join(dist, "shared/documents.js"), "utf8");
  assert.ok(shared.includes("globalThis.miniDocuments="));
  // Its parser and its worker, each with its licence.
  assert.equal(shared.split("Mozilla Foundation").length - 1, 2);
  // It loads no other file: this is the only one an app's page may load beside its own.
  assert.deepEqual(readdirSync(join(dist, "shared")), ["documents.js"]);
  assert.ok(!/(?:^|[;}])import\s*["'{*]|\bfrom\s*["']/.test(shared));
  const { build } = createRequire(createRequire(import.meta.url).resolve("vite/package.json"))("esbuild");
  const own = await build({ entryPoints: [join(root, "ui/filetext/src/pdf.ts")], bundle: true, format: "esm", write: false, plugins: [sharedDocumentsPlugin], logLevel: "error" });
  const text = own.outputFiles.map((f) => f.text).join("");
  assert.ok(text.includes(`import("${SHARED_DOCUMENTS_HREF}")`));
  assert.ok(!text.includes("Mozilla Foundation"));
});
