// The Widget Gallery's cards and the add flow (AK8). Used by the Widget Gallery page and by the Widgets tab of an app's Library page.
// A card shows the widget's `preview` (static sample data, never fetched) and the places it can go. Adding a widget of an app that
// is not installed first installs it ("Install X to use"); nothing here runs an app action to draw a card.
import { useMemo, useState } from "preact/hooks";
import { Button, Empty, Icon, Pill, Select } from "@mini/kit";
import type { CatalogEntry, ContextsTree, WidgetData, WidgetSize } from "@mini/types";
import { api, explain } from "../../api/client";
import { WidgetView } from "../../frame/WidgetView";
import { apps as appsSignal, catalogVersion } from "../../state";
import { placeWidget, removeFromTopbar, sidebarFull, sidebarWidgets, teamTarget, topbarFull, topbarWidgets } from "../../state/widgets";
import { galleryWidgets, prerequisite, targetsFor, type GalleryWidget, type Target } from "../../state/widgetsModel";
import { useContexts } from "../common/data";
import { useLoad } from "../common/hooks";
import { shellToast } from "../common/shell";
import { AppIcon } from "../common/ui";
import { InstallFlow, type InstallTarget } from "../library/InstallFlow";
import { installSource, type RichEntry } from "../library/logic";

/** Everything the gallery can offer in this context: installed apps' widgets, switched-off apps' and the Library's. */
export function useGallery() {
  const tree = useContexts();
  const data = useLoad(async () => {
    const [listed, catalog] = await Promise.all([api.widgets().catch(() => []), api.catalog().catch(() => [] as CatalogEntry[])]);
    return { listed, catalog };
  }, [appsSignal.value, catalogVersion.value]);
  const widgets = useMemo(() => galleryWidgets(appsSignal.value ?? [], data.data?.listed ?? [], data.data?.catalog ?? []), [appsSignal.value, data.data]);
  return { widgets, loading: data.loading && !data.data, error: data.error && !data.data ? data.error : undefined, reload: data.reload, tree: tree.data };
}

const SIZE_LABEL: Record<WidgetSize, string> = { s: "Small", m: "Medium", l: "Large", xl: "Extra large" };

function Card({ w, busy, onAdd }: { w: GalleryWidget; busy: boolean; onAdd: (w: GalleryWidget, t: Target, size: WidgetSize) => void }) {
  const [size, setSize] = useState<WidgetSize>(w.defaultSize);
  const team = teamTarget.value;
  const targets = targetsFor(w, {
    teamLayout: !!team, canEditTeam: !!team?.canEdit, sidebarFull: sidebarFull.value,
    alreadyInSidebar: sidebarWidgets.value.some((x) => x.app === w.appId && x.widget === w.widget && !x.input),
    topbarFull: topbarFull.value,
    alreadyInTopbar: topbarWidgets.value.some((x) => x.app === w.appId && x.widget === w.widget && !x.input),
  });
  const inTopbar = topbarWidgets.value.find((x) => x.app === w.appId && x.widget === w.widget && !x.input);
  const pre = prerequisite(w);
  return (
    <article class="wg-card" aria-label={`${w.title}, ${w.appName}`} data-widget={w.key}>
      <div class="wg-head">
        <AppIcon icon={w.icon} appId={w.availability === "catalog" ? undefined : w.appId} name={w.appName} size={30} />
        <div style={{ minWidth: 0, flex: 1 }}><div class="tt">{w.title}</div><div class="st">{w.appName}</div></div>
        {w.availability !== "installed" && <Pill kind={w.availability === "disabled" ? "warn" : "neutral"}>{w.availability === "disabled" ? "Off" : "Not installed"}</Pill>}
      </div>
      <div class="wg-preview" aria-label="Preview">
        {w.preview ? <WidgetView data={w.preview as WidgetData} rows={3} interactive={false} /> : <span class="none">No preview.</span>}
      </div>
      {w.description && <p class="wg-desc">{w.description}</p>}
      {w.sizes.length > 1 && (
        <Select<WidgetSize> label="Size" value={size} onChange={setSize} options={w.sizes.map((s) => ({ value: s, label: SIZE_LABEL[s] }))} />
      )}
      <div class="wg-actions">
        {targets.map((t) => (
          <span key={t.target} title={t.why}>
            <Button size="sm" kind={t.target === "dashboard" && t.enabled ? "primary" : ""} disabled={!t.enabled || busy} onClick={() => onAdd(w, t.target, size)}>{t.label}</Button>
          </span>
        ))}
        {inTopbar && <Button size="sm" kind="ghost" onClick={() => removeFromTopbar(inTopbar.id)}>Remove from top bar</Button>}
      </div>
      {pre.kind !== "none" && <div class="wg-note"><Icon name="info" size={12} /> {pre.label}. Adding it does that first.</div>}
      {targets.filter((t) => !t.enabled && t.why && !(t.target === "topbar" && inTopbar)).map((t) => <div key={t.target} class="wg-note">{t.why}</div>)}
    </article>
  );
}

/** A grid of cards with the install-then-place flow. `onPlaced` fires after a widget was added (the page refreshes). */
export function GalleryGrid({ widgets, tree, toast, onPlaced, empty }: {
  widgets: GalleryWidget[]; tree: ContextsTree | undefined; toast: (t: string) => void; onPlaced?: () => void; empty?: { title: string; sub?: string };
}) {
  const [busy, setBusy] = useState(false);
  const [flow, setFlow] = useState<{ target: InstallTarget; then: () => Promise<void> } | null>(null);

  const place = async (w: GalleryWidget, t: Target, size: WidgetSize) => {
    setBusy(true);
    try {
      toast(await placeWidget({ widget: w, target: t, size }));
      onPlaced?.();
    } catch (e) { toast(explain(e)); } finally { setBusy(false); }
  };
  const add = async (w: GalleryWidget, t: Target, size: WidgetSize) => {
    const pre = prerequisite(w);
    if (pre.kind === "install" && w.catalog) {
      const e = w.catalog as RichEntry;
      setFlow({ target: { source: installSource(e), name: e.name, icon: e.icon, category: e.category }, then: () => place(w, t, size) });
    } else if (pre.kind === "enable") {
      try { await api.enable(w.appId, true); } catch (e) { toast(explain(e)); return; }
      await place(w, t, size);
    } else await place(w, t, size);
  };

  if (!widgets.length) return <Empty icon="layers" title={empty?.title ?? "No widgets here"} sub={empty?.sub} />;
  return (
    <>
      <div class="wg-grid">{widgets.map((w) => <Card key={w.key} w={w} busy={busy} onAdd={(x, t, s) => void add(x, t, s)} />)}</div>
      {flow && (
        <InstallFlow target={flow.target} tree={tree} toast={toast} onClose={() => setFlow(null)}
          onDone={() => { const then = flow.then; setFlow(null); void then(); }} />
      )}
    </>
  );
}


/** The Widgets part of an app's Library page: its widgets with previews and the add buttons. Draws nothing when the app has none. */
export function AppWidgets({ appId, tree }: { appId: string; tree: ContextsTree | undefined }) {
  const g = useGallery();
  const mine = g.widgets.filter((w) => w.appId === appId);
  if (!mine.length) return null;
  return <GalleryGrid widgets={mine} tree={tree} toast={shellToast} onPlaced={() => void g.reload()} />;
}
