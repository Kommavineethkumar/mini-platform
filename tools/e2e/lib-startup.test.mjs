import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("a stopped or missing fixture host reports why and cleans its disposable profile", { skip: process.platform === "win32", timeout: 8000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "mini-runner-test-"));
  const originalTmp = process.env.TMPDIR;
  const originalShots = process.env.MINI_SHOTS;
  try {
    process.env.TMPDIR = root;
    process.env.MINI_SHOTS = join(root, "shots");
    const { startRealHost } = await import("./lib.mjs");
    const fixture = join(root, "stop-only-this-fixture");
    await writeFile(fixture, "#!/bin/sh\nkill -TERM $$\n", { mode: 0o700 });
    await assert.rejects(startRealHost(fixture, root), /mini serve stopped during startup \(SIGTERM\)/);
    await assert.rejects(startRealHost(join(root, "missing"), root), /mini serve could not launch \(ENOENT\)/);
    assert.deepEqual((await readdir(root)).sort(), ["shots", "stop-only-this-fixture"]);
  } finally {
    if (originalTmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = originalTmp;
    if (originalShots === undefined) delete process.env.MINI_SHOTS; else process.env.MINI_SHOTS = originalShots;
    await rm(root, { recursive: true, force: true });
  }
});
