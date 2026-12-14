// In-memory stand-ins for the services the surfaces need.
import { vi } from "vitest";
import { act } from "preact/test-utils";
import { Session } from "../src/core/session";
import { loadSamplePages } from "../src/pages";
import type { DirEntry, Services, SurfaceProps, Workspace } from "../src/services";
import { memoryStore } from "./ui-helpers";

/** A workspace over a path -> text map; `git` answers with `gitOut` and the History tab shows only while `gitAvailable`. */
export function memoryWorkspace(files: Record<string, string>, gitOut = { code: 0 as number | null, stdout: "", stderr: "" }, gitAvailable = true): Workspace & { reads: string[] } {
  const reads: string[] = [];
  return {
    available: true,
    gitAvailable,
    reads,
    list: async (dir): Promise<DirEntry[]> => {
      const seen = new Map<string, DirEntry>();
      for (const [path, text] of Object.entries(files)) {
        if (dir && !path.startsWith(`${dir}/`)) continue;
        const rest = dir ? path.slice(dir.length + 1) : path;
        const [head, ...tail] = rest.split("/");
        seen.set(head, tail.length ? { name: head, kind: "dir", size: 0 } : { name: head, kind: "file", size: text.length });
      }
      return [...seen.values()];
    },
    read: async (path) => { reads.push(path); if (!(path in files)) throw new Error(`no such file: ${path}`); return files[path]; },
    git: async () => gitOut,
  };
}

export function makeProps(over: Partial<Services> = {}) {
  const store = memoryStore();
  const services: Services = {
    session: new Session(),
    store,
    workspace: { available: false, gitAvailable: false, list: async () => [], read: async () => "", git: async () => ({ code: 0, stdout: "", stderr: "" }) },
    copy: vi.fn(async () => true),
    loadSample: async () => {},
    listActions: async () => [],
    ...over,
  };
  if (!over.loadSample) services.loadSample = () => loadSamplePages(services.store);
  const inspect = vi.fn();
  const openInPlay = vi.fn();
  const openSpotter = vi.fn();
  const props: SurfaceProps = { services, inspect, openInPlay, openSpotter };
  return { props, services, store, inspect, openInPlay };
}

/** Lets real time pass (debounces, timers) while effects run. */
export const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
