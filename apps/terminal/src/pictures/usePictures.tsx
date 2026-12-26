// The pictures of a session in the app: the window that shows one larger, and the menu on one in the terminal.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { MenuItem, Popover } from "@mini/kit";
import { mini } from "@mini/sdk";
import { copyPicture, savePicture } from "./out";
import type { Shot } from "./session";

export interface PicturesDeps {
  /** The pictures a session shows now, oldest first. */
  list(session: string): readonly Shot[];
  /** The terminal in front, back to typing. */
  focus(): void;
}
export interface Pictures {
  open(session: string, id?: number): void;
  menu(session: string, id: number, x: number, y: number): void;
  ui: ComponentChildren;
}
type View = typeof import("./PictureDialog").PictureDialog;

export const copyShot = (shot: Shot) => void copyPicture(shot).then((ok) => (ok ? mini.ui.toast("Copied the picture") : mini.ui.toastError("Could not copy the picture. Save it as a file instead.")));
export const saveShot = (shot: Shot) => { const name = savePicture(shot); if (name) mini.ui.toast(`Saved ${name}`); else mini.ui.toastError("Could not save the picture"); };

export function usePictures(deps: PicturesDeps): Pictures {
  // The window keeps its own list: a picture in it stays while the session prints on.
  const [seen, setSeen] = useState<{ shots: readonly Shot[]; at: number } | null>(null);
  const [menu, setMenu] = useState<{ session: string; shot: Shot; x: number; y: number } | null>(null);
  const [View, setView] = useState<{ it: View } | null>(null);
  const back = () => { requestAnimationFrame(() => deps.focus()); };
  const open = (session: string, id?: number) => {
    const shots = deps.list(session), i = shots.findIndex((s) => s.id === id);
    if (!shots.length) return;
    setSeen({ shots, at: i < 0 ? shots.length - 1 : i });
    if (!View) void import("./PictureDialog").then((m) => { setView({ it: m.PictureDialog }); }, () => { setSeen(null); mini.ui.toastError("The picture could not open. Try again."); });
  };
  const pick = (fn: (shot: Shot) => void) => () => { const shot = menu!.shot; setMenu(null); fn(shot); };
  return {
    open,
    menu: (session, id, x, y) => { const shot = deps.list(session).find((s) => s.id === id); if (shot) setMenu({ session, shot, x, y }); },
    ui: <>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} onClose={() => { setMenu(null); }} label="Picture">
          <MenuItem icon="image" onClick={pick((s) => { open(menu.session, s.id); })}>Open larger</MenuItem>
          <MenuItem icon="copy" onClick={pick((s) => { copyShot(s); back(); })}>Copy picture</MenuItem>
          <MenuItem icon="download" onClick={pick((s) => { saveShot(s); back(); })}>Save as a file</MenuItem>
        </Popover>
      )}
      {seen && View && <View.it shots={seen.shots} start={seen.at} onClose={() => { setSeen(null); back(); }} />}
    </>,
  };
}
