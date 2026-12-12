# Installed Canvas frame read (synthetic API only)

Opt in with the same fixture runner as Workshop → Team Board:

```sh
env -i PATH=/usr/bin:/bin TMPDIR=/tmp <absolute-node> tools/e2e/workshop-teamboard.api.e2e.mjs INPUT_JSON INPUT_SHA256 --canvas-frame-read
```

Use an absolute path to Node with built-in TypeScript stripping. Prepare `INPUT_JSON` from your own verified, provider-disabled `rehearsal_host` and `review_fixture` from the same source snapshot. Record their real build-source commit as `sourceCommit`; file hashes pin the bytes, not the truth of the provenance claim. Verify signed artifacts before using them when the platform supports signing. Do not use release or production binaries, accounts, configuration, or a live Portal.

The checked-in historical catalog may differ from the binaries' source snapshot. Pin the exact catalog file's producing commit and SHA-256 in `catalog`, and the matching ordinary first-party Canvas archive in `packages`. The input schema is the usual Workshop schema (`host` and `portal` with `path` and `sha256`, `catalog` with `commit`, `path`, and `sha256`), but the `packages` array must contain **only** `dev.mini.canvas` with its `id`, `version`, `sha256`, `path`, and `files`. Compute `files` from all regular members of the exact archive, excluding the Host-generated `.sha256` file, not from the installed tree. Paths may be relative to the input file. Pass the separately verified SHA-256 of that input file as `INPUT_SHA256`. Do not commit input JSON, binaries, archives, account data, or local paths.

Both ordinary invited members must separately install exact bundled Canvas bytes through Catalog review with **no optional grants** and read the exact authorized project with their own fresh project-bound app-view tokens. One author submits a single synthetic frame via ordinary Canvas operations; two scoped GETs must return that exact committed value, author, sequence and room generation. The recipient sends no room write. The fixture verifies both active contexts stayed at their original workspace and both Hosts have zero providers and no configured updater. An optional restore epoch is only compared when both Hosts report it; this is not evidence of restore, SDK recovery, or rejoin.

The runner emits one redacted JSON receipt after owned-process/profile cleanup. The test does not render Canvas or prove the recipient team-link, clipboard, SDK preview, viewer role, comments, native behavior, deployment, or release.
