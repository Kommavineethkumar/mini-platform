// A small picture of a layout: where its tiles stand and how big they are, packed by the grid's own rules (core/grid.ts), each with its
// app's icon and the shape of what it shows. Nothing that a widget holds is in it.
import { useMemo } from "preact/hooks";
import { AppIcon, Icon } from "@mini/kit";
import { builtinSpec } from "../core/builtins";
import { pack } from "../core/grid";
import { spotHolders } from "../core/stacks";
import { shapeOf } from "../core/starters";
import type { Doc } from "../core/types";
import { useStore } from "./ctx";

/** What is below that is cut off, as it would be on the page. */
const ROWS = 6;

export function Miniature({ items }: { items: Doc["items"] }) {
  const store = useStore();
  const { placed } = useMemo(() => pack(spotHolders(items).map((i) => ({ id: i.id, size: i.size, low: i.ref.t === "builtin" && i.ref.id === "greeting" })), 4), [items]);
  if (!items.length) return <span class="mn" data-empty="" aria-hidden="true"><Icon name="plus" size={20} /></span>;
  const by = new Map(items.map((i) => [i.id, i]));
  return (
    <span class="mn" aria-hidden="true">
      {placed.filter((p) => p.row < ROWS).map((p) => {
        const i = by.get(p.id);
        if (!i) return null;
        const decl = store.decl(i), app = i.ref.t === "app" || i.ref.t === "action" ? i.ref.app : undefined;
        return (
          <span key={p.id} class="mn-t" data-shape={shapeOf(i, decl)} data-tall={p.h > 1 ? "" : undefined} style={{ gridArea: `${p.row + 1} / ${p.col + 1} / span ${p.h} / span ${p.w}` }}>
            <span class="mn-i">{app ? <AppIcon src={store.host.appIconUrl(app)} size={11} /> : <Icon name={(i.ref.t === "builtin" ? builtinSpec(i.ref.id)?.icon : "puzzle") as never} size={9} />}</span>
            <i /><i /><i />
          </span>
        );
      })}
    </span>
  );
}
