// Folder layouts (Labs): the folder a layout is kept from, and the one it is made in, through Mini's file access.
import { mini } from "@mini/sdk";
import { toBase64 } from "../add/addFiles";
import { explain } from "../api";
import { wrote } from "../newhere/own";
import { pathSafety, WORKSPACE } from "../policy";
import type { Listed, Seen } from "./look";
import type { MakeSteps, StateSteps } from "./make";
import { MOST } from "./model";

const at = (path: string) => path ? `${WORKSPACE}/${path}` : WORKSPACE;
export const listFolder = async (path: string): Promise<Listed[]> => (await mini.cap<{ entries?: Listed[] }>("host.fs", "list", { path: at(path) })).entries ?? [];
export const isFolder = async (path: string): Promise<boolean> => { const now = await mini.cap<{ exists?: boolean; kind?: string }>("host.fs", "stat", { path: at(path) }); return now.exists !== false && now.kind === "dir"; };

/** Text a person writes in: words in it can be blanks too. */
export const isWritten = (name: string): boolean => /\.(md|markdown|txt|csv|tsv)$/i.test(name);

export interface Contents { base64: string; bytes: number; /** What it says, when it is text. */ text?: string }
export async function readStarter(file: Pick<Seen, "path" | "name">): Promise<Contents> {
  const safe = pathSafety(file.path);
  if (safe.blocked) throw new Error(safe.reason);
  const { content } = await mini.cap<{ content: string }>("host.fs", "read", { path: at(file.path), encoding: "base64" });
  const bytes = Uint8Array.from(atob(content), (c) => c.charCodeAt(0));
  if (bytes.length > MOST.fileBytes) throw new Error("It is larger than 500 KB now.");
  let text: string | undefined;
  if (isWritten(file.name)) try { const read = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); if (!read.includes("\0")) text = read; } catch { /* Kept as it is, byte for byte. */ }
  return { base64: content, bytes: bytes.length, ...(text === undefined ? {} : { text }) };
}

export const makeSteps: MakeSteps = {
  folder: async (path) => { const made = (await mini.cap<{ created?: boolean }>("host.fs", "mkdir", { path: at(path), recursive: false }))?.created === true; if (made) wrote(path); return made; },
  create: async (path, bytes) => { await mini.cap("host.fs", "create", { path: at(path), content: toBase64(bytes.slice().buffer), encoding: "base64" }); wrote(path); },
  kind: async (path) => { const now = await mini.cap<{ exists?: boolean; kind?: string }>("host.fs", "stat", { path: at(path) }); return now.exists === false ? undefined : now.kind; },
  words: explain,
};
export const stateSteps: StateSteps = {
  stat: (path) => mini.cap("host.fs", "stat", { path: at(path) }),
  list: async (path) => (await mini.cap<{ entries?: Awaited<ReturnType<StateSteps["list"]>> }>("host.fs", "list", { path: at(path) })).entries ?? [],
};

/** The names in each folder, read once while a sheet is open. */
export function listedOnce(): (path: string) => Promise<Listed[]> {
  const held = new Map<string, Promise<Listed[]>>();
  return (path) => {
    let list = held.get(path);
    if (!list) { list = listFolder(path); held.set(path, list); list.catch(() => held.delete(path)); }
    return list;
  };
}
