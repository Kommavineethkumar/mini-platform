import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { packDir } from "./pack-apps.mjs";
import { signExperimentBundle } from "./sign-experiment-bundle.mjs";

function fixture(t, algorithm = "ed25519") {
  const dir = mkdtempSync(join(tmpdir(), "mini-sign-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const { privateKey, publicKey } = generateKeyPairSync(algorithm);
  const key = join(dir, "key.pem");
  writeFileSync(key, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600 });
  const out = join(dir, "release");
  const src = join(dir, "src");
  mkdirSync(src);
  function pack(overrides = {}) {
    const manifest = {
      schema: "mini.app/v1", id: "com.example.hello", name: "Hello", version: "2.0.0",
      publisher: { id: "com.example", name: "Example" }, ...overrides,
    };
    writeFileSync(join(src, "manifest.json"), JSON.stringify(manifest));
    const file = join(dir, "hello.minipkg");
    writeFileSync(file, packDir(src).bytes);
    return file;
  }
  const sign = (files, options) => signExperimentBundle({ key, out, version: 2, ...options }, files);
  return { dir, out, publicKey, pack, sign };
}

test("signs exact Portal manifest bytes and preserves the built package", (t) => {
  const { publicKey, out, pack, sign } = fixture(t);
  const file = pack({ minHost: "0.1.1-beta.2" });
  const bytes = readFileSync(file);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const now = Date.now();
  const { publicKeyHex, ...bundle } = sign([file], { days: "2" });
  assert.equal(publicKeyHex, Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("hex"));
  assert.equal(bundle.bundleVersion, 2);
  assert.ok(now + 172800000 <= bundle.expires && bundle.expires <= Date.now() + 172800000);
  assert.deepEqual(bundle.packages, [{ appId: "com.example.hello", version: "2.0.0", minHost: "0.1.1-beta.2", size: bytes.length, sha256 }]);
  const manifest = readFileSync(join(out, "bundle.json"));
  const signature = readFileSync(join(out, "bundle.json.sig"));
  assert.deepEqual(JSON.parse(manifest), bundle);
  assert.equal(signature.length, 64);
  assert.ok(verify(null, manifest, publicKey, signature));
  assert.ok(!verify(null, manifest.subarray(0, -1), publicKey, signature));
  assert.deepEqual(readFileSync(join(out, "packages", `${sha256}.minipkg`)), bytes);
  assert.deepEqual(readdirSync(out).sort(), ["bundle.json", "bundle.json.sig", "packages"]);
  assert.throws(() => sign([file]), /already exists/);
});

test("rejects reserved names and duplicate packages before publishing a directory", (t) => {
  const { sign, pack, out, dir } = fixture(t);
  assert.throws(() => sign([pack({ id: "dev.mini.app" })]), /independent/);
  assert.throws(() => sign([pack({ publisher: { id: " DEV.MINI.X " } })]), /independent/);
  assert.throws(() => sign([pack({ minHost: "bad" })]), /minHost/);
  const file = pack();
  assert.throws(() => sign([file, file]), /Duplicate package/);
  assert.throws(() => sign([file], { version: 1.1 }), /integer/);
  assert.throws(() => sign([file], { days: 0 }), /expiry/);
  assert.ok(!existsSync(out));
  assert.ok(!readdirSync(dir).some((entry) => entry.startsWith(".mini-bundle-")));
});

test("rejects other signing algorithms", (t) => {
  const { sign, pack } = fixture(t, "ed448");
  assert.throws(() => sign([pack()]), /Ed25519/);
});
