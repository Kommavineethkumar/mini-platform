// How many pictures Terminal keeps, for all its sessions together. In memory only: they go when the session closes or its lines do.
export const MAX_BYTES = 96 * 1024 * 1024;
/** Pictures one session keeps. */
export const MAX_KEPT = 120;

export interface Held { bytes: number; /** Let its bytes go. Its place stays, and says so. */ letGo(): void }

/** The oldest go first, whichever session they are in. */
export class Shelf {
  private held: Held[] = [];
  private total = 0;
  constructor(private readonly max = MAX_BYTES) {}
  get bytes(): number { return this.total; }
  add(h: Held): void {
    this.held.push(h);
    this.total += h.bytes;
    while (this.total > this.max && this.held.length > 1) { const old = this.held[0]!; this.remove(old); old.letGo(); }
  }
  remove(h: Held): void {
    const i = this.held.indexOf(h);
    if (i < 0) return;
    this.held.splice(i, 1);
    this.total -= h.bytes;
  }
}
export const shelf = new Shelf();
