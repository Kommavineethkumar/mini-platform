// A picture opened in the Editor: drawn as Files draws it, with its size and measurements. An SVG is text here, so it is edited as
// text and drawn under Preview, unsaved edits included; drawn as a picture it runs no script and loads nothing from outside.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { Empty } from "@mini/kit";
import { formatBytes } from "../../../files/src/core";
import { pictureLine, svgSaysSize } from "../../../files/src/previews/pictures";
import { PictureStage, PictureView } from "../../../files/src/previews/PictureView";
import "../../../files/src/previews/previews.css";
import "./show.css";

export function Picture({ path, size, stamp, action }: { action: ComponentChildren; path: string; size: number; /** Changes when the file does. */ stamp: number }) {
  return <div class="ed-pane ed-show"><PictureView path={path} size={size} turn={stamp} action={action} /></div>;
}

export function SvgPreview({ name, text }: { name: string; text: string }) {
  const [url, setUrl] = useState(""), [broken, setBroken] = useState(false);
  const bytes = useMemo(() => new TextEncoder().encode(text), [text]);
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([bytes], { type: "image/svg+xml" }));
    setUrl(next); setBroken(false);
    return () => URL.revokeObjectURL(next);
  }, [bytes]);
  if (broken) return <div class="ed-pane"><div class="center"><Empty icon="image" title="This picture can't be drawn yet" sub="Something in its text is not complete. Go back to Edit to see it." /></div></div>;
  return <section class="ed-pane ed-show" aria-label={`Preview of ${name}`}>
    {url && <PictureStage key={url} name={name} url={url} onBroken={() => setBroken(true)} line={(dims) => pictureLine(name, formatBytes(bytes.length), svgSaysSize(text.slice(0, 4096)) ? dims : undefined)} />}
  </section>;
}
