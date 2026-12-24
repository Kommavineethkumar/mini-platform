// The places a program's output names in this folder, for a part of the Editor that shows that output itself (a check that stopped
// a commit). The same reader and finder as "Paste an error"; walking through them is the one list of ./usePlaces.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { FolderStat } from "@mini/kit/src/workspacePath";
import type { PlacesHere } from "./here";
import type { Places, PlacesDeps } from "./usePlaces";

/** What a view needs of the App for it. */
export type PlacesLook = Pick<PlacesDeps, "index" | "loadIndex"> & Pick<Places, "take">;

/** Null while they are looked up; `undefined` when they can't be, or there is no text. */
export function usePlacesIn(text: string | undefined, look: PlacesLook): PlacesHere | null | undefined {
  const [got, setGot] = useState<{ text: string; here: PlacesHere | undefined } | null>(null);
  const [ready, setReady] = useState<{ text: string; read: (files: readonly string[]) => PlacesHere } | null>(null);
  const now = useRef(look);
  now.current = look;
  useEffect(() => {
    if (!text) return;
    let dead = false;
    void Promise.all([import("./read").then((m) => m.readPlaces(text, ((p) => mini.fs.stat(p)) as FolderStat)), import("./here"), now.current.loadIndex()])
      .then(([a, m]) => { if (!dead) setReady({ text, read: (files) => m.placesHere(a.found, files, a.where) }); }, () => { if (!dead) setGot({ text, here: undefined }); });
    return () => { dead = true; };
  }, [text]);
  const { index } = look;
  useEffect(() => {
    if (!text || ready?.text !== text || got?.text === text || index.loading) return;
    setGot({ text, here: index.error ? undefined : ready.read(index.files) });
  }, [text, ready, index, got]);
  return !text ? undefined : got?.text === text ? got.here : null;
}
