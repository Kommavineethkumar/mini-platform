// The Widget Gallery's cards and the add flow (AK8). Used by the Widget Gallery page and by the Widgets tab of an app's Library page.
// A card shows the widget's `preview` (static sample data, never fetched) and the places it can go. Adding a widget of an app that
// is not installed first installs it ("Install X to use"); nothing here runs an app action to draw a card.
import type { ComponentChildren } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Icon, MenuItem, Pill, Popover, Segmented, WG_SIZE_LABEL, WidgetCard, rovingNext, sampleNow, type WgData } from "@mini/kit";
import { widgetPreset } from "@mini/types";
import type { CatalogEntry, ContextsTree, WidgetSize } from "@mini/types";
import { api, explain } from "../../api/client";
import { WIDGET_DRAG_TYPE, draggingWidget } from "../../frame/sidebar/Widgets";
import { apps as appsSignal, catalogVersion } from "../../state";
import { placeWidget, removeFromSidebar, removeFromTopbar, sidebarFull, sidebarWidgets, teamTarget, topbarFull, topbarWidgets } from "../../state/widgets";
import { canChoose, choiceAsk } from "../../state/widgetOptions";
import { homeTakesWidgets, homeWidgetsFull, keepWidget, takeWidgetOff, widgetOnHome } from "../../state/homeWidgetsStore";
import { hasMenubarWidget, menubarChoices, menubarWidgetsFull } from "../../state/menubarPrefs";
import { SCHEDULE_APP, labById, readLab } from "../../state/labs";
import { galleryWidgets, prerequisite, targetsFor, withLabPreviews, type GalleryWidget, type Target, type TargetChoice } from "../../state/widgetsModel";
import { inPlaceLine } from "../../state/widgetsFind";
import { useContexts } from "../common/data";
import { useLoad } from "../common/hooks";
import { shellToast } from "../common/shell";
import { AppIcon } from "../common/ui";
import { InstallFlow, type InstallTarget } from "../library/InstallFlow";
import { installSource, type RichEntry } from "../library/logic";
import { askedOf } from "../library/installSteps";

/** Whether Schedule's River lab is on, which turns its Up next widget into the next two islands. Off when Schedule is not here. */
async function riverOn(): Promise<boolean> {
  const lab = labById("river");
  if (!lab || !(appsSignal.peek() ?? []).some((a) => a.id === SCHEDULE_APP)) return false;
  return readLab(lab).catch(() => false);
}

/** Everything the gallery can offer in this context: installed apps' widgets, switched-off apps' and the Library's. */
export function useGallery() {
  const tree = useContexts();
  const data = useLoad(async () => {
    const [listed, catalog, river] = await Promise.all([api.widgets().catch(() => []), api.catalog().catch(() => [] as CatalogEntry[]), riverOn()]);
    return { listed, catalog, river };
  }, [appsSignal.value, catalogVersion.value]);
  const widgets = useMemo(
    () => withLabPreviews(galleryWidgets(appsSignal.value ?? [], data.data?.listed ?? [], data.data?.catalog ?? []), { river: data.data?.river === true }),
    [appsSignal.value, data.data],
  );
  return { widgets, loading: data.loading && !data.data, error: data.error && !data.data ? data.error : undefined, cause: data.error && !data.data ? data.cause : undefined, reload: data.reload, tree: tree.data };
}

const ORDER: WidgetSize[] = ["s", "m", "l", "xl"];
const CELL = 160, ROW = 150, GAP = 14;

/**
 * The two looks the add-widget preview can show (LIB-20). Both are the one shipped preset: Glass as it draws where the Mac can
 * blur, Flat as the same preset draws opaque (Reduce transparency, Increase contrast, or no glass). The picker changes the
 * preview only: a placed widget takes Mini's look, which picks between the two.
 */
export type PreviewLook = "glass" | "flat";
export const PREVIEW_LOOKS: { value: PreviewLook; label: string }[] = [{ value: "glass", label: "Glass" }, { value: "flat", label: "Flat" }];

/** A widget's static preview in the shared card, drawn at its real size and scaled to `width` (the Dashboard catalog's look).
 *  244px fits the picture behind it in the gallery's narrowest card (300px, less its own room and the picture's). */
export function PreviewCard({ w, size, width = 244, look = "glass" }: { w: GalleryWidget; size: WidgetSize; width?: number; look?: PreviewLook }) {
  const cols = size === "s" ? 1 : size === "xl" ? 4 : 2, rows = size === "l" || size === "xl" ? 2 : 1;
  const W = cols * CELL + (cols - 1) * GAP, H = rows * ROW + (rows - 1) * GAP;
  const k = Math.min(1, width / W);
  return (
    <div class="wg-pv" data-look={look} style={{ width: `${W * k}px`, height: `${H * k}px` }}>
      <div class="wg-pv-in" style={{ width: `${W}px`, height: `${H}px`, transform: `scale(${k})` }}>
        <WidgetCard size={size} title={w.previewTitle ?? w.title} icon={<AppIcon icon={w.icon} appId={w.availability === "catalog" ? undefined : w.appId} packId={w.appId} name={w.appName} size={16} />}
          preset={widgetPreset("glass")} data={w.preview ? sampleNow(w.preview as WgData) : null} body={w.preview ? undefined : <span class="none">No preview.</span>} />
      </div>
    </div>
  );
}

