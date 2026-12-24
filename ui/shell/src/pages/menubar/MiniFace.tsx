// Mini's own face (assets/brand/mini-icon-flat.svg, without its tile), alive: it says what Mini is doing by what the face does, and the
// line beside it says the same in words. The petals turn while something is at work, the eyes look around while Mini thinks and close
// while it is paused or locked, and a dot asks for the person. While the person talks the petals open with their voice, and while Mini
// talks they breathe. Opacity and transform only; Reduce Motion stops every loop (menubar.css).
export type MiniMood = "idle" | "thinking" | "working" | "needs-you" | "paused" | "listening" | "speaking";

/** The six petals: the centre of each, and where its light comes from (the brand file's own gradients, one shared by turning it). */
const PETALS = [0, 60, 120, 180, 240, 300];

export function MiniFace({ mood = "idle", size = 32, id = "mb" }: { mood?: MiniMood; size?: number; id?: string }) {
  return (
    <span class="mb-face" data-mood={mood} style={{ width: `${size}px`, height: `${size}px` }} aria-hidden="true">
      <svg viewBox="0 0 64 64" width={size} height={size} focusable="false" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}-petal`} gradientUnits="userSpaceOnUse" x1="22" y1="5" x2="30.5" y2="33.1">
            <stop offset="0" class="mb-face-hi" /><stop offset="1" class="mb-face-lo" />
          </linearGradient>
        </defs>
        <g class="mb-face-petals">{PETALS.map((a) => <circle key={a} cx="32" cy="16" r="14" fill={`url(#${id}-petal)`} transform={a ? `rotate(${a} 32 32)` : undefined} />)}</g>
        <circle class="mb-face-core" cx="32" cy="32" r="18" />
        {mood === "paused"
          ? <path class="mb-face-shut" d="M22.5 31.5q3.5 3 7 0M34.5 31.5q3.5 3 7 0" />
          : <g class="mb-face-eyes"><circle cx="26" cy="31" r="4" /><circle cx="38" cy="31" r="4" /></g>}
      </svg>
      {mood === "needs-you" && <span class="mb-face-dot" />}
    </span>
  );
}
