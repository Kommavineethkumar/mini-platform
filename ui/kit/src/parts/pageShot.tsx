// PageShot: one picture of a page that turns from how it was to how it is, with a ring round what is otherwise. One dominant picture
// and nothing over it; which of the two is shown is the caller's to say (a Segmented "Before | Now", as in the Editor and the Agent).
import "./pageShot.css";

export interface PageShotPicture { /** Data addresses of the same part of the page, of one size. */ before: string; after: string; w: number; h: number; /** Where the change is in it, as shares of 0 to 1. */ spot?: { x: number; y: number; w: number; h: number } | undefined }
export type PageShotSide = "was" | "now";

export function PageShot({ picture, side, title, onClick }: { picture: PageShotPicture; side: PageShotSide; /** What a press does. */ title: string; onClick: () => void }) {
  const { spot } = picture, pc = (n: number) => `${n * 100}%`;
  return (
    <button type="button" class="mini-pageshot" data-side={side} style={{ aspectRatio: `${picture.w} / ${picture.h}` }} title={title} onClick={onClick}>
      <img src={picture.after} alt="How it looks now" aria-hidden={side !== "now"} draggable={false} />
      <img class="mini-pageshot-was" src={picture.before} alt="How it looked before" aria-hidden={side !== "was"} draggable={false} />
      {spot && <span class="mini-pageshot-spot" aria-hidden="true" style={{ left: pc(spot.x), top: pc(spot.y), width: pc(spot.w), height: pc(spot.h) }} />}
    </button>
  );
}