function Card({ w, busy, quiet, level: Heading, onAdd }: { w: GalleryWidget; busy: boolean; quiet?: boolean; level: "h3" | "h4"; onAdd: (w: GalleryWidget, t: Target, size: WidgetSize) => void }) {
  const [size, setSize] = useState<WidgetSize>(w.defaultSize);
  const [look, setLook] = useState<PreviewLook>("glass");
  const team = teamTarget.value;
  const onHome = widgetOnHome({ app: w.appId, widget: w.widget });
  const targets = targetsFor(w, {
    teamLayout: !!team, canEditTeam: !!team?.canEdit, sidebarFull: sidebarFull.value,
    alreadyInSidebar: sidebarWidgets.value.some((x) => x.app === w.appId && x.widget === w.widget && !x.input),
    topbarFull: topbarFull.value,
    alreadyInTopbar: topbarWidgets.value.some((x) => x.app === w.appId && x.widget === w.widget && !x.input),
    menubarFull: menubarWidgetsFull(menubarChoices.value),
    alreadyInMenubar: hasMenubarWidget(menubarChoices.value, { app: w.appId, widget: w.widget }),
    home: homeTakesWidgets.value ? { already: !!onHome, full: homeWidgetsFull.value } : undefined,
  });
  const inTopbar = topbarWidgets.value.find((x) => x.app === w.appId && x.widget === w.widget && !x.input);
  const inSidebar = sidebarWidgets.value.find((x) => x.app === w.appId && x.widget === w.widget && !x.input);
  const does = inPlaceLine(w.preview);
  const pre = prerequisite(w);
  // "Already there" is said by the "In your sidebar" mark and by each place's own Remove button, not as one more place.
  const offered = targets.filter((t) => !(t.target === "sidebar" && inSidebar) && !(t.target === "topbar" && inTopbar) && !(t.target === "home" && onHome));
  // The size picker is one radio group: one tab stop (the checked size), arrow keys and Home / End move the choice.
  const sizes = ORDER.filter((s) => w.sizes.includes(s));
  const sizesRef = useRef<HTMLSpanElement>(null);
  const moveSize = (e: KeyboardEvent) => {
    const key = e.key === "ArrowDown" ? "ArrowRight" : e.key === "ArrowUp" ? "ArrowLeft" : e.key;
    const n = rovingNext(sizes.map((value) => ({ value })), size, key);
    if (!n) return;
    e.preventDefault();
    setSize(n.value);
    (sizesRef.current?.children[sizes.indexOf(n.value)] as HTMLElement | undefined)?.focus();
  };
  return (
    <article class="wg-card" aria-label={`${w.title}, ${w.appName}`} data-widget={w.key} data-rest-scope="" draggable={w.placements.includes("sidebar")}
      onDragStart={(e) => { draggingWidget.current = w; e.dataTransfer?.setData(WIDGET_DRAG_TYPE, w.key); e.dataTransfer?.setData("text/plain", w.title); if (e.dataTransfer) e.dataTransfer.effectAllowed = "copy"; }}
      onDragEnd={() => { draggingWidget.current = null; }}>
      <div class="wg-head">
        <AppIcon icon={w.icon} appId={w.availability === "catalog" ? undefined : w.appId} packId={w.appId} name={w.appName} size={30} />
        <div style={{ minWidth: 0, flex: 1 }}><Heading class="tt">{w.title}</Heading><div class="st">{w.appName}</div></div>
        {inSidebar && <Pill icon="check">In your sidebar</Pill>}
        {w.availability !== "installed" && <Pill kind={w.availability === "disabled" ? "warn" : "neutral"}>{w.availability === "disabled" ? "Off" : "Not installed"}</Pill>}
      </div>
      {/* One picture to a screen reader: the rows inside are made-up samples and would read as the person's own ("Send the weekly report?"). */}
      <div class="wg-stage" role="img" aria-label={`Preview of ${w.title} with sample content, ${WG_SIZE_LABEL[size]}, ${look === "glass" ? "glass" : "flat"}`}><PreviewCard w={w} size={size} look={look} /></div>
      {does && <p class="wg-does" title="What you can do in it without opening the app"><span class="sr-only">You can: </span>{does}</p>}
      {w.description && <p class="wg-desc">{w.description}</p>}
      <div class="wg-pick">
        {w.sizes.length > 1 && (
          <span ref={sizesRef} class="wg-sizes" role="radiogroup" aria-label={`Size of ${w.title}`} onKeyDown={moveSize}>
            {sizes.map((s, i) => (
              <button key={s} type="button" role="radio" aria-checked={size === s} aria-label={WG_SIZE_LABEL[s]} title={WG_SIZE_LABEL[s]}
                tabIndex={size === s || (!sizes.includes(size) && i === 0) ? 0 : -1} onClick={() => setSize(s)}>{s.toUpperCase()}</button>
            ))}
          </span>
        )}
        {/* A viewing choice, not an action: it rests until the card is hovered or focused (frame/quiet.css). */}
        <span data-rest="hover" title="Glass shows where your computer supports it. Flat is the same widget with Reduce transparency.">
          <Segmented<PreviewLook> label={`Preview ${w.title} as`} value={look} onChange={setLook} items={PREVIEW_LOOKS} />
        </span>
      </div>
      <div class="wg-foot">
        {pre.kind !== "none" && <div class="wg-note"><Icon name="info" size={12} /> {pre.label}</div>}
        <div class="wg-actions">
          <AddTo title={w.title} places={offered} busy={busy} quiet={quiet} onPick={(t) => onAdd(w, t, size)} />
          {inSidebar && !sidebarFull.value && canChoose({ app: w.appId, widget: w.widget }) && (
            <Button size="sm" kind="ghost" onClick={() => { choiceAsk.value = { kind: "another", app: w.appId, widget: w.widget, size: size === "s" ? "s" : "m" }; }}>Add another…</Button>)}
          {inSidebar && <Button size="sm" kind="ghost" onClick={() => removeFromSidebar(inSidebar.id)}>Remove from sidebar</Button>}
          {inTopbar && <Button size="sm" kind="ghost" onClick={() => removeFromTopbar(inTopbar.id)}>Remove from top bar</Button>}
          {onHome && <Button size="sm" kind="ghost" label={`Take ${w.title} off Home`} onClick={() => takeWidgetOff(onHome)}>Take off Home</Button>}
        </div>
      </div>
    </article>
  );
}

