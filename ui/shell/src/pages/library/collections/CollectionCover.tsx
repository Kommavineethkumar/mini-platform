// The cover of a collection: its colour as a soft wash, its picture large and faint behind, and the icons of its first apps. Drawn, not
// a picture, so it is always of the apps that are in it. Everything on it is said in words beside it.
import { Icon } from "@mini/kit";
import type { Collection } from "../../../state/collections";
import { AppIcon } from "../../common/ui";
import { pictureOfIcon } from "./looks";
import type { Around } from "./members";
import "./collections.css";

export function CoverArt({ c, around, size = 34, most = 4 }: { c: Pick<Collection, "icon" | "tone" | "apps">; around: Pick<Around, "entries" | "apps">; size?: number; most?: number }) {
  const p = pictureOfIcon(c.icon), known = c.apps.filter((id) => around.apps.has(id) || around.entries.some((e) => e.packageId === id));
  const shown = known.length > most ? known.slice(0, most - 1) : known, more = known.length - shown.length;
  return (
    <span class="col-art" aria-hidden="true">
      <span class="col-mark">{p.glyph ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" dangerouslySetInnerHTML={{ __html: p.glyph }} /> : <Icon name={p.icon ?? "star"} size={96} />}</span>
      <span class="col-icons">
        {shown.map((id) => { const e = around.entries.find((x) => x.packageId === id), a = around.apps.get(id); return <span key={id} class="col-ic"><AppIcon icon={e?.icon} appId={a ? id : undefined} packId={id} name={e?.name ?? a?.manifest.name} category={e?.category ?? a?.manifest.category} size={size} /></span>; })}
        {more > 0 && <span class="col-more num" style={{ width: size, height: size }}>+{more}</span>}
      </span>
    </span>
  );
}
