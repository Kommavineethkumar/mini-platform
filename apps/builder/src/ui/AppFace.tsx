import { glyphBody, type AppFace, faceUrl } from "../core/appIcon";

/** An app's icon as Mini shows it once the app is installed (core/appIcon.ts). A picture: the app's name is beside it. */
export function FaceTile({ face, size = 32 }: { face: AppFace; size?: number }) {
  return <img class="bd-face" src={faceUrl(face)} alt="" aria-hidden="true" draggable={false} width={size} height={size} />;
}

/** One symbol, as an outline in the colour of the text around it. Plain shapes from Mini's own tables, checked in `glyphBody`. */
export function Glyph({ name, size = 16 }: { name: string; size?: number }) {
  const body = glyphBody(name);
  if (!body) return null;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: body }} />
  );
}
