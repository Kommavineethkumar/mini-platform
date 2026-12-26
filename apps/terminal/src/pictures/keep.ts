// How many pictures Terminal keeps, for all its sessions together. In memory only: they go when the session closes or its lines do.
export const MAX_BYTES = 32 * 1024 * 1024;
/** A picture that was on the screen takes four bytes for every pixel, however small its file is. Two of the largest fit. */
export const MAX_PIXELS_KEPT = 64_000_000;
/** Pictures one session keeps. */
export const MAX_KEPT = 60;

export interface Held { bytes: number; width: number; height: number; /** Let its bytes go. Its place stays, and says so. */ letGo(): void }

/** The oldest go first, whichever session they are in. */
export class Shelf {
  private held: Held[] = [];
  private total = 0;
  private pixels = 0;
  constructor(private readonly max = MAX_BYTES, private readonly maxPixels = MAX_PIXELS_KEPT) {}
  get bytes(): number { return this.total; }
  add(h: Held): void {
    this.held.push(h);
    this.total += h.bytes;
    this.pixels += h.width * h.height;
    while ((this.total > this.max || this.pixels > this.maxPixels) && this.held.length > 1) { const old = this.held[0]!; this.remove(old); old.letGo(); }
  }
  remove(h: Held): void {
    const i = this.held.indexOf(h);
    if (i < 0) return;
    this.held.splice(i, 1);
    this.total -= h.bytes;
    this.pixels -= h.width * h.height;
  }
}
export const shelf = new Shelf();
