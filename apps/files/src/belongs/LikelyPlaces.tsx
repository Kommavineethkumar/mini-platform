// "Likely places" in the chooser a file is moved with: the folders that hold others named like it, one press away.
import { useEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { type Place, placesFor, shelvesOf } from "./like";
import { lookAround } from "./look";
import { plural } from "../tidy/plan";
import "./belongs.css";

/** Later than this the person is already choosing, and a list that moves down under the pointer helps nobody. */
const IN_TIME = 1500;

export function LikelyPlaces({ paths, shown, disabled, onGo }: {
  paths: readonly string[];
  /** Only where the chooser opened: once the person walks through folders, it is out of the way. */
  shown: boolean; disabled: boolean; onGo: (folder: string) => void;
}) {
  const [places, setPlaces] = useState<Place[]>([]);
  const key = paths.join("\n");
  useEffect(() => {
    let live = true;
    const began = Date.now(), workspace = mini.context?.workspace, picked = key.split("\n");
    setPlaces([]);
    lookAround(() => !live || workspace !== mini.context?.workspace, IN_TIME).then(({ files }) => {
      if (live && workspace === mini.context?.workspace && Date.now() - began <= IN_TIME * 2) setPlaces(placesFor(shelvesOf(files), picked));
    }, () => { /* Without it the chooser works as ever. */ });
    return () => { live = false; };
  }, [key]);
  if (!shown || !places.length) return null;
  return <section class="likely" aria-label="Likely places">
    <h3>Likely places</h3>
    {places.map(({ folder, like }) => <button key={folder} type="button" class="file-row with-sub" disabled={disabled} onClick={() => onGo(folder)}>
      <span class="ficon tone-folder" aria-hidden="true"><Icon name="folder" size={14} /></span>
      <span class="file-text"><span class="file-name">{folder.split("/").join(" / ")}</span><span class="file-sub">{plural(like, "file")} named like {paths.length > 1 ? "these" : "it"}</span></span>
    </button>)}
  </section>;
}
