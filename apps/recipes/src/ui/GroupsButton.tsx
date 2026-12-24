// "Groups" beside the search of the Recipes tab: the groups on screen with how many recipes each has, and a press goes to one.
// One small control at any width, in place of a row of tabs that a narrow window would cut.
import { Button, MenuItem, Popover } from "@mini/kit";
import type { RefObject } from "preact";
import { useState } from "preact/hooks";
import type { GalleryHandle } from "./Gallery";

const WIDTH = 240;

export function GroupsButton({ gallery }: { gallery: RefObject<GalleryHandle> }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (<>
    <Button icon="list" title="Go to a group of recipes" haspopup="menu" expanded={at !== null} onClick={(e) => {
      const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setAt(at ? null : { x: b.right - WIDTH, y: b.bottom + 4 });
    }}>Groups</Button>
    {at && (
      <Popover x={at.x} y={at.y} width={WIDTH} label="Go to a group of recipes" onClose={() => setAt(null)}>
        {(gallery.current?.groups() ?? []).map((g) => (
          // The menu gives focus back as it closes; the group takes it after that.
          <MenuItem key={g.id} sub={String(g.count)} onClick={() => { setAt(null); requestAnimationFrame(() => gallery.current?.goTo(g.id)); }}>{g.label}</MenuItem>
        ))}
      </Popover>
    )}
  </>);
}
