// The top of Publish and About this app (docs/design/builder-no-code.md, "Publish and About this app"): the app itself, standing
// on a ground of its own colour as it does on the working screen. The pictures are the ones the list of screens shows.
import type { ComponentChildren } from "preact";
import type { AppFace } from "../core/appIcon";
import "./AppHero.css";
import { ScreenPictureFrame, type ScreenPicture } from "./ScreenPictures";

/** How wide the picture in front is, in CSS pixels. The ones behind are the same picture size, drawn smaller. */
const FRONT = 208;

/** The screen that is open in front, and one on each side behind it where the app has more. */
export function heroPictures(pictures: readonly ScreenPicture[], at: number): { front?: ScreenPicture; behind: ScreenPicture[] } {
  const front = pictures[at] ?? pictures[0];
  return { ...(front ? { front } : {}), behind: pictures.filter((p) => p !== front).slice(0, 2) };
}

/** `pictures` absent: no pictures here, only the tinted card. Empty: they are on their way, and their place is kept. */
export function AppHero({ face, pictures, at = 0, children }: { face: AppFace; pictures?: readonly ScreenPicture[]; at?: number; children: ComponentChildren }) {
  const { front, behind } = heroPictures(pictures ?? [], at);
  return (
    <div class="bd-hero" style={{ "--bd-tint": face.colour }}>
      {pictures && (
        <div class="bd-hero-band" aria-hidden="true">
          {behind.map((p, i) => <span key={p.name} class="bd-hero-shot" data-side={i === 0 ? "left" : "right"}><ScreenPictureFrame doc={p.doc} width={FRONT} /></span>)}
          <span class="bd-hero-shot" data-side="front"><ScreenPictureFrame {...(front ? { doc: front.doc } : {})} width={FRONT} /></span>
        </div>
      )}
      {children}
    </div>
  );
}
