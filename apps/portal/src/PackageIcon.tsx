// An app's own picture on a Portal page. Three sources, best first: the icon Mini's host serves for an app it knows
// (installed, or one of Mini's own), the icon.svg the portal's catalog carries, and else the app's first letter on its
// own colour. A picture is always drawn as an image, never as markup, so an icon from a portal cannot run anything.
import { useState } from "preact/hooks";
import { avatarLook, initialsOf } from "./avatar";

/** The address of an SVG's text as an image. */
const asImage = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

/** Where an app's picture can come from, best first. The host answers for an app it does not know with a plain grey box,
 *  so it is asked only about Mini's own apps, and about one that is known to be installed here (`here`). An icon drawn in the text colour (`currentColor`) is a mask, not a picture. */
export function packageIconSource(id: string, svg: string | null | undefined, here = false): { kind: "image" | "mask"; src: string } | { kind: "letter" } {
  const markup = typeof svg === "string" && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg) ? svg : "";
  if (markup) return { kind: /currentColor/i.test(markup) ? "mask" : "image", src: asImage(markup) };
  if (/^dev\.mini\.[a-z0-9-]+$/.test(id) || (here && /^[a-z0-9][a-z0-9.-]*$/i.test(id))) return { kind: "image", src: `/api/v1/apps/${id}/icon` };
  return { kind: "letter" };
}

export function PackageIcon({ id, name, svg, here, size = 26 }: { id: string; name: string; svg?: string | null | undefined; here?: boolean; size?: number }) {
  const from = packageIconSource(id, svg, here);
  const [failed, setFailed] = useState("");
  if (from.kind === "letter" || failed === from.src) {
    const { bg, fg } = avatarLook(name);
    return <span class="pt-appicon" data-kind="letter" aria-hidden="true" style={{ width: size, height: size, background: bg, color: fg, fontSize: Math.round(size * 0.46) }}>{initialsOf(name).slice(0, 1)}</span>;
  }
  if (from.kind === "mask") {
    const mask = `url("${from.src}") center / ${Math.round(size * 0.56)}px no-repeat`;
    return <span class="pt-appicon mini-tile" data-kind="mask" aria-hidden="true" style={{ width: size, height: size }}><span style={{ mask, WebkitMask: mask }} /></span>;
  }
  return <img class="pt-appicon" data-kind="image" alt="" width={size} height={size} draggable={false} src={from.src} onError={() => setFailed(from.src)} />;
}
