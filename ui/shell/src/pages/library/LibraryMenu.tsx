// LIB-05: the Library's ⋯ menu, next to Search (portal.html, flow LIB-05). It holds what the header used to show as a row of
// buttons: Install from file…, Publish… and Catalogue sources, then My listings and Developer settings. Each row only opens
// something that already exists; nothing here installs, publishes or sends anything by itself.
import { useState } from "preact/hooks";
import { IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";

export interface LibraryMenuActions { installFile: () => void; publish: () => void; sources: () => void; listings: () => void; developer: () => void; collections: () => void; /** Only where there is a team. */ made?: () => void }

/** The menu's rows, in the vision's order: the three it names first, then what the team made and Collections, then the two the header also offered. */
export const LIBRARY_MENU: readonly { key: keyof LibraryMenuActions; text: string; icon: string; sep?: boolean }[] = [
  { key: "installFile", text: "Install from file…", icon: "upload" },
  { key: "publish", text: "Publish…", icon: "send" },
  { key: "sources", text: "Catalogue sources", icon: "list" },
  { key: "made", text: "Made by your team", icon: "users", sep: true },
  { key: "collections", text: "Collections", icon: "layers" },
  { key: "listings", text: "My listings", icon: "grid", sep: true },
  { key: "developer", text: "Developer settings", icon: "code" },
];

export function LibraryMenu(props: LibraryMenuActions) {
  const [at, setAt] = useState<{ x: number; y: number } | undefined>();
  const width = 220;
  return (
    <span class="lib-more" data-testid="library-menu">
      <IconButton icon="more" label="More Library actions" haspopup="menu" expanded={!!at}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, r.right - width), y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={width} label="Library actions" onClose={() => setAt(undefined)}>
          {LIBRARY_MENU.filter((i) => props[i.key]).map((i) => [
            i.sep || (i.key === "collections" && !props.made) ? <MenuSep key={`${i.key}-sep`} /> : null,
            <MenuItem key={i.key} icon={i.icon} onClick={() => { setAt(undefined); props[i.key]?.(); }}>{i.text}</MenuItem>,
          ])}
        </Popover>
      )}
    </span>
  );
}
