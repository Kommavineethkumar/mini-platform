// Screen pictures on Windows wait behind a switch in Labs (`labs.winpicture`), off until the person turns it on. The main window tells
// the desktop how the switch stands, and the desktop tells the menu bar window what its + may offer (state/screenPicture.ts). Until
// it is told, and while the switch is off, Windows offers no pictures. A Mac and Linux do not ask, so nothing is sent there.
import { effect } from "@preact/signals";
import { platformKind } from "@mini/kit";
import { labsKnown, labWinPicture } from "./labSignals";
import { postDesktop } from "./popWindows";

export type PictureLabNote = { type: "menubar.picture.lab"; on: boolean };

/** Follow the switch in the main window. Returns how to stop. */
export function startScreenPictureLab(send: (note: PictureLabNote) => void = postDesktop, windows = platformKind() === "windows"): () => void {
  if (!windows) return () => {};
  return effect(() => {
    if (labsKnown.value) send({ type: "menubar.picture.lab", on: labWinPicture.value });
  });
}
