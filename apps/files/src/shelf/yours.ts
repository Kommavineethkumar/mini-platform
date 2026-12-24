// "Update my copy": the copy of a shared file that this person saved, and the newer version for it. Nothing they changed is ever
// written over. Where the copy is and what was in it stays on this device (device.ts, `kept`).
import { ShelfProblem } from "./copy";
import type { Device, Kept } from "./device";
import { lookAtCopy, readCopy, saveCopy, writeOver } from "./disk";
import type { Bytes } from "./jobs";
import { sha256, type SharedFile } from "./shelf";

export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const leafOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** A saved copy from an earlier version. `gone`: it is not where it was. */
export type Yours = { kind: "old" | "gone"; path: string; version: number };
export interface Replaced { path: string; before: Uint8Array<ArrayBuffer>; was: Kept; now: Kept }
export type UpdateResult = { kind: "replaced"; replaced: Replaced } | { kind: "changed" | "draft" | "gone" | "same" };

export async function lookAtYours(device: Device, file: SharedFile, workspace: string | undefined): Promise<Yours | undefined> {
  const kept = (await device.read("kept"))[file.id];
  if (!kept || kept.version >= file.version) return undefined;
  return { kind: await lookAtCopy(kept.path, workspace) === "gone" ? "gone" : "old", path: kept.path, version: kept.version };
}

export async function readYours(device: Device, file: SharedFile, workspace: string | undefined): Promise<Bytes> {
  const kept = (await device.read("kept"))[file.id];
  if (!kept) throw new ShelfProblem("This device doesn't know where your copy is.");
  return await readCopy(kept.path, workspace);
}

export const keep = (device: Device, id: string, kept: Kept | undefined): Promise<void> =>
  device.change("kept", (all) => { if (kept) all[id] = kept; else delete all[id]; }).catch(() => {});

/** Put the version `bytes` in the place of the saved copy, but only while that holds what was saved. */
export async function replaceYours(device: Device, file: SharedFile, bytes: Uint8Array<ArrayBuffer>, workspace: string | undefined): Promise<UpdateResult> {
  const was = (await device.read("kept"))[file.id];
  const facts = was && await lookAtCopy(was.path, workspace);
  if (!was || facts === "gone") return { kind: "gone" };
  if (facts === "big") return { kind: "changed" };
  const now: Kept = { path: was.path, version: file.version, sha256: file.sha256 };
  const { bytes: before } = await readCopy(was.path, workspace), print = await sha256(before);
  // They may have made the same change themselves, or taken it over from somewhere else.
  if (print === file.sha256) { await keep(device, file.id, now); return { kind: "same" }; }
  if (print !== was.sha256) return { kind: "changed" };
  try { await writeOver(was.path, bytes, workspace); }
  catch (e) {
    if (e instanceof ShelfProblem) throw e;
    // A disk that is full may have taken a part. What was there goes back.
    const whole = await writeOver(was.path, before, workspace).then(() => true, () => false);
    throw new ShelfProblem(whole ? "Files couldn't write to your copy, so it is as it was. Try again." : `Files couldn't finish writing to ${leafOf(was.path)}. It may not be complete. Save a copy to get the whole file.`);
  }
  await keep(device, file.id, now);
  return { kind: "replaced", replaced: { path: was.path, before, was, now } };
}

/** What was there before, unless the copy was changed since. */
export async function putBackYours(device: Device, id: string, { path, before, was, now }: Replaced, workspace: string | undefined): Promise<void> {
  if (await sha256((await readCopy(path, workspace)).bytes) !== now.sha256) throw new ShelfProblem("Your copy changed since, so it stays as it is now.");
  await writeOver(path, before, workspace);
  await keep(device, id, was);
}

/** The new version beside the copy they changed, which stays. */
export async function saveBeside(device: Device, file: SharedFile, bytes: Uint8Array, workspace: string | undefined): Promise<string> {
  const kept = (await device.read("kept"))[file.id];
  const path = await saveCopy(kept ? leafOf(kept.path) : file.name, bytes, kept ? folderOf(kept.path) : "", workspace);
  await keep(device, file.id, { path, version: file.version, sha256: file.sha256 });
  return path;
}
