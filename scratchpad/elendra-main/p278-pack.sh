set -eu
s=scratchpad/elendra-main
mkdir "$s/lease"
echo 'P278 packaged Focus two-client preset regression' > "$s/lease/task"
out=''
trap 'if test -n "$out"; then rm -rf -- "$out"; fi; rm -f "$s/lease/task"; rmdir "$s/lease"' EXIT
base=4b942c3d7ac706c496772408901de42e162db91d
f=tools/e2e/focus-presets.e2e.mjs
inputs=(apps/focus sdk/js sdk/types ui/kit package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json .npmrc tools/pack-apps.mjs tools/listing.mjs tools/dev-host/shell.html tools/e2e/lib.mjs)
git diff --quiet "$base" -- "${inputs[@]}"
test "$(git ls-files --others --exclude-standard -- "${inputs[@]}")" = 'apps/focus/test/digest-validation.test.ts'
git diff --cached --quiet -- "$f"
shasum -a 256 "$(git rev-parse --git-path index)" > "$s/p278-package-index-before.sha"
df -k . > "$s/p278-package-disk-before.log"
out=$(mktemp -d "$PWD/$s/p278-stage.XXXXXX")
export P278_OUT="$out"
if ! node --input-type=module > "$s/p278-package-build.log" 2>&1 <<'NODE'
import { resolve, join } from "node:path";
import { writeFileSync } from "node:fs";
import { build } from "vite";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { packDir } from "./tools/pack-apps.mjs";
const app = resolve("apps/focus"), out = process.env.P278_OUT, packageDir = join(out, "app");
const req = createRequire(join(app, "package.json"));
const { defineMiniApp } = await import(pathToFileURL(req.resolve("@mini/sdk/vite")));
await build({ ...defineMiniApp({ root: app, packageDir }), configFile: false, mode: "production" });
const pkg = packDir(packageDir, join(app, "listing"));
writeFileSync(join(out, pkg.manifest.id + ".minipkg"), pkg.bytes, { flag: "wx" });
NODE
then cat "$s/p278-package-build.log"; exit 1; fi
shasum -a 256 "$out/dev.mini.focus.minipkg" > "$s/p278-package-sha.log"
mkdir "$out/home"
if ! env -i PATH="/opt/homebrew/bin:/usr/bin:/bin" HOME="$out/home" MINI_HOME="$out/home" TMPDIR="$out" MINI_SHOTS="$out/shots" MINI_KEYSTORE=keyfile MINI_SHELL_ENV=0 MINI_FOCUS_STAGE="$out" MINI_E2E_BINARY="$PWD/target/debug/mini" node "$f" > "$s/p278-package-e2e.log" 2>&1; then cat "$s/p278-package-e2e.log"; exit 1; fi
cat "$s/p278-package-e2e.log"
df -k . > "$s/p278-package-disk-after.log"
git diff --quiet "$base" -- "${inputs[@]}"
test "$(git ls-files --others --exclude-standard -- "${inputs[@]}")" = 'apps/focus/test/digest-validation.test.ts'
shasum -a 256 -c "$s/p278-package-index-before.sha"
idx=$(mktemp "$PWD/$s/p278-patch-index.XXXXXX")
rm "$idx"
(GIT_INDEX_FILE="$idx" git read-tree "$base"; GIT_INDEX_FILE="$idx" git add -- "$f"; GIT_INDEX_FILE="$idx" git diff --cached --check "$base"; GIT_INDEX_FILE="$idx" git diff --cached --binary "$base" > "$s/p278-focus-packaged-test.patch")
rm "$idx"
printf '\nP278 packaged Host two-client preset regression passed; confirmed one stale write refused, both additions survive fresh review and restart. Exact p278-focus-packaged-test.patch, not yet pushed.\n' >> "$s/checkpoint.txt"
