import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

it("documents the unguarded restore baseline using only disposable bytes", async () => {
  const root = await mkdtemp(join(tmpdir(), "mini-files-restore-probe-"));
  const f = join(root, "fixture.txt");
  const { ctx, store } = fakeCtx();
  const cap = ctx.cap;
  ctx.cap = async <T>(capability: string, op: string, input?: unknown): Promise<T> => {
    if (capability !== "host.fs") return cap<T>(capability, op, input);
    const args = input as { path: string; content?: string };
    if (args.path !== "$" + "{workspace}/fixture.txt") throw new Error("Unexpected filesystem path");
    if (op === "stat") {
      const st = await stat(f);
      return { exists: true, kind: "file", size: st.size, mtime: st.mtimeMs } as T;
    }
    if (op === "read") return { content: await readFile(f, "utf8") } as T;
    if (op === "write") { await writeFile(f, args.content!, "utf8"); return { ok: true } as T; }
    throw new Error("Unexpected filesystem operation: " + op);
  };
  try {
    await writeFile(f, "A checkpoint");
    const { checkpoint } = await worker["files.checkpoint.create.v1"]({ path: "fixture.txt" }, ctx);
    await writeFile(f, "B reviewed");
    const compared = await worker["files.checkpoint.diff.v1"]({ id: checkpoint.id }, ctx);
    expect(compared.diff).toContain("B reviewed");
    await writeFile(f, "C newer writer");
    const restore = await worker["files.checkpoint.restore.v1"]({ id: checkpoint.id }, ctx);
    expect(await readFile(f, "utf8")).toBe("A checkpoint");
    expect(restore.safetyCheckpointId).toBeTruthy();
    const safety = (await worker["files.checkpoint.list.v1"]({ path: "fixture.txt" }, ctx)).checkpoints
      .find(row => row.id === restore.safetyCheckpointId);
    expect(store.get(safety!.contentKey)).toBe("C newer writer");
  } finally {
    await rm(f, { force: true });
    await rm(root, { recursive: true, force: true });
  }
});
