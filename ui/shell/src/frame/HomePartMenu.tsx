// The menu of a part of Home, from the button beside its title or a right-click there: one place up or down past what is on the page
// now, hide it (with an Undo), or open "Arrange Home" at it (frame/HomeArrange.tsx).
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { movePart } from "../state/homeArrange";
import { arrange, canArrange, hidePart, openArrange } from "../state/homeArrangeStore";
import { homePart } from "../state/homeParts";

export interface PartMenuAt { part: string; title: string; x: number; y: number }

export function HomePartMenu({ m, drawn, onClose }: { m: PartMenuAt; /** The parts that are on the page now, in order. */ drawn: readonly string[]; onClose: () => void }) {
  const part = homePart(m.part), at = drawn.indexOf(m.part), can = canArrange.value;
  const pick = (act: () => void) => () => { onClose(); act(); };
  const move = (dir: -1 | 1) => pick(() => { arrange((r) => movePart(r, drawn, m.part, dir), `Moved ${m.title} ${dir < 0 ? "up" : "down"}`); });
  return (
    <Popover x={m.x} y={m.y} width={210} onClose={onClose} label={m.title}>
      {can && at > 0 && <MenuItem icon="up" onClick={move(-1)}>Move up</MenuItem>}
      {can && at >= 0 && at < drawn.length - 1 && <MenuItem icon="down" onClick={move(1)}>Move down</MenuItem>}
      {can && part && !part.stays && <MenuItem icon="eyeoff" onClick={pick(() => hidePart(m.part))}>Hide from Home</MenuItem>}
      {can && drawn.length > 1 && <MenuSep />}
      <MenuItem icon="sliders" onClick={pick(() => openArrange(m.part === "apps" ? "apps" : "parts", m.part))}>Arrange Home…</MenuItem>
    </Popover>
  );
}
