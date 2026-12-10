import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
const workflow = read(".github/workflows/release.yml");
const script = read("scripts/macos-signing-preflight.sh");

// The step that runs the preflight: from its name line to the next "- name:" at the same indent.
const step = /^( *)- name: Import the signing certificate\n([\s\S]*?)(?=^\1- name:|(?![\s\S]))/m.exec(workflow)?.[2] ?? "";

test("the signing step passes the script every variable it reads, from the right secret", () => {
  assert.ok(step, "release.yml has no 'Import the signing certificate' step");
  const wanted = [...script.matchAll(/^(?:developer|notary|selfsigned)=\(([^)]*)\)/gm)].flatMap((m) => m[1].trim().split(/\s+/));
  assert.equal(wanted.length, 8);
  const secret = { CERT_P12: "MACOS_CERTIFICATE", CERT_PASSWORD: "MACOS_CERTIFICATE_PASSWORD", SIGN_IDENTITY: "MACOS_SIGN_IDENTITY", NOTARY_KEY: "MACOS_NOTARY_KEY", NOTARY_KEY_ID: "MACOS_NOTARY_KEY_ID", NOTARY_ISSUER: "MACOS_NOTARY_ISSUER", SELF_P12: "MACOS_SELFSIGNED_P12_BASE64", SELF_PASSWORD: "MACOS_SELFSIGNED_P12_PASSWORD" };
  for (const name of wanted) {
    assert.match(step, new RegExp(`^\\s+${name}: \\$\\{\\{ secrets\\.${secret[name]} \\}\\}\\s*$`, "m"), `${name} is not wired to secrets.${secret[name]}`);
  }
});

test("the step runs the preflight under set -e and branches on the three modes it prints", () => {
  assert.match(step, /set -euo pipefail/);
  assert.match(step, /mode=\$\(bash scripts\/macos-signing-preflight\.sh\)/);
  for (const mode of ["adhoc", "developer-id"]) assert.match(step, new RegExp(`"\\$mode" = ${mode}`));
  assert.match(script, /echo self-signed/);
});
