// Draw on the pages: marks the kit's icons do not have, drawn on their grid. The word beside each says what it is.
const PATHS = {
  marker: "m9 11-6 6v3h9l3-3M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4",
  eraser: "m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21M22 21H7M5 11l9 9",
  select: "m4 4 6.5 16 2.3-6.7L19.5 11zM13 13l6 6",
  note: "M5 7V5h14v2M12 5v14M9 19h6",
  line: "M5 19 19 5",
  arrow: "M6 18 18 6M9 6h9v9",
  box: "M4 6h16v12H4z",
  circle: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z",
  pen: "M21.2 6.8a1 1 0 0 0-4-4L3.8 16.2a2 2 0 0 0-.5.8l-1.3 4.4a.5.5 0 0 0 .6.6l4.4-1.3a2 2 0 0 0 .8-.5zM15 5l4 4",
} as const;
export type GlyphName = keyof typeof PATHS;
export const Glyph = ({ name, size = 15 }: { name: GlyphName; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
