// Widget Gallery (AK8): every widget of the installed apps, plus the widgets of Library apps that are not installed yet, each with a
// preview. A person adds one to the sidebar, to the Dashboard or (an administrator) to the organisation's team layout.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, EmptyPanel, Field, PageHead, Segmented } from "@mini/kit";
import { normalizeWidgetStyle, type WidgetStyleMode } from "@mini/types";
import type { WidgetPlacement } from "@mini/types";
import { appById } from "../../state/store";
import { Body, ErrorState, Loading, Page } from "../common/ui";
import type { PageProps } from "../common/shell";
import { useRowMotion, useSettleSm } from "../common/hooks";
import { filterGallery, SIDEBAR_WIDGETS_MAX, TRAY, type GalleryWidget } from "../../state/widgetsModel";
import { removeFromSidebar, sidebarWidgets, styleInSidebar } from "../../state/widgets";
import { wireMenubarPrefs } from "../../state/menubarPrefs";
import { isKept, keepOffered, keepToggle } from "../../state/keptWidgets";
import { canChoose, openChoices, titleWithChoice } from "../../state/widgetOptions";
import { SaidWhenSettled } from "../common/said";
import { PreviewCard } from "./Gallery";
import { GalleryGrid, useGallery } from "./Gallery";
import { SuggestedShelf } from "./Suggested";
import { WidgetSets } from "./Sets";
import { KeepButton, MySetsList } from "./MySets";
import { setsFound } from "../../state/widgetSets";

type Where = "all" | WidgetPlacement;
const PLACES: { value: Where; label: string }[] = [
  { value: "all", label: "All" }, { value: "sidebar", label: "Sidebar" }, { value: "dashboard", label: "Dashboard" }, { value: "topbar", label: "Top bar" },
  { value: "menubar", label: TRAY.charAt(0).toUpperCase() + TRAY.slice(1) },
];
/** System use, which Mini puts in a sidebar nobody has changed (state/widgets.ts): it is not a choice the person made. */
const MINIS_OWN = "sysmon-summary";

export function WidgetsPage(props: PageProps) {
  const g = useGallery();
  useEffect(wireMenubarPrefs, []); // "Add to menu bar" adds to what is there, in a browser too
  const [q, setQ] = useState("");
  const [where, setWhere] = useState<Where>("all");
  // Only the widgets a person can do something in: tick, press or type, without opening the app.
  const [acts, setActs] = useState(false);
  const shown = useMemo(() => filterGallery(g.widgets, q, where, acts), [g.widgets, q, where, acts]);
  const finding = q.trim() !== "" || where !== "all" || acts;
  const nothing = finding && !shown.length;
  // What the search finds when the place and the "With buttons" filter are left out of it: an empty result says so.
  const elsewhere = useMemo(() => (nothing ? filterGallery(g.widgets, q).length : 0), [g.widgets, q, nothing]);
  // "Plan my day" names a set and no widget: the set is the answer, so there is no "No widgets match" under it.
  const setHits = useMemo(() => (q.trim() && (where === "all" || where === "sidebar") && !acts ? setsFound(g.widgets, q) : 0), [g.widgets, q, where, acts]);
  // A place no widget goes to is not offered.
  const places = PLACES.filter(({ value }) => value === "all" || value === where || !g.widgets.length || g.widgets.some((w) => w.placements.includes(value)));
  // Nobody has chosen a widget here yet: the sets come first. Asked once, so adding one does not move the page under the pointer.
  const [first] = useState(() => !sidebarWidgets.peek().some((w) => w.id !== MINIS_OWN));
  // Another place picked (All, Top bar, Sidebar, Dashboard) settles the gallery into place; typing in the search does not move it.
  const grid = useRef<HTMLDivElement>(null);
  useSettleSm(grid, where);
  const ready = !g.error && !g.loading;
  const sets = ready && (where === "all" || where === "sidebar") && !acts
    ? <WidgetSets widgets={g.widgets} tree={g.tree} toast={props.toast} onPlaced={() => void g.reload()} q={q} /> : null;
  const clear = () => { setQ(""); setWhere("all"); setActs(false); };
  return (
    <Page>
      <Body max={1180}>
        <PageHead icon="layers" title="Widget gallery" sub="Small, live views from your apps. Add them to the top bar, the sidebar or the Dashboard." />
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-3)", flexWrap: "wrap" }}>
          <Segmented<Where> label="Where a widget can go" value={where} onChange={setWhere} items={places} />
          <Chip pressed={acts} onClick={() => setActs(!acts)} title="Widgets you can tick, press or type in without opening the app">With buttons</Chip>
          <span style={{ flex: 1 }} />
          <Field width={240} icon="search" value={q} onInput={setQ} placeholder="Search widgets" />
        </div>
        <SaidWhenSettled text={finding && !g.loading ? (shown.length ? `${shown.length} ${shown.length === 1 ? "widget matches" : "widgets match"}` : setHits ? `${setHits} ${setHits === 1 ? "set matches" : "sets match"}` : "No widgets match") : ""} />
        {/* Looking for something puts what was found first: the shelves come back when the search is cleared. */}
        {(first || q.trim() !== "") && sets}
        {!finding && <SidebarShelf widgets={g.widgets} />}
        {!first && !q.trim() && sets}
        {!finding && <SuggestedShelf />}
        {g.error ? <ErrorState error={g.error} cause={g.cause} onRetry={g.reload} title="Mini cannot load the gallery" safe="Your widgets were not changed." />
          : g.loading ? <Loading rows={4} />
          : nothing && setHits ? null
          : <div ref={grid}>{!nothing && <h2 class="wg-all-h">{finding ? "Found" : "All widgets"}</h2>}<GalleryGrid quiet widgets={shown} tree={g.tree} toast={props.toast} onPlaced={() => void g.reload()}
              empty={finding
                ? { title: "No widgets match", sub: elsewhere ? `${elsewhere} ${elsewhere === 1 ? "widget matches" : "widgets match"} without the filters.` : "Try another word, like calendar or tasks.",
                    action: elsewhere ? <Button size="sm" onClick={() => { setWhere("all"); setActs(false); }}>Search all widgets</Button> : <Button size="sm" onClick={clear}>Show all widgets</Button> }
                : { title: "No widgets yet", sub: "Apps that offer widgets show up here, installed or not." }} /></div>}
      </Body>
    </Page>
  );
}

