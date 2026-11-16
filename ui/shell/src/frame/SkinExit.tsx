// Full-skin's way out (docs/design/continuous-sidebar-and-modular-surfaces.md § 3.5): a drag strip along the top edge
// (the window still moves, and the traffic lights keep their room) and a pill that drops in on hover or focus.
// Styles: `.skin-edge`, `.skin-exit` in styles.css.
import { Button } from "@mini/kit";
import { windowDrag } from "./windowDrag";

export function SkinExit({ label = "Exit full window", onExit }: { label?: string; onExit(): void }) {
  return (
    <>
      <div class="skin-edge" aria-hidden="true" onMouseDown={windowDrag} />
      <div class="skin-exit">
        <Button kind="ghost" size="sm" icon="sidebar" onClick={onExit}>{label}</Button>
      </div>
    </>
  );
}