/**
 * One Add button. With one place to go it names that place and adds at once; with more it opens the places, and one that is full
 * says so there.
 */
function AddTo({ title, places, busy, quiet, onPick }: { title: string; places: readonly TargetChoice[]; busy: boolean; quiet?: boolean; onPick: (t: Target) => void }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const [only] = places;
  if (!only) return null;
  const kind = quiet ? "" : "primary";
  if (places.length === 1 && only.enabled) return <Button size="sm" kind={kind} disabled={busy} onClick={() => onPick(only.target)}>{only.label}</Button>;
  return (
    <>
      <Button size="sm" kind={kind} icon="plus" label={`Add ${title}`} haspopup="menu" expanded={!!at} disabled={busy}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }); }}>Add</Button>
      {at && (
        <Popover x={at.x} y={at.y} width={240} label={`Where to add ${title}`} onClose={() => setAt(undefined)}>
          {places.map((t) => <MenuItem key={t.target} disabled={!t.enabled} sub={t.enabled ? undefined : t.why} onClick={() => { setAt(undefined); onPick(t.target); }}>{t.label}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

/** A grid of cards with the install-then-place flow. `onPlaced` fires after a widget was added (the page refreshes). */
export function GalleryGrid({ widgets, tree, toast, onPlaced, empty, quiet, level = "h3" }: {
  /** The page around the cards has its own main button (an app's details: Install, Open), so the cards' buttons stay plain. */
  quiet?: boolean;
  widgets: GalleryWidget[]; tree: ContextsTree | undefined; toast: (t: string, action?: undefined, tone?: "error") => void; onPlaced?: () => void; empty?: { title: string; sub?: string; action?: ComponentChildren };
  /** The heading level of each card's title: under the page's h2, or under a caption (h3) in an app's Library page. */
  level?: "h3" | "h4";
}) {
  const [busy, setBusy] = useState(false);
  const [flow, setFlow] = useState<{ target: InstallTarget; then: () => Promise<void> } | null>(null);

  const place = async (w: GalleryWidget, t: Target, size: WidgetSize) => {
    setBusy(true);
    try {
      // Home says it itself, with Undo.
      if (t === "home") keepWidget({ app: w.appId, widget: w.widget }, w.title);
      else toast(await placeWidget({ widget: w, target: t, size }));
      onPlaced?.();
    } catch (e) { toast(explain(e), undefined, "error"); } finally { setBusy(false); }
  };
  const add = async (w: GalleryWidget, t: Target, size: WidgetSize) => {
    const pre = prerequisite(w);
    if (pre.kind === "install" && w.catalog) {
      const e = w.catalog as RichEntry;
      setFlow({ target: { source: installSource(e), name: e.name, icon: e.icon, category: e.category, version: e.version, asks: askedOf(e) }, then: () => place(w, t, size) });
    } else if (pre.kind === "enable") {
      try { await api.enable(w.appId, true); } catch (e) { toast(explain(e), undefined, "error"); return; }
      await place(w, t, size);
    } else await place(w, t, size);
  };

  if (!widgets.length) return <Empty icon="layers" title={empty?.title ?? "No widgets here"} sub={empty?.sub} action={empty?.action} />;
  return (
    <>
      <div class="wg-grid">{widgets.map((w) => <Card key={w.key} w={w} busy={busy} quiet={quiet} level={level} onAdd={(x, t, s) => void add(x, t, s)} />)}</div>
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
  return <GalleryGrid quiet level="h4" widgets={mine} tree={tree} toast={shellToast} onPlaced={() => void g.reload()} />;
}
