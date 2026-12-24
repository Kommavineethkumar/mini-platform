// Shared cross-worktree resource coordinator and cache-root helper.
//
// Prevents CPU thrashing and OOM when multiple git worktrees build or test simultaneously by
// tracking active build/test slots under `<git-common-dir>/mini-build-cache/active-slots/`
// and dynamically scaling concurrency budgets (CARGO_BUILD_JOBS, Vitest workers, tsc processes).
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, freemem, totalmem } from "node:os";
import { join, resolve } from "node:path";

/** Resolve git common dir without spawning `git` (~0.1ms). */
export function getGitCommonDir(root) {
  const dotGit = join(root, ".git");
  try {
    const st = lstatSync(dotGit);
    if (st.isDirectory()) return dotGit;
    if (st.isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
      if (m) {
        const gitDir = resolve(root, m[1].trim());
        const commonFile = join(gitDir, "commondir");
        if (existsSync(commonFile)) {
          return resolve(gitDir, readFileSync(commonFile, "utf8").trim());
        }
        return gitDir;
      }
    }
  } catch {}
  return null;
}

/** Shared cache root across all worktrees of the same repository. */
export function getSharedCacheRoot(root) {
  if (process.env.MINI_BUILD_CACHE_DIR) return resolve(process.env.MINI_BUILD_CACHE_DIR);
  const gitCommon = getGitCommonDir(root);
  if (gitCommon) return join(gitCommon, "mini-build-cache");
  return join(root, ".mini-build-cache");
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

let taken = 0;

/**
 * Acquire a lightweight cross-worktree execution slot. Automatically reaps dead PIDs so crashed
 * builds never leak slots. Returns `{ activeSlots, release }`.
 */
export function acquireWorktreeSlot(cacheRoot, kind = "build") {
  const slotsDir = join(cacheRoot, "active-slots");
  let slotPath = null;
  let activeSlots = 1;
  try {
    mkdirSync(slotsDir, { recursive: true });
    // Counted, not timed: two slots taken in the same millisecond would share one file.
    slotPath = join(slotsDir, `${kind}-${process.pid}-${Date.now()}-${++taken}.slot`);
    writeFileSync(slotPath, `${process.pid}\n${kind}\n`);

    let alive = 0;
    for (const name of readdirSync(slotsDir)) {
      if (!name.endsWith(".slot")) continue;
      const p = join(slotsDir, name);
      const m = /^[^-]+-(\d+)-/.exec(name);
      const pid = m ? Number(m[1]) : 0;
      if (pid === process.pid || isPidAlive(pid)) {
        alive++;
      } else {
        try { rmSync(p, { force: true }); } catch {}
      }
    }
    activeSlots = Math.max(1, alive);
  } catch {
    activeSlots = 1;
  }

  let released = false;
  const release = () => {
    if (released || !slotPath) return;
    released = true;
    try { rmSync(slotPath, { force: true }); } catch {}
  };
  const onExit = () => release();
  process.once("exit", onExit);

  return {
    activeSlots,
    release() {
      process.off("exit", onExit);
      release();
    },
  };
}

/**
 * Compute safe parallelism given CPU count, available RAM, and concurrent worktree slots.
 * `memPerWorkerMb` estimates peak RSS per parallel worker (e.g., 1400 MB for tsc, 900 MB for rustc, 600 MB for vitest).
 */
export function computeConcurrency({ activeSlots = 1, memPerWorkerMb = 1024, maxCap = 16 } = {}) {
  const cpus = Math.max(1, availableParallelism());
  const freeMb = Math.floor(freemem() / (1024 * 1024));
  const totalMb = Math.floor(totalmem() / (1024 * 1024));
  // Keep at least 1.5 GB headroom for the OS/editor when calculating memory-bounded workers.
  const usableMb = Math.max(memPerWorkerMb, Math.min(totalMb, freeMb) - 1536);
  const byCpu = Math.max(1, Math.floor(cpus / Math.max(1, activeSlots)));
  const byMem = Math.max(1, Math.floor(usableMb / Math.max(128, memPerWorkerMb * Math.max(1, activeSlots))));
  return Math.max(1, Math.min(maxCap, byCpu, byMem));
}
