// Behind the formatter's name in the status bar: where it comes from, the two ticks kept for this project, and the way to take
// the yes back. When it is not installed, the one line that adds it; Mini never installs it.
import { mini } from "@mini/sdk";
import { MenuItem, MenuSep, Popover } from "@mini/kit/src/components";
import { formatShortcut } from "@mini/kit/src/platform";
import { copyText } from "../clipboard";
import { FORMAT_KEY } from "./FormatItem";
import type { Format } from "./useFormat";

export function FormatMenu({ format, found, x, y, onLine, onClose }: { format: Format; found: NonNullable<Format["found"]>; x: number; y: number; onLine: (line: number) => void; onClose: () => void }) {
  const then = (fn: () => void) => () => { onClose(); fn(); };
  const yes = found.kind === "ready" ? found.yes : undefined, held = format.held, add = found.kind === "missing" && !found.outside ? format.add() : null;
  return (
    <Popover x={x} y={y - 6} up width={304} label={`${format.name}, ${format.why}`} onClose={onClose}>
      <p class="menu-says ed-format-says"><b>{format.name}</b>, {format.why}</p>
      {held && <p class="menu-says ed-format-says">{held.line}</p>}
      {held?.at !== undefined && <MenuItem icon="right" onClick={then(() => onLine(held.at ?? 1))}>{`Go to line ${held.at}`}</MenuItem>}
      {found.kind === "ready" && <>
        <MenuItem icon="wand" shortcut={formatShortcut(FORMAT_KEY)} onClick={then(format.now)}>Format this file</MenuItem>
        <MenuSep />
        <MenuItem check={yes?.onSave === true} onClick={then(() => format.setOnSave(!yes?.onSave))}>Format when I save</MenuItem>
        {format.git && yes && <MenuItem check={yes.mine === true} sub="since the last commit" onClick={then(() => format.setMine(!yes.mine))}>Only the lines I changed</MenuItem>}
        {yes && <><MenuSep /><MenuItem sub={`It runs ${found.program}`} onClick={then(format.stop)}>Stop running it in this project</MenuItem></>}
      </>}
      {found.kind === "refused" && <p class="menu-says ed-format-says">{found.line}</p>}
      {found.kind === "missing" && (found.outside
        ? <p class="menu-says ed-format-says">This project's copy is in a folder outside this workspace, so Mini does not run it.</p>
        : <>
          <p class="menu-says ed-format-says">It is not installed in this project or on this computer. {add?.code ? "To add it, run this in a terminal:" : add?.line}</p>
          {add?.code && <><p class="ed-format-cmd"><code>{add.line}</code></p>
            <MenuItem icon="copy" onClick={then(() => { void copyText(add.line).then((ok) => { if (ok) mini.ui.toast("Copied"); else mini.ui.toastError("Could not copy"); }); })}>Copy the command</MenuItem></>}
        </>)}
    </Popover>
  );
}
