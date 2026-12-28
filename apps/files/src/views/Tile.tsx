// Folder views (Labs): what stands in a row while the folder is shown as icons: what the file looks like, its name, and one quiet line.
// The button around it is App's own row.
import type { ComponentChildren } from "preact";
import { Icon } from "@mini/kit";
import { formatBytes, relativeTime } from "../core";
import { Peek } from "../start/Peek";
import type { Item } from "./model";

/** A name on two lines that keeps its ending: what does not fit goes from the middle. */
export function twoLines(name: string, size: number): string {
  const most = Math.max(16, Math.floor(size / 7.4) * 2 - 2), all = [...name];
  return all.length <= most ? name : `${all.slice(0, most - 9).join("").trimEnd()}…${all.slice(-8).join("")}`;
}

/** From this width on, the first lines of a text and the first cells of a table are shown; under it they are only grey. */
const READABLE = 120;

export function Tile({ item, name, size, blocked, gone, marks, box, words }: { item: Item; name: string; size: number; blocked: boolean; gone?: boolean; marks?: ComponentChildren; box?: ComponentChildren; /** In place of the date and the size. */ words?: ComponentChildren }) {
  const when = relativeTime(item.mtime);
  return <>
    <span class="tile-look" data-small={size < READABLE ? "" : undefined}>
      {blocked ? <span class="tile-plain" aria-hidden="true"><Icon name="lock" size={22} /></span>
        : item.kind === "dir" ? <Folder /> : gone ? <span class="tile-plain" aria-hidden="true"><Icon name="trash" size={22} /></span>
        : <Peek key={size < READABLE ? "small" : "large"} file={{ path: item.path, size: item.size, mtime: item.mtime ?? 0 }} plain={size < READABLE} />}
      {box}
    </span>
    <span class="tile-name" title={name}><bdi>{twoLines(name, size)}</bdi></span>
    <span class="tile-foot">{marks}{words ?? (item.kind === "dir" ? <span class="row-meta">Folder</span> : <span class="row-meta">{size >= READABLE && when ? `${when} · ` : ""}{formatBytes(item.size)}</span>)}</span>
  </>;
}

/** A folder, drawn as large as the icon is. */
const Folder = () => <span class="tile-folder" aria-hidden="true"><svg aria-hidden="true" viewBox="0 0 64 50" fill="none">
  <path class="back" d="M4 9a5 5 0 0 1 5-5h13.2a5 5 0 0 1 3.7 1.6l3.4 3.8a5 5 0 0 0 3.7 1.6H55a5 5 0 0 1 5 5v25a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Z" />
  <path class="front" d="M4 20a4 4 0 0 1 4-4h48a4 4 0 0 1 4 4v21a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Z" /></svg></span>;
