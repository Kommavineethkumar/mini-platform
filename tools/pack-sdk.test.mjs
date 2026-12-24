import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { outsideFile, scaffold, sdkFiles } from "./create-app.mjs";
import { INDEX_FILE, PACKAGES, exportsOf, fullSpecifiers, packSdk, packedManifest, shippedFiles } from "./pack-sdk.mjs";

const temp = (t) => { const d = mkdtempSync(join(tmpdir(), "mini-sdk-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

test("relative imports get the whole file name; packages, stylesheets and text stay as they are", () => {
  const has = (f) => ["icons.ts", "parts/index.ts", "parts/banner.tsx", "kinds.ts"].includes(f);
  const code = 'import "./tokens.css";\nexport * from "./icons";\nimport { a } from "./parts";\nconst b = import("./parts/banner");\nimport { k } from "./kinds.ts";\nimport { h } from "preact";\nconst s = "./icons";\n';
  assert.equal(fullSpecifiers(code, "index.ts", has), 'import "./tokens.css";\nexport * from "./icons.js";\nimport { a } from "./parts/index.js";\nconst b = import("./parts/banner.js");\nimport { k } from "./kinds.js";\nimport { h } from "preact";\nconst s = "./icons";\n');
  assert.equal(fullSpecifiers('export * from "../icons"', "parts/banner.tsx", has), 'export * from "../icons.js"');
});

test("tests and test helpers are not shipped; the kit's stylesheets, fonts and font licences are", () => {
  for (const pkg of PACKAGES) {
    const { sources } = shippedFiles(pkg);
    assert.ok(sources.length > 10, pkg.name);
    // What an app shows of a test run (testResults.ts) is a part of the kit, not a test of it.
    // The three named here ship on purpose; `testResults.ts` reads what a test runner printed, for Terminal and the Editor.
    assert.deepEqual(sources.filter((f) => /\.test\.|(^|\/)test/.test(f) && !/^(testing|testStorage|testResults)\.ts$/.test(f)), [], pkg.name);
  }
  const { assets } = shippedFiles(PACKAGES.find((p) => p.name === "@mini/kit"));
  for (const f of ["tokens.css", "fonts/GoogleSans-Variable-Latin.woff2", "fonts/OFL-GoogleSans.txt"]) assert.ok(assets.includes(f), f);
});

test("a packed package never sends an installer to a registry for a Mini package, and cannot be published by accident", () => {
  const out = packedManifest({ name: "@mini/kit", version: "0.1.0", license: "Apache-2.0", dependencies: { "@mini/types": "workspace:*", preact: "10.29.8", "@preact/signals": "^2.5.0" } }, { "@mini/types": "0.1.0" });
  assert.deepEqual(out.dependencies, { "@preact/signals": "^2.5.0" });
  assert.deepEqual(out.peerDependencies, { "@mini/types": "0.1.0", preact: "^10.29.8" });
  assert.equal(out.private, true);
});

test("packing @mini/types writes JavaScript with its types, and the index the scaffolder reads", (t) => {
  const out = temp(t);
  const index = packSdk({ out, packages: PACKAGES.slice(0, 1) });
  assert.deepEqual(index, { schema: 1, packages: { "@mini/types": "mini-types-0.1.0.tgz" } });
  assert.deepEqual(readdirSync(out).sort(), [INDEX_FILE, "mini-types-0.1.0.tgz"]);
  assert.ok(sdkFiles(out)["@mini/types"].startsWith("file:"));
});

test("every file of @mini/types is exported by its own name: Vite reads a \"./*.ts\" pattern loosely and loses pointParts", () => {
  const exp = exportsOf("@mini/types", {});
  assert.deepEqual(Object.keys(exp).filter((k) => k.includes("*")), []);
  assert.deepEqual(exp["./pointParts"], { types: "./pointParts.d.ts", default: "./pointParts.js" });
  assert.equal(exp["./kinds.ts"], "./kinds.js");
});

test("--sdk makes a project that needs no workspace, and says how to pack when there is nothing there", (t) => {
  const dir = temp(t);
  const make = (name) => scaffold({ name, id: `dev.acme.${name}`, title: "Far", publisherId: "acme", publisherName: "Acme", parent: dir, sdk: join(dir, "sdk") });
  assert.throws(() => make("far-away"), /node tools\/pack-sdk\.mjs --out/);
  const sdk = temp(t);
  const packages = Object.fromEntries(["kit", "sdk", "types"].map((n) => [`@mini/${n}`, `mini-${n}-0.1.0.tgz`]));
  writeFileSync(join(sdk, INDEX_FILE), JSON.stringify({ schema: 1, packages }));
  assert.throws(() => sdkFiles(sdk), /is missing/);
  for (const f of Object.values(packages)) writeFileSync(join(sdk, f), "x");
  const { target } = scaffold({ name: "far-away", id: "dev.acme.far-away", title: "Far", publisherId: "acme", publisherName: "Acme", parent: dir, sdk });
  const p = JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
  assert.ok(Object.entries(p.dependencies).every(([k, v]) => !k.startsWith("@mini/") || v.startsWith("file:")));
  assert.equal(p.devDependencies["@types/node"], "^22");
  assert.equal(JSON.parse(readFileSync(join(target, "tsconfig.json"), "utf8")).extends, "@mini/sdk/tsconfig.app.json");
  assert.ok(existsSync(join(target, "manifest.json")));
  assert.equal(outsideFile("src/main.tsx", "workspace:*", {}), "workspace:*");
});
