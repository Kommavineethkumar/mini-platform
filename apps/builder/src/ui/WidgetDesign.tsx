// BLD-05: the Widget tab's design row. Pick which of the app's read-only actions feeds the tile and which sizes it offers; the tile
// preview below follows, because it is drawn from the manifest these choices change.
import { useMemo, useState } from "preact/hooks";
import { Select } from "@mini/kit";
import { draftToManifest } from "../core/generate";
import { DESIGN_SIZES, DESIGN_SIZE_LABEL, dataActions, setWidgetDesign, toggleSize, type DesignSize } from "../core/widgetDesign";
import type { Draft } from "../core/types";

interface ShownWidget { id: string; title: string; action: string; sizes?: string[]; defaultSize?: string }

export function WidgetDesigner({ draft, set }: { draft: Draft; set: (d: Draft) => void }) {
  const manifest = useMemo(() => draftToManifest(draft), [draft]);
  const widgets = (Array.isArray(manifest.widgets) ? manifest.widgets : []) as ShownWidget[];
  const actions = dataActions(manifest);
  const [picked, setPicked] = useState(widgets[0]?.id ?? "");
  const w = widgets.find((x) => x.id === picked) ?? widgets[0];
  if (!w) return null;
  const sizes = (w.sizes?.length ? w.sizes : ["s", "m"]).filter((s): s is DesignSize => (DESIGN_SIZES as readonly string[]).includes(s));
  const def = (DESIGN_SIZES as readonly string[]).includes(w.defaultSize ?? "") ? (w.defaultSize as DesignSize) : sizes[0] ?? "s";
  const options = actions.map((a) => ({ value: a.id, label: a.title ? `${a.id} · ${a.title}` : a.id }));
  if (!options.some((o) => o.value === w.action)) options.unshift({ value: w.action, label: `${w.action} · not a read-only action` });
  return (
    <div class="wd" aria-label="Design the widget" role="group">
      <div class="wd-row">
        {widgets.length > 1 && (
          <Select ariaLabel="Widget" value={w.id} options={widgets.map((x) => ({ value: x.id, label: x.title }))} onChange={setPicked} width={180} />
        )}
        <Select label="Data action" value={w.action} options={options} onChange={(action) => set(setWidgetDesign(draft, w.id, { action }))} width={340} />
        <Select<DesignSize> label="Default size" value={def} options={sizes.map((s) => ({ value: s, label: DESIGN_SIZE_LABEL[s] }))}
          onChange={(defaultSize) => set(setWidgetDesign(draft, w.id, { defaultSize }))} width={140} />
      </div>
      <fieldset class="wd-sizes">
        <legend class="lbl">Sizes it offers</legend>
        {DESIGN_SIZES.map((s) => {
          const on = sizes.includes(s);
          const last = on && sizes.length === 1;
          return (
            <label key={s} title={last ? "A widget needs at least one size" : undefined}>
              <input type="checkbox" checked={on} disabled={last}
                onChange={(e) => set(setWidgetDesign(draft, w.id, { sizes: toggleSize(sizes, s, e.currentTarget.checked) }))} />
              {DESIGN_SIZE_LABEL[s]}
            </label>
          );
        })}
      </fieldset>
      <p class="muted small">Only actions that change nothing can feed a widget: the Dashboard runs it on its own. Its face (a number, a list, a chart, a ring) is the kind of data the action returns, so you change it in the worker code.</p>
    </div>
  );
}
