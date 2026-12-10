#!/usr/bin/env node
// Sign a release of already packed add-ons for "mini portal import-bundle".
// Keep the private PEM outside of package folders. Provision the public key separately.
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { validateDist } from "./pack-apps.mjs";

const { unzipSync } = createRequire(new URL("../sdk/js/package.json", import.meta.url))("fflate");
const reserved = /^dev\.mini(?:\.|$)/i;
const manifestSchema = createRequire(import.meta.url)("../sdk/types/manifest.schema.json");
const semver = new RegExp(manifestSchema.properties.minHost.pattern);
const floor = "0.1.0";
const usage = "node tools/sign-experiment-bundle.mjs --key KEY.pem --version N --out NEW_DIR [--days 7] FILE.minipkg [...]";

// Inspect only the manifest. The Portal performs its own package scan before publication.
function readManifest(file, bytes) {
  const paths = new Set();
  const files = unzipSync(bytes, { filter: ({ name, originalSize }) => {
    if (paths.has(name)) throw new Error(`Duplicate entry: ${name}`);
    paths.add(name);
    if (name !== "manifest.json") return false;
    if (originalSize > 1024 * 1024) throw new Error("Oversized manifest.json");
    return true;
  } });
  if (!files["manifest.json"]) throw new Error("Missing manifest.json");
  const manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(files["manifest.json"]));
  validateDist(file, [...paths], manifest);
  const publisher = manifest.publisher?.id;
  if (typeof publisher !== "string" || !publisher.trim() || reserved.test(manifest.id) || reserved.test(publisher.trim())) {
    throw new Error("An independent publisher and package ID are required");
  }
  const { version, minHost = floor } = manifest;
  if (![version, minHost].every((v) => typeof v === "string" && semver.test(v))) throw new Error("Invalid version or minHost");
  return manifest;
}

export function signExperimentBundle({ key, version, out, days = 7 }, files) {
  if (!key || !out || !files.length || files.some((file) => !file.endsWith(".minipkg"))) throw new Error(usage);
  const bundleVersion = Number(version);
  if (!Number.isSafeInteger(bundleVersion) || bundleVersion < 1) throw new Error("Expected a positive integer bundle version");
  const expires = Date.now() + Number(days) * 86_400_000;
  if (!Number.isSafeInteger(Number(days)) || Number(days) < 1 || !Number.isSafeInteger(expires)) throw new Error("Invalid expiry in days");
  const privateKey = createPrivateKey(readFileSync(key));
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 private key");
  const publicKeyHex = Buffer.from(createPublicKey(privateKey).export({ format: "jwk" }).x, "base64url").toString("hex");
  const dest = resolve(out);
  if (existsSync(dest)) throw new Error(`Output already exists: ${dest}`);
  mkdirSync(dirname(dest), { recursive: true });
  const stage = mkdtempSync(join(dirname(dest), ".mini-bundle-"));
  try {
    mkdirSync(join(stage, "packages"));
    const packages = [];
    for (const file of files) {
      const bytes = readFileSync(file);
      const { id: appId, version, minHost = floor } = readManifest(file, bytes);
      if (packages.some((p) => p.appId === appId)) throw new Error(`Duplicate package: ${appId}`);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      writeFileSync(join(stage, "packages", `${sha256}.minipkg`), bytes);
      packages.push({ appId, version, minHost, sha256, size: bytes.length });
    }
    // The importer checks every package's minHost in addition to this format's floor.
    const bundle = { bundleVersion, expires, source: "Mini experiments", minHost: floor, packages };
    const bytes = Buffer.from(`${JSON.stringify(bundle, null, 2)}\n`);
    writeFileSync(join(stage, "bundle.json"), bytes);
    writeFileSync(join(stage, "bundle.json.sig"), sign(null, bytes, privateKey));
    renameSync(stage, dest);
    return { publicKeyHex, ...bundle };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const string = { type: "string" };
    const { values, positionals } = parseArgs({ options: { key: string, version: string, out: string, days: string }, allowPositionals: true });
    console.log(JSON.stringify(signExperimentBundle(values, positionals)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
