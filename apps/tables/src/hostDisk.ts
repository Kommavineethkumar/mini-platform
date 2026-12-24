// `Disk` (disk.ts) as Mini's host gives it. Every call first looks that the person is still in the workspace the file belongs to:
// the host resolves a path in the workspace of the moment, so the same path could be another file there.
import { mini } from "@mini/sdk";
import type { Disk } from "./disk";
import { diskOver } from "./diskOver";

export function toBase64(bytes: Uint8Array): string {
  const quick = (bytes as { toBase64?: () => string }).toBase64;
  if (typeof quick === "function") return quick.call(bytes);
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(""));
}
export function fromBase64(text: string): Uint8Array {
  const quick = (Uint8Array as { fromBase64?: (t: string) => Uint8Array }).fromBase64;
  if (typeof quick === "function") return quick.call(Uint8Array, text);
  const bin = atob(text), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function hostDisk(workspace: string | undefined): Disk {
  const call = async <T>(op: string, args: Record<string, unknown>): Promise<T> => {
    if (mini.context?.workspace !== workspace) throw Object.assign(new Error("The workspace changed."), { code: "workspace_changed" });
    return mini.cap<T>("host.fs", op, args);
  };
  return diskOver(call, { to: toBase64, from: fromBase64 });
}
