// "Show as…" of a heading: the ways to draw a column, each with one of its own cells drawn like that, so the choice is seen and not
// guessed. Nothing in the file changes with it. The ways that no cell fits are named in one line at the end.
import { Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { FileSheet } from "@mini/tables";
import type { ComponentChildren } from "preact";
import { huesOf } from "../hues";
import { drawAs } from "./Marks";
import { type As, fitOf, KINDS, suggestAs } from "./kinds";

export function ShowAs({ sheet, col, now, at, onAs, onChoices, onClose }: { sheet: FileSheet; col: number; now: As | undefined; at: { x: number; y: number }; onAs: (as: As | undefined) => void; /** The choices, to look after them. */ onChoices: () => void; onClose: () => void }) {
  const column = sheet.columns[col], like = suggestAs(sheet, col), hue = huesOf(sheet, col), pick = (as: As | undefined) => () => { onClose(); if (as !== now) onAs(as); };
  const row = (as: As | undefined, name: string, icon: string, note: string, drawn: ComponentChildren) => (
    <button key={as ?? "plain"} type="button" role="menuitemradio" aria-checked={as === now} class="as-row" onClick={pick(as)}>
      <span class="as-ic"><Icon name={icon} size={14} /></span>
      <span class="as-tx"><span>{name}</span>{note && <span class="as-note">{note}</span>}</span>
      {drawn && <span class="as-eg" aria-hidden="true">{drawn}</span>}
      <span class="as-ic as-on">{as === now && <Icon name="check" size={14} />}</span>
    </button>
  );
  const ways = KINDS.map((k) => ({ k, f: fitOf(sheet, col, k.as) })), able = ways.filter(({ k, f }) => !f.filled || f.fits > 0 || k.as === now), other = ways.filter((w) => !able.includes(w)).map(({ k }) => k.not);
  // What fits the column stands first among them.
  able.sort((a, b) => +(b.k.as === like) - +(a.k.as === like));
  return (
    <Popover x={at.x} y={at.y} width={300} label={`Show ${column.name} as`} onClose={onClose}>
      {row(undefined, "As it is written", column.kind === "number" ? "chart" : "text", "", null)}
      {able.map(({ k, f }) => row(k.as, k.name, k.icon, k.as === like && now !== like ? "Fits this column" : f.fits < f.filled ? "Cells that do not fit stay as they are" : "", f.example >= 0 && k.as !== "long" ? drawAs(sheet, k.as, f.example, col, sheet.text(f.example, col).trim(), hue, false) : null))}
      {now === "choice" && <><MenuSep /><MenuItem icon="sliders" onClick={() => { onClose(); onChoices(); }}>Colours and names…</MenuItem></>}
      {other.length > 0 && <p class="as-not">No cell here is {other.length > 1 ? `${other.slice(0, -1).join(", ")} or ${other.at(-1)}` : other[0]}.</p>}
    </Popover>
  );
}
