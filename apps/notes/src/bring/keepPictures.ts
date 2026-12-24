// The pictures of an import, kept by Files one at a time as the note that shows them is about to be added. A picture that is not
// kept leaves its name in the note, as without pictures; it never holds up the note. The same picture is kept once, also when it
// is in the export as several files or came with an earlier import and is still in the folder.
import { mini } from "@mini/sdk";
import { MAX_TEXT } from "../core";
import { keepPicture, PictureProblem, readPicture } from "../pictures/host";
import { isNoName, pictureLink, pictureName } from "../pictures/model";
import { readMemory, writeMemory, type PictureMemory } from "./pictureMemory";
import { blobOf, fromBase64, nameFor, type FoundPicture, type Pictures } from "./pictures";
import { md5 } from "./md5";
import { markOf } from "./model";
import type { Ready } from "./plan";

/** A label without a file's ending. */
const plain = (label: string): string => label.replace(/\.(png|jpe?g|webp|gif|heic|heif|avif|bmp|tiff?)$/i, "").trim();

export class PictureKeeper {
  /** Pictures that are in the folder for this import. */
  readonly there = new Set<string>();
  /** Pictures that were to come along and did not, and the first reason. */
  left = 0;
  why = "";
  /** How many had their turn. */
  turns = 0;
  private readonly done = new Map<FoundPicture, string | null>();
  /** Set once no other picture would fare better: Files is not here, or the person said no. */
  private over = false;
  private memory: PictureMemory = { last: null, kept: new Map(), addedAs: new Map() };
  private readonly fresh: [string, string][] = [];

  constructor(private readonly found: Pictures, private readonly workspace: string | undefined, private readonly opts: { stopped?: () => boolean; onTurn?: () => void } = {}) {}

  async begin(): Promise<void> { this.memory = await readMemory(this.workspace); }

  /** The note's text with its pictures in it, each kept by then; or null when the person stopped it first. */
  async textOf(n: Ready): Promise<string | null> {
    if (this.opts.stopped?.()) return null;
    if (n.shown === undefined) return n.note.text;
    for (const { picture } of this.found.of(n.shown)) {
      if (picture.stays || this.done.has(picture)) continue;
      if (this.opts.stopped?.()) return null;
      // Files keeps in the workspace that is open: never in another one than the notes go to.
      if (mini.context?.workspace !== this.workspace) throw new Error("Workspace changed; return to the original workspace to save.");
      this.done.set(picture, await this.keep(picture, n.title));
      this.turns++;
      this.opts.onTurn?.();
    }
    const text = this.found.write(n.shown, ({ picture, label }) => {
      const path = this.done.get(picture);
      return path ? pictureLink(label && !isNoName(label) ? plain(label) : pictureName(path), path) : null;
    });
    const fits = text.length <= MAX_TEXT ? text : n.note.text;
    if (fits !== n.note.text) this.fresh.push([n.mark, markOf(fits)]);
    return fits;
  }

  private async keep(p: FoundPicture, title: string): Promise<string | null> {
    if (this.over) { this.left++; return null; }
    try {
      const bytes = await p.bytes(), sum = md5(bytes), before = this.memory.kept.get(sum);
      if (before && (this.there.has(before) || await this.still(before, sum))) { this.there.add(before); return before; }
      const { path, blob } = await keepPicture(blobOf(p, bytes), nameFor(p, title));
      this.there.add(path);
      // One that was drawn again is other bytes in the folder, and would not be known there.
      if (blob.size === bytes.length) { this.memory.kept.delete(sum); this.memory.kept.set(sum, path); }
      return path;
    } catch (e) {
      this.left++;
      this.why ||= e instanceof PictureProblem ? e.message : "A picture in these files could not be read.";
      if (e instanceof PictureProblem && e.every) this.over = true;
      return null;
    }
  }
  /** Whether the picture kept as `path` is still there and still the same one. */
  private async still(path: string, sum: string): Promise<boolean> {
    try { return md5(fromBase64(new TextEncoder().encode((await readPicture(path)).data))) === sum; } catch { return false; }
  }

  /** Written down after each piece of notes, so that what is in the folder is known also when the window goes away. */
  async remember(importId: string): Promise<void> {
    if (!this.there.size && !this.fresh.length) return;
    for (const [from, to] of this.fresh.splice(0)) { this.memory.addedAs.delete(from); this.memory.addedAs.set(from, to); }
    if (importId && this.there.size) this.memory.last = { import: importId, pictures: this.there.size };
    await writeMemory(this.memory, this.workspace);
  }
}
