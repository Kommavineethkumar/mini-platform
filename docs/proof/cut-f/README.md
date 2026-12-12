## Running the D4 drills in CI

From the branch containing the workflow, select an OLD tag or commit that supports the downgrade guard and predates a NEW schema migration and the skew-mode server checks. A same-schema pair cannot pass the migration assertion. To publish the branch and dispatch the build on GitHub, run the following with an authenticated GitHub CLI.

```sh
branch=$(git branch --show-current)
read -r -p 'OLD tag or commit: ' old_ref
git push -u origin "$branch"
gh workflow run build.yml --ref "$branch" -f old_ref="$old_ref"
gh run list --workflow build.yml --branch "$branch" --event workflow_dispatch --limit 1
```

Open the listed run. The `portal-drills` summary and `portal-drills-summary/summary.json` must identify the fixture, OLD/NEW binary hashes, per-drill image tags, proxy image, CA SHA-256, TLS port, and loopback plain-HTTP side port and its actors. Check that all five Portal modes pass, including a migration, explicit downgrade refusal, and a live SQLite backup restored after a container kill. Solo runs locally. Only the OLD host uses the plain side port during upgrade, migrate, and skew. The NEW host must add and refresh an account over verified TLS after restore. Failure artifacts contain the per-phase Portal logs and proxy logs.

The `invite-enrollment-d4` artifact must contain both browser walks' deployment IDs, invite landing and success screenshots, plus the org-enrollment walk's shell account screenshot. Match the deployment URL, CA fingerprint, image tag and binary SHA-256 across the walks. Each walk starts with an empty closed Portal and uses its one-time setup code to register a disposable test operator. Chrome pins the leaf SPKI for its test session and the shell host verifies the private CA through `MINI_PORTAL_CA_FILE`.

The five `dryrun-*.txt` files record Docker command plans. A real runner supplies the container health, host reconnect, migration, refusal, restore, and browser evidence.
