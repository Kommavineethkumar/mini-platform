import { strict as assert } from "node:assert";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { signMetadata } from "./sign-catalog-metadata.mjs";

const key = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { publicKey, pem: privateKey.export({ format: "pem", type: "pkcs8" }) };
};

test("signs exact bytes with each distinct Ed25519 key", () => {
  const a = key(), b = key(), bytes = Buffer.from('{"a":1}\n');
  const signatures = signMetadata(bytes, [{ keyid: "a", pem: a.pem }, { keyid: "b", pem: b.pem }]);
  assert.deepEqual(signatures.map((s) => s.keyid), ["a", "b"]);
  for (const [entry, k] of [[signatures[0], a], [signatures[1], b]]) {
    assert.match(entry.sig, /^[0-9a-f]{128}$/);
    assert.equal(verify(null, bytes, k.publicKey, Buffer.from(entry.sig, "hex")), true);
    assert.equal(verify(null, Buffer.from('{"a":1}'), k.publicKey, Buffer.from(entry.sig, "hex")), false);
    assert.equal(verify(null, bytes, k === a ? b.publicKey : a.publicKey, Buffer.from(entry.sig, "hex")), false);
  }
});

test("rejects missing or duplicate IDs and non-Ed25519 keys", () => {
  const a = key();
  assert.throws(() => signMetadata(Buffer.alloc(0), []));
  assert.throws(() => signMetadata(Buffer.alloc(0), [{ keyid: "", pem: a.pem }]));
  assert.throws(() => signMetadata(Buffer.alloc(0), [{ keyid: "a", pem: a.pem }, { keyid: "a", pem: a.pem }]));
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  assert.throws(() => signMetadata(Buffer.alloc(0), [{ keyid: "a", pem: rsa }]), /Ed25519/);
});

test("CLI signs input and refuses to overwrite output", () => {
  const dir = mkdtempSync(join(tmpdir(), "mini-sign-test-"));
  try {
    const a = key(), input = join(dir, "index.json"), output = join(dir, "index.json.sig"), privateKey = join(dir, "key.pem");
    const bytes = Buffer.from('{"version":1}\n');
    writeFileSync(input, bytes); writeFileSync(privateKey, a.pem);
    const run = () => spawnSync(process.execPath, ["tools/sign-catalog-metadata.mjs", input, output, "key-1", privateKey], { encoding: "utf8" });
    assert.equal(run().status, 0);
    const signature = JSON.parse(readFileSync(output, "utf8"))[0];
    assert.equal(signature.keyid, "key-1");
    assert.equal(verify(null, bytes, a.publicKey, Buffer.from(signature.sig, "hex")), true);
    assert.notEqual(run().status, 0);
    assert.equal(verify(null, bytes, a.publicKey, Buffer.from(JSON.parse(readFileSync(output, "utf8"))[0].sig, "hex")), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
