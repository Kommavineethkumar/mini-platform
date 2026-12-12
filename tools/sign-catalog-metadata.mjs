#!/usr/bin/env node
// Provisional CDN metadata format; no host consumer exists. Not compatible with Portal bundle signatures.
// Sign exact metadata bytes. Key IDs are assigned by the future root format; signatures are lowercase hex.
// node tools/sign-catalog-metadata.mjs INPUT OUTPUT KEYID PRIVATE_KEY_PEM [KEYID PRIVATE_KEY_PEM ...]
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function signMetadata(bytes, keys) {
  if (!keys.length) throw new Error("at least one signing key is required");
  const ids = new Set();
  return keys.map(({ keyid, pem }) => {
    if (typeof keyid !== "string" || !keyid.trim() || ids.has(keyid)) throw new Error("key IDs must be nonempty and unique");
    ids.add(keyid);
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "ed25519") throw new Error("signing key must be Ed25519");
    return { keyid, sig: sign(null, bytes, key).toString("hex") };
  });
}

function main(args) {
  if (args.length < 4 || args.length % 2 !== 0) throw new Error("usage: node tools/sign-catalog-metadata.mjs INPUT OUTPUT KEYID PRIVATE_KEY_PEM [KEYID PRIVATE_KEY_PEM ...]");
  const [input, output, ...pairs] = args;
  const keys = [];
  for (let i = 0; i < pairs.length; i += 2) keys.push({ keyid: pairs[i], pem: readFileSync(pairs[i + 1]) });
  const signatures = signMetadata(readFileSync(input), keys);
  writeFileSync(output, JSON.stringify(signatures, null, 2) + "\n", { flag: "wx" });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
