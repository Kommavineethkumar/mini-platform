// Join and split PDFs (Labs): the small pictures of the pages. Only pages near the screen are drawn, one at a time, and those far
// away are let go when there are many, so a PDF of 500 pages opens as fast as one of five.
import type { Thumb } from "./draw";

const KEPT = 400;

export class Thumbs {
  private readonly made = new Map<string, Thumb | "failed">();
  private readonly near = new Set<string>();
  private readonly told = new Map<string, Set<() => void>>();
  private busy = false;
  private closed = false;
  constructor(private readonly draw: (key: string, go: () => boolean) => Promise<Thumb | undefined>) {}
  get(key: string): Thumb | "failed" | undefined { return this.made.get(key); }
  put(key: string, thumb: Thumb): void { if (this.closed) URL.revokeObjectURL(thumb.url); else { this.made.set(key, thumb); this.tell(key); } }
  /** Hears when the picture of `key` is there, or gone again. */
  listen(key: string, hear: () => void): () => void {
    const all = this.told.get(key) ?? new Set();
    this.told.set(key, all.add(hear));
    return () => { all.delete(hear); if (!all.size) this.told.delete(key); };
  }
  see(key: string, near: boolean): void {
    if (near) { this.near.add(key); void this.work(); } else this.near.delete(key);
  }
  close(): void {
    this.closed = true;
    // The sheet still shows them for the moment it takes to go.
    const urls = [...this.made.values()].flatMap((thumb) => thumb === "failed" ? [] : [thumb.url]);
    setTimeout(() => { for (const url of urls) URL.revokeObjectURL(url); }, 2000);
    this.made.clear(); this.told.clear(); this.near.clear();
  }
  private tell(key: string) { for (const hear of [...this.told.get(key) ?? []]) hear(); }
  private async work(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (;;) {
        const key = [...this.near].find((one) => !this.made.has(one));
        if (key === undefined || this.closed) return;
        let thumb: Thumb | undefined, failed = false;
        try { thumb = await this.draw(key, () => !this.closed && this.near.has(key)); } catch { failed = true; }
        if (this.closed) { if (thumb) URL.revokeObjectURL(thumb.url); return; }
        // Nothing and no failure: it went out of sight half way, and is drawn when it is back.
        if (!thumb && !failed) { if (this.near.has(key)) this.made.set(key, "failed"); continue; }
        this.made.set(key, thumb ?? "failed");
        this.tell(key);
        this.letGo();
        await new Promise<void>((ok) => { setTimeout(ok); });
      }
    } finally { this.busy = false; }
  }
  private letGo() {
    if (this.made.size <= KEPT) return;
    for (const [key, thumb] of this.made) {
      if (this.made.size <= KEPT) return;
      if (this.near.has(key) || thumb === "failed" || !key.includes("/")) continue;
      URL.revokeObjectURL(thumb.url);
      this.made.delete(key);
      this.tell(key);
    }
  }
}
/** A page's picture belongs to its place in the file, so a page that is in twice is drawn once. Pictures (no `/`) are kept. */
export const thumbKey = (source: string, at: number, kind: "pdf" | "picture"): string => kind === "pdf" ? `${source}/${at}` : source;
