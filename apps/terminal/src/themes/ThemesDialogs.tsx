// The gallery and what opens from it, one at a time. Loaded the first time Themes is opened.
import { ThemeEditor } from "./ThemeEditor";
import { ThemeGallery, type GalleryPlace } from "./ThemeGallery";
import { ThemeImport } from "./ThemeImport";
import type { ThemesApp, ThemesView } from "./useThemes";
import "./themes.css";

export function ThemesDialogs({ app, view, place, setPlace, back }: { app: ThemesApp; view: ThemesView; place: GalleryPlace; setPlace: (p: Partial<GalleryPlace>) => void; back: () => void }) {
  const done = (r?: { id: string; said: string }) => { if (r) setPlace({ query: "", tone: "all", focus: r.id, said: r.said }); back(); };
  if (view.kind === "edit") return <ThemeEditor app={app} start={view.start} sample={place.sample} onDone={done} />;
  if (view.kind === "import") return <ThemeImport app={app} sample={place.sample} onDone={done} />;
  return <ThemeGallery app={app} place={place} setPlace={setPlace} />;
}
