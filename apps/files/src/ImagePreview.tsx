import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { EmptyPanel } from "@mini/kit";
import { formatBytes } from "./core";
import { WORKSPACE } from "./policy";

/** The largest picture Files reads to show it. Larger ones keep their name and size, and are not read at all. */
export const MAX_IMAGE_PREVIEW_BYTES = 5 * 1024 * 1024;

/** The kinds of picture shown, with the type the bytes are handed to the browser as. The name decides, never the file. */
const IMAGE_TYPES: Record<string, { type: string; word: string }> = {
  png: { type: "image/png", word: "PNG" },
  jpg: { type: "image/jpeg", word: "JPEG" },
  jpeg: { type: "image/jpeg", word: "JPEG" },
  gif: { type: "image/gif", word: "GIF" },
  webp: { type: "image/webp", word: "WebP" },
  svg: { type: "image/svg+xml", word: "SVG" },
};
export const imageType = (path: string) => IMAGE_TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()];

function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

type Shown = { for: string; url?: string; problem?: string };

/**
 * A picture from the workspace, shown from its bytes. It is only ever the source of an `<img>` (a `blob:` address):
 * an SVG is never put into the page as markup, so a script or a link inside one does nothing here.
 */
export function ImagePreview({ path, name, size, summary }: { path: string; name: string; size: number; summary?: string }) {
  const kind = imageType(path);
  const tooLarge = size > MAX_IMAGE_PREVIEW_BYTES;
  const [shown, setShown] = useState<Shown>({ for: "" });
  useEffect(() => {
    if (!kind || tooLarge) return;
    let live = true, url: string | undefined;
    void (async () => {
      try {
        const base64 = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64" });
        if (!live) return;
        url = URL.createObjectURL(new Blob([bytesOf(base64)], { type: kind.type }));
        setShown({ for: path, url });
      } catch (error) {
        const why = (error as { message?: unknown } | null)?.message;
        if (live) setShown({ for: path, problem: `Files could not read this picture.${typeof why === "string" && why ? ` ${why}` : ""}` });
      }
    })();
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [path, kind?.type, tooLarge]);

  const note = (body: string) => <EmptyPanel fill icon="image" title={name} body={summary}>{body}</EmptyPanel>;
  if (!kind) return note("Files shows PNG, JPEG, GIF, WebP and SVG pictures. This kind is not shown here.");
  if (tooLarge) return note(`This picture is larger than ${formatBytes(MAX_IMAGE_PREVIEW_BYTES)}, the most Files can show here.`);
  const current = shown.for === path ? shown : undefined;
  if (current?.problem) return note(current.problem);
  if (!current?.url) return <EmptyPanel fill kind="loading" title={`Reading ${name}`} />;
  return <div class="image-wrap">
    <img class="image-preview" src={current.url} alt={name} decoding="async"
      onError={() => setShown({ for: path, problem: `Files could not show this picture. The file may be damaged or not really a ${kind.word} picture.` })} />
  </div>;
}
