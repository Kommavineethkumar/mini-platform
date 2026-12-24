// Saving in a workspace that has no folder yet: the dialog keeps the name, its button sets up a folder, and the save the person
// pressed goes on by itself once there is one.
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { askForFolder, lookForFolder } from "@mini/sdk/workspaceFolder";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Place } from "./api";
import { NO_FOLDER } from "./words";

/** The button for a save that said `NO_FOLDER`, or null. `save` is pressed again when the folder is there. */
export function useSaveFolder(error: string, disk: Pick<Place["disk"], "stat">, save: () => void): ComponentChildren {
  const none = error === NO_FOLDER, [asked, setAsked] = useState(false);
  const now = useRef(save);
  now.current = save;
  useEffect(() => {
    if (!none || !asked) return;
    let done = false;
    const off = lookForFolder(mini, () => { disk.stat("").then(() => { if (!done) { done = true; setAsked(false); now.current(); } }, () => { /* not yet */ }); });
    return () => { done = true; off(); };
  }, [none, asked, disk]);
  return none ? <Button kind="primary" icon="folder" onClick={() => { setAsked(true); askForFolder(mini); }}>Set up a folder</Button> : null;
}
