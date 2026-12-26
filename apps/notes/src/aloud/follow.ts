// Read aloud (aloud/): the note keeps up with the voice. It moves only when the words being spoken near the edge of what is in sight,
// so a screenful is read without the page stirring. Once the person scrolls somewhere else it leaves them there and offers the way
// back; it follows again when the words are in sight.
import { reducedMotion } from "@mini/kit";

const GLIDE_MS = 320;
/** After the person's last scroll or key the page is still theirs. */
const HANDS_MS = 1200;
const SCROLL_KEYS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"]);

export class Follow {
  away: "" | "up" | "down" = "";
  private hands = 0;
  private held = false;
  private raf = 0;
  private gliding = false;
  /** `box`: what scrolls. `place`: where the words stand in all it holds. `foot`: how much of its end the bar covers. */
  constructor(private readonly box: HTMLElement, private readonly place: () => { top: number; bottom: number } | null, private readonly foot: () => number, private readonly tell: () => void) {
    const on = box.parentElement ?? box;
    on.addEventListener("wheel", this.wheel, { passive: true });
    on.addEventListener("touchmove", this.touch, { passive: true });
    on.addEventListener("keydown", this.key, true);
    box.addEventListener("pointerdown", this.down);
    window.addEventListener("pointerup", this.up, true); window.addEventListener("pointercancel", this.up, true);
    box.addEventListener("scroll", this.scroll, { passive: true });
  }
  private readonly touch = () => { this.hands = Date.now(); this.stop(); };
  private readonly wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey && !(e.target as Element | null)?.closest?.(".aloud-bar")) this.touch(); };
  private readonly key = (e: KeyboardEvent) => { if ((e.target as Element | null)?.closest?.(".aloud-bar")) return; if (SCROLL_KEYS.has(e.key) || (e.target === this.box && !e.metaKey && !e.ctrlKey)) this.touch(); };
  private readonly down = () => { this.held = true; };
  private readonly up = () => { this.held = false; };
  private readonly scroll = () => { if (this.held) this.touch(); if (!this.gliding) this.look(); };
  private stop(): void { cancelAnimationFrame(this.raf); this.gliding = false; }

  /** Above what is in sight, below it, or in it. */
  private side(): "" | "up" | "down" {
    const at = this.place(), { box } = this;
    if (!at || !(box.clientHeight > 0)) return "";
    if (at.bottom <= box.scrollTop + 4) return "up";
    return at.top >= box.scrollTop + box.clientHeight - this.foot() ? "down" : "";
  }
  private look(): void {
    const side = this.side(), mine = Date.now() - this.hands < HANDS_MS;
    const now = side && (this.away || mine) ? side : "";
    if (now !== this.away) { this.away = now; this.tell(); }
  }
  /** The next word or sentence is being said. */
  next(): void {
    this.look();
    if (this.away || this.held || this.gliding || Date.now() - this.hands < HANDS_MS) return;
    const at = this.place(), { box } = this;
    if (!at || !(box.clientHeight > 0)) return;
    const line = at.bottom - at.top, room = box.clientHeight - this.foot();
    if (at.top < box.scrollTop + Math.min(16, room / 8) || at.bottom > box.scrollTop + room - Math.min(line * 1.2, room / 5)) this.glide(at.top - room * 0.28);
  }
  /** "Back to where it reads". */
  back(): void { this.hands = 0; this.away = ""; const at = this.place(); if (at) this.glide(at.top - (this.box.clientHeight - this.foot()) * 0.28); this.tell(); }
  private glide(to: number): void {
    const { box } = this, start = box.scrollTop, end = Math.max(0, Math.min(to, box.scrollHeight - box.clientHeight)), by = end - start;
    this.stop();
    if (Math.abs(by) < 2) return;
    if (reducedMotion() || Math.abs(by) > box.clientHeight * 2) { box.scrollTop = end; return; }
    const began = performance.now();
    this.gliding = true;
    const step = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - began) / GLIDE_MS));
      box.scrollTop = start + by * (1 - (1 - p) ** 3);
      if (p < 1) this.raf = requestAnimationFrame(step); else this.raf = requestAnimationFrame(() => { this.gliding = false; });
    };
    this.raf = requestAnimationFrame(step);
  }
  leave(): void {
    const { box } = this, on = box.parentElement ?? box;
    this.stop();
    on.removeEventListener("wheel", this.wheel); on.removeEventListener("touchmove", this.touch); on.removeEventListener("keydown", this.key, true);
    box.removeEventListener("pointerdown", this.down); box.removeEventListener("scroll", this.scroll);
    window.removeEventListener("pointerup", this.up, true); window.removeEventListener("pointercancel", this.up, true);
  }
}
