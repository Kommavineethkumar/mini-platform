// The few pictures of thanks and highlights, drawn for this app on the kit's 24-unit grid with its 2-unit stroke. Each stands beside
// words that say the same, so all of them are hidden from a screen reader.
import type { Say } from "./highlights";

const HEART = '<path d="M12 20.4 4.5 13a4.9 4.9 0 0 1 6.9-7l.6.6.6-.6a4.9 4.9 0 0 1 6.9 7Z"/>';
const STAR = '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/>';
export const heart = HEART, star = STAR;
/** A rosette, something lifted out of two hands, and a light. */
const SAID: Record<Say, string> = {
  well: '<circle cx="12" cy="9" r="6"/><path d="m9.7 9.2 1.6 1.6 3-3.2"/><path d="M8.4 14 7 21.2l5-2.8 5 2.8L15.6 14"/>',
  helps: '<path d="M12 14.5V3.5"/><path d="m7.8 7.7 4.2-4.2 4.2 4.2"/><path d="M3.5 13.5c.6 4 4 6.5 8.5 6.5s7.9-2.5 8.5-6.5"/>',
  know: '<path d="M12 3a6.4 6.4 0 0 0-3.7 11.6c.5.4.9 1 .9 1.7v.7h5.6v-.7c0-.7.4-1.3.9-1.7A6.4 6.4 0 0 0 12 3Z"/><path d="M10 20.8h4"/>',
};
export const saidGlyph = (say: Say): string => SAID[say];

export function Glyph({ of, size = 14, filled }: { of: string; size?: number; filled?: boolean }) {
  return <svg class="hl-glyph" width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: of }} />;
}
