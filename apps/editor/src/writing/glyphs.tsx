// The drawings of the formatting bar that the kit has no icon for, on its grid and in its line.
import type { ComponentChildren } from "preact";

const Glyph = ({ children }: { children: ComponentChildren }) => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{children}</svg>;

export const Bullets = () => <Glyph><path d="M10 6h10M10 12h10M10 18h10" /><circle cx="4.5" cy="6" r="1.1" fill="currentColor" /><circle cx="4.5" cy="12" r="1.1" fill="currentColor" /><circle cx="4.5" cy="18" r="1.1" fill="currentColor" /></Glyph>;
export const Numbers = () => <Glyph><path d="M11 6h9M11 12h9M11 18h9" /><path d="M3.6 5.2 5 4.2v4.6M3.4 14.6c.5-.8 2.6-.9 2.6.5 0 1-1.6 1.7-2.6 2.9h2.8" /></Glyph>;
export const Tasks = () => <Glyph><rect x="3" y="3.6" width="6.4" height="6.4" rx="1.6" /><path d="m3.4 17.2 1.9 1.9 3.7-3.9M13 6.8h7.6M13 17.2h7.6" /></Glyph>;
export const FileLink = () => <Glyph><path d="M13.5 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4.5M13.5 3l5 5M13.5 3v5h5v2.5" /><path d="M16.6 15.2h-1a2.4 2.4 0 0 0 0 4.8h1M19 15.2h.9a2.4 2.4 0 0 1 0 4.8H19M16.4 17.6h2.9" /></Glyph>;
export const TableGlyph = () => <Glyph><rect x="3" y="4.5" width="18" height="15" rx="2" /><path d="M3 9.8h18M9.2 9.8v9.7M15.2 9.8v9.7" /></Glyph>;
export const AlignLeft = () => <Glyph><path d="M4 6h16M4 12h9M4 18h13" /></Glyph>;
export const AlignCenter = () => <Glyph><path d="M4 6h16M7.5 12h9M5.5 18h13" /></Glyph>;
export const AlignRight = () => <Glyph><path d="M4 6h16M11 12h9M7 18h13" /></Glyph>;
