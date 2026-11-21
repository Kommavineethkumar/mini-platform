// Headless file access for agents, the CLI and other apps. Everything goes through host.fs, which confines paths to the workspace.
import { defineWorker } from "@mini/sdk/worker";
import { relPath, toHostPath } from "./paths";
import { isNoWorkspaceError, projectWidget, scanChanged, type FsListEntry } from "./widgets";

export type EditorActions = {
  "editor.read.v1": { input: { path: string; maxBytes?: number }; output: { path: string; content: string; size: number } };
  "editor.write.v1": { input: { path: string; content: string; createDirs?: boolean }; output: { path: string; bytes: number } };
  "editor.widget.project.v1": { input: Record<string, never>; output: ReturnType<typeof projectWidget> };
};

const DEFAULT_MAX = 1_000_000;
const HARD_MAX = 5_000_000;

export default defineWorker<EditorActions>({
  async "editor.read.v1"(input, ctx) {
    const rel = relPath(input?.path);
    if (!rel) throw new Error('"path" must name a file, not the workspace root');
    const max = Math.min(HARD_MAX, Math.max(1, Math.floor(Number(input.maxBytes ?? DEFAULT_MAX))));
    const st = await ctx.cap<{ kind?: string; size?: number }>("host.fs", "stat", { path: toHostPath(rel) });
    if (st?.kind === "dir") throw new Error(`${rel} is a folder, not a file`);
    if (typeof st?.size === "number" && st.size > max) throw new Error(`${rel} is ${st.size} bytes; the limit is ${max}. Pass a larger maxBytes (up to ${HARD_MAX}).`);
    const r = await ctx.cap<{ content: string }>("host.fs", "read", { path: toHostPath(rel) });
    return { path: rel, content: r.content, size: typeof st?.size === "number" ? st.size : r.content.length };
  },

  async "editor.write.v1"(input, ctx) {
    const rel = relPath(input?.path);
    if (!rel) throw new Error('"path" must name a file, not the workspace root');
    if (typeof input.content !== "string") throw new Error('"content" must be a string');
    if (input.content.length > HARD_MAX) throw new Error(`content is too large (max ${HARD_MAX} characters)`);
    await ctx.cap("host.fs", "write", { path: toHostPath(rel), content: input.content, ...(input.createDirs ? { createDirs: true } : {}) });
    ctx.log("wrote", rel);
    return { path: rel, bytes: new TextEncoder().encode(input.content).length };
  },

  /** The "Project" widget: the workspace folder and the files changed in it lately, from a bounded walk through host.fs. */
  async "editor.widget.project.v1"(_input, ctx) {
    try {
      const root = await ctx.cap<{ name?: string | null }>("host.fs", "stat", { path: toHostPath("") });
      const { files, truncated } = await scanChanged(async (dir) => (await ctx.cap<{ entries?: FsListEntry[] }>("host.fs", "list", { path: toHostPath(dir) }))?.entries ?? []);
      return projectWidget({ name: root?.name, files, truncated });
    } catch (e) {
      if (isNoWorkspaceError(e)) return projectWidget({ files: [], noWorkspace: true });
      throw e;
    }
  },
});
