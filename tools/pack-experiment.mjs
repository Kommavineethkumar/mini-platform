// Pack just one add-on, pane or widget, using the same deterministic archive as the bundled catalog.
// No workspace build, writes to packages/catalog.json, or dependency on a running desktop.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { listFiles, packDir } from "./pack-apps.mjs";

export function packExperiment(source, output, version) {
  const root = resolve(source);
  const stage = mkdtempSync(join(tmpdir(), "mini-experiment-"));
  try {
    // Keep tests, documentation, credentials, local fixtures and former builds out of shipped code.
    for (const name of listFiles(root)) {
      if (!/^(manifest\.json|icon\.svg|worker\.js|ui\/.+|listing\/.+)$/.test(name)) continue;
      if (name.split("/").some((part) => part.startsWith("."))) continue;
      const target = join(stage, name);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(root, name), target);
    }
    const file = join(stage, "manifest.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    if ([manifest.id, manifest.publisher?.id].some((id) => /^dev\.mini(?:\.|$)/i.test(String(id).trim()))) {
      throw new Error("Choose an independent publisher and package ID for a Portal experiment.");
    }
    if (version !== undefined) {
      if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Error("Expected a release version such as 1.1.0.");
      manifest.version = version;
      writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    }
    const { bytes } = packDir(stage);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, bytes);
    return { packageId: manifest.id, version: manifest.version, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , source, output, version] = process.argv;
  if (!source || !output?.endsWith(".minipkg")) throw new Error("Usage: node tools/pack-experiment.mjs <package folder> <output.minipkg> [version]");
  console.log(JSON.stringify(packExperiment(source, output, version)));
}