/** The widgets in the sidebar, with the per-widget theme (Auto follows Mini, Light and Dark pin that one widget) and Remove. */
function SidebarShelf({ widgets }: { widgets: GalleryWidget[] }) {
  const list = sidebarWidgets.value;
  // A widget added below settles into the shelf, and one removed leaves it.
  const shelf = useRef<HTMLDivElement>(null);
  useRowMotion(shelf, list.map((w) => w.id));
  return (
    <section class="wg-side" aria-label="In your sidebar">
      <div class="wg-side-h"><h2>In your sidebar</h2><span class="muted num">{list.length} of {SIDEBAR_WIDGETS_MAX}</span><KeepButton /></div>
      {!list.length ? <EmptyPanel size="compact" icon={null} title="Nothing yet." body="Add a widget below, or drag a card onto the sidebar." /> : (
        <div class="wg-side-list" ref={shelf}>
          {list.map((w) => {
            const g = widgets.find((x) => x.appId === w.app && x.widget === w.widget);
            const style = normalizeWidgetStyle(w.style);
            // Until the gallery has loaded, the app itself says what the widget and it are called; an id is never a label.
            const app = appById.value.get(w.app)?.manifest;
            const title = titleWithChoice(w, g?.title ?? app?.widgets?.find((x) => x.id === w.widget)?.title ?? w.widget);
            return (
              // The theme and Remove rest until the row is hovered or focused (frame/quiet.css); they stay in the tab order.
              <div class="wg-side-i" key={w.id} data-flip-key={w.id} data-widget={`${w.app}/${w.widget}`} data-rest-scope="">
                {g && <div class="wg-side-pv"><PreviewCard w={g} size="s" width={96} /></div>}
                <div class="wg-side-tx"><b>{title}</b><span class="muted">{g?.appName ?? app?.name ?? w.app}</span>
                  {/* Under the names, beside the picture, so the row is no higher for it. */}
                  {keepOffered.value && <span data-rest="hover" class="wg-side-ch"><Button size="sm" kind="ghost" onClick={() => keepToggle(w)} label={isKept(w) ? `Take ${title} off the screen` : `Keep ${title} on screen`}>{isKept(w) ? "Take off the screen" : "Keep on screen"}</Button></span>}
                  {canChoose(w) && <span data-rest="hover" class="wg-side-ch"><Button size="sm" kind="ghost" onClick={() => openChoices("sidebar", w.id)} label={`Choose what ${title} shows`}>Choose what it shows…</Button></span>}
                </div>
                <span data-rest="hover">
                  <Segmented<WidgetStyleMode> label={`Theme of ${title}`} value={style.mode} onChange={(m) => styleInSidebar(w.id, { mode: m })}
                    items={[{ value: "auto", label: "Auto" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
                </span>
                <span data-rest="hover">
                  <Button size="sm" kind="ghost" onClick={() => removeFromSidebar(w.id)} label={`Remove ${title} from the sidebar`}>Remove</Button>
                </span>
              </div>
            );
          })}
        </div>
      )}
      <MySetsList widgets={widgets} />
    </section>
  );
}
