import { ICONS } from "@mini/kit";
// The layout editor's own glyphs (24 px grid, stroke), from docs/design/layout-editor/mocks.html: the kit has no undo, redo,
// bold, grip or scope icons. Used by the always-loaded top-band button too, so this file stays tiny.
// eye, eyeoff, info, check and x come from the kit family (ICONS), so the two sets cannot drift apart.
const KIT = { eye: "eye", eyeoff: "eyeoff", info: "info", check: "check", x: "x" } as const;
const PATHS = {
  layout: "M4 4h7v9H4z M13 4h7v5h-7z M13 11h7v9h-7z M4 15h7v5H4z",
  undo: "M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3",
  up: "M12 19V5 M6 11l6-6 6 6",
  down: "M12 5v14 M6 13l6 6 6-6",
  grip: "M9 6h.01 M9 12h.01 M9 18h.01 M15 6h.01 M15 12h.01 M15 18h.01",
  reset: "M4 12a8 8 0 1 0 2.3-5.7 M4 4v5h5",
  bold: "M7 5h6a3.5 3.5 0 0 1 0 7H7z M7 12h7a3.5 3.5 0 0 1 0 7H7z",
  pen: "M4 20h4L19 9l-4-4L4 16z",
  parent: "M9 14l-5-5 5-5 M4 9h9a7 7 0 0 1 7 7v4",
  chevd: "M7 10l5 5 5-5",
  scopeAll: "M3 5h18v14H3z M6.5 8.5h11v7h-11z",
  scopePane: "M4 6h16v13H4z M4 10h16",
  scopeArea: "M4 4h3 M10 4h4 M17 4h3v3 M20 10v4 M20 17v3h-3 M14 20h-4 M7 20H4v-3 M4 14v-4 M4 7V4",
  dock: "M4 5h16v14H4z M15 5v14",
  float: "M4 5h16v14H4z M13 8h4v5h-4z",
} as const;
export type EdIconName = keyof typeof PATHS | keyof typeof KIT;

export function EdIcon({ name, size = 16, class: cls }: { name: EdIconName; size?: number; class?: string }) {
  const kit = name in KIT ? ICONS[KIT[name as keyof typeof KIT]] : undefined;
  const w = name === "grip" ? 2.6 : 1.75;
  return (
    <svg class={`ed-ic${cls ? ` ${cls}` : ""}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={w} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {kit !== undefined ? <g dangerouslySetInnerHTML={{ __html: kit }} /> : <path d={PATHS[name as keyof typeof PATHS]} />}
    </svg>
  );
}
