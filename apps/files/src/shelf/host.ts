// What Shared files needs from the hook behind it (useShelf.tsx), so its parts can be drawn and tested without a room or a disk.
import type { Device, Kept } from "./device";
import type { Bytes } from "./jobs";
import type { NeededHost } from "./Needed";
import type { Mark, Person, SharedFile } from "./shelf";
import type { NewVersion } from "./UpdateDialog";
import type { Asks } from "./useAsks";
import type { Told, Version } from "./versions";
import type { Replaced, UpdateResult, Yours } from "./yours";

/** How the person's own file compares with the copy they share. */
export type OwnState = { kind: "same" | "changed"; path: string } | { kind: "gone" };
export type Opened = { kind: "reading" } | { kind: "ready"; bytes: Uint8Array<ArrayBuffer> } | { kind: "failed"; message: string };
/** `was`: what was noted about an earlier copy, for Undo. */
export interface Saved { path: string; name: string; was?: { version?: number; kept?: Kept } }

export interface ShelfHost {
  team: string;
  scopeKey: string;
  me: Person | undefined;
  /** What this device keeps about this team's shared files. */
  device: Device;
  rows: SharedFile[];
  state: "loading" | "failed" | "removed" | "offline" | "live";
  retry: () => void;
  readOnly: boolean;
  mark: (file: SharedFile) => Mark | undefined;
  /** The files somebody else shared or updated since this person last opened them. */
  news: SharedFile[];
  /** The person has these in front of them, or says so. Kept on this device. */
  look: (files: SharedFile[]) => void;
  /** Where "Save a copy" puts it, in words. */
  into: string;
  /** There is a folder to save into. */
  canSave: boolean;
  mayStop: (file: SharedFile) => boolean;
  open: (file: SharedFile, signal: AbortSignal) => Promise<Uint8Array<ArrayBuffer>>;
  words: (e: unknown) => string;
  save: (file: SharedFile, bytes: Uint8Array<ArrayBuffer>) => Promise<Saved>;
  unsave: (file: SharedFile, saved: Saved) => Promise<void>;
  /** What changed in the version in use, and the one before. */
  told: (file: SharedFile) => Told;
  openBefore: (file: SharedFile, before: Version, signal: AbortSignal) => Promise<Uint8Array<ArrayBuffer>>;
  /** Save an earlier version. It does not count as the person's copy. */
  saveBefore: (file: SharedFile, bytes: Uint8Array<ArrayBuffer>) => Promise<Saved>;
  /** The copy this person saved, when it is from an earlier version. */
  yours: (file: SharedFile) => Promise<Yours | undefined>;
  readYours: (file: SharedFile) => Promise<Bytes>;
  replace: (file: SharedFile, bytes: Uint8Array<ArrayBuffer>) => Promise<UpdateResult>;
  putBack: (file: SharedFile, replaced: Replaced) => Promise<void>;
  /** The new version beside the copy they changed. */
  beside: (file: SharedFile, bytes: Uint8Array<ArrayBuffer>) => Promise<Saved>;
  /** Undefined for a file someone else shares, or one this device knows nothing about. */
  own: (file: SharedFile) => Promise<OwnState | undefined>;
  draft: (path: string) => boolean;
  /** The file is on show: tell Mini what this person just did to it, for "What changed". Without `words`, what is known here; nothing when they did nothing. */
  did: (file: SharedFile, words?: string) => void;
  /** The share that was words from another app a moment ago, and the way back there when there is one. Only this person sees it. */
  from?: { file: string; app: string; open?: () => void };
  /** The person's own file behind a share, as it is now. */
  readMine: (file: SharedFile) => Promise<Bytes>;
  /** `back`: the number of the version before that is brought back; nothing for the person's own file. */
  update: (file: SharedFile, next: NewVersion, note: string, back: number | undefined, onPart: (done: number, of: number) => void) => Promise<string>;
  stop: (file: SharedFile) => Promise<void>;
  asks: Asks;
  needed: NeededHost;
}
