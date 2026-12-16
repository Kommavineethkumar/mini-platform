// Mini's own mark, free-standing: the flower, and over it the eyes as a second image so they can blink once after the
// page opens (styles.css, .mini-mark). Both files are written from the mark's layers in assets/brand/mini by
// `node tools/app-icons/build.mjs --brand`. Decoration only: the page says "Mini" in words beside it.
import eyes from "./miniMarkEyes.svg?raw";
import face from "./miniMarkFace.svg?raw";

const asImage = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}`;
const FACE = asImage(face);
const EYES = asImage(eyes);

export function MiniMark({ size = 48 }: { size?: number }) {
  return (
    <span class="mini-mark" aria-hidden="true" style={{ width: size, height: size }}>
      <img src={FACE} alt="" draggable={false} width={size} height={size} />
      <img class="mini-mark-eyes" src={EYES} alt="" draggable={false} width={size} height={size} />
    </span>
  );
}
