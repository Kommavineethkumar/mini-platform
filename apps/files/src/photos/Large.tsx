// Go through photos (Labs): one photo, large, with its date and little else.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Icon, Spinner } from "@mini/kit";
import type { PictureProblem } from "../previews/bytes";
import type { Facts } from "./facts";
import type { Photo } from "./photo";
import type { Pictures } from "./pictures";
import { ZoomPhoto, type View } from "./ZoomPhoto";

export function Large({ photo, pictures, facts, view, onView, onPoint, name }: { photo: Photo; pictures: Pictures; facts: (photo: Photo) => Facts | undefined; view: View; onView: (view: View) => void; onPoint: (at: { x: number; y: number }) => void; name: string }): ComponentChildren {
  if (photo.kind === "photo") return <ZoomPhoto photo={photo} pictures={pictures} facts={facts} view={view} onView={onView} onPoint={onPoint} name={name} />;
  if (photo.kind === "video") return <Video key={photo.path} photo={photo} pictures={pictures} name={name} />;
  return <p class="ph-cant"><Icon name="image" size={20} /><strong>{photo.name}</strong><span>This is a camera's raw file. Files can't show it, but you can keep it or leave it.</span></p>;
}

function Video({ photo, pictures, name }: { photo: Photo; pictures: Pictures; name: string }) {
  const [state, setState] = useState<{ url?: string; why?: string }>({});
  useEffect(() => {
    let live = true;
    const free = pictures.hold(photo);
    pictures.whole(photo).then((shown) => { if (live) setState({ url: shown.url }); }, (error: PictureProblem) => { if (live) setState({ why: error.message }); });
    return () => { live = false; free(); };
  }, [photo.path]);
  if (state.why) return <p class="ph-cant"><Icon name="play" size={20} /><strong>{photo.name}</strong><span>{state.why} You can still keep it or leave it.</span></p>;
  // biome-ignore lint/a11y/useMediaCaption: the person's own video, which has no captions to offer
  return state.url ? <video class="ph-film" src={state.url} controls aria-label={name} onError={() => setState({ why: "Mini can't play this kind of video here." })} /> : <span class="ph-wait"><Spinner /></span>;
}
