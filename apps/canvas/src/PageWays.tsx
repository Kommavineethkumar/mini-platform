// Under a selected card that stands for a page (sentBoard.ts), "Open page" opens its address the way every link is opened: the
// shell shows the address and the apps that take it. Only selected cards show it, so a board of pages stays calm. Placed by the
// draw loop and drawn like the ways back to Reader (StudyWays.tsx).
import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { PageWay } from "./sentBoard";
import "./madeMark.css";

export function PageWays({ ways, layer, place, open }: { ways: readonly PageWay[]; layer: RefObject<HTMLDivElement>; place: () => void; open: (url: string) => void }) {
  const shown = ways.map((w) => w.shape).join("|");
  useLayoutEffect(() => { place(); }, [shown]);
  if (!ways.length) return null;
  return (
    <div ref={layer} class="fb-pins made-pins page-ways">
      {ways.map((w) => (
        <div key={w.shape} class="pin-at" data-shape={w.shape}>
          <button type="button" class="made-mark page-way" title={w.url} aria-label={ways.length > 1 ? `Open page: ${w.title}` : "Open page"} onClick={() => open(w.url)}>
            <Icon name="globe" size={12} /><span>Open page</span>
          </button>
        </div>
      ))}
    </div>
  );
}
