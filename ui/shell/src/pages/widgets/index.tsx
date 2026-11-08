// Widget Gallery (AK8): every widget of the installed apps, plus the widgets of Library apps that are not installed yet, each with a
// preview. A person adds one to the sidebar, to the Dashboard or (an administrator) to the organisation's team layout.
import { useMemo, useState } from "preact/hooks";
import { Field, PageHead, Segmented } from "@mini/kit";
import type { WidgetPlacement } from "@mini/types";
import { Body, ErrorState, Loading, Page } from "../common/ui";
import type { PageProps } from "../common/shell";
import { filterGallery } from "../../state/widgetsModel";
import { GalleryGrid, useGallery } from "./Gallery";
import { SuggestedShelf } from "./Suggested";

type Where = "all" | WidgetPlacement;

export function WidgetsPage(props: PageProps) {
  const g = useGallery();
  const [q, setQ] = useState("");
  const [where, setWhere] = useState<Where>("all");
  const shown = useMemo(() => filterGallery(g.widgets, q, where), [g.widgets, q, where]);
  return (
    <Page>
      <Body max={1180}>
        <PageHead icon="layers" title="Widget gallery" sub="Small, live views from your apps. Add them to the top bar, the sidebar or the Dashboard." />
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <Segmented<Where> label="Where a widget can go" value={where} onChange={setWhere} items={[
            { value: "all", label: "All" }, { value: "topbar", label: "Top bar" }, { value: "sidebar", label: "Sidebar" }, { value: "dashboard", label: "Dashboard" },
          ]} />
          <span style={{ flex: 1 }} />
          <Field width={240} icon="search" value={q} onInput={setQ} placeholder="Search widgets" />
        </div>
        <SuggestedShelf />
        {g.error ? <ErrorState error={g.error} onRetry={g.reload} title="Mini cannot load the gallery" />
          : g.loading ? <Loading rows={4} />
          : <GalleryGrid widgets={shown} tree={g.tree} toast={props.toast} onPlaced={() => void g.reload()}
              empty={{ title: q || where !== "all" ? "No widgets match" : "No widgets yet", sub: q || where !== "all" ? "Try another search." : "Apps that offer widgets show up here, installed or not." }} />}
      </Body>
    </Page>
  );
}
