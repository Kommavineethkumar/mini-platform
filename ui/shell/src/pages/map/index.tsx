// Map (S3, first version): every workspace as a frame with its open views; click to switch context.
import { useMemo } from "preact/hooks";
import type { Layout } from "@mini/types";
import { Button, Chip, Empty, Icon, PageHead, Pill, Stat, textPx } from "@mini/kit";
import { api } from "../../api/client";
import { switchContext } from "../../state";
import { deviceWord } from "../../state/journalStore";
import { pageTitle } from "../../state/pages";
import { useApps, useContexts } from "../common/data";
import { plural } from "../common/format";
import { useLoad } from "../common/hooks";
import { Body, ErrorState, Loading, Page } from "../common/ui";
import type { PageProps } from "../common/shell";
import { useState } from "preact/hooks";
import { framesOf, layoutSummary, slotWord, tilesOf, type Frame } from "./logic";
import "./map.css";

export function MapPage(props: PageProps) {
  const tree = useContexts();
  const apps = useApps();
  const frames = useMemo(() => (tree.data ? framesOf(tree.data, deviceWord()) : []), [tree.data]);
  const [sel, setSel] = useState<string | undefined>();
  const ids = frames.map((f) => f.id).join("|");
  const layouts = useLoad(async () => {
    const res = await Promise.allSettled(frames.map((f) => api.layout(f.id)));
    const out: Record<string, Layout | undefined> = {};
    frames.forEach((f, i) => { const r = res[i]!; out[f.id] = r.status === "fulfilled" ? r.value : undefined; });
    return out;
  }, [ids, tree.data?.active.workspace]);

  const names = useMemo(() => Object.fromEntries((apps.data ?? []).map((a) => [a.id, { name: a.manifest.name, views: Object.fromEntries(a.manifest.views.map((v) => [v.id, v.title])) }])), [apps.data]);
  const current = frames.find((f) => f.id === sel) ?? frames.find((f) => f.active);
  const open = async (f: Frame, project?: string) => {
    setSel(f.id);
    if (f.active && !project) return;
    await switchContext(project ? f.projects.find((p) => p.id === project)!.context : f.context);
    props.toast(`Switched to ${f.name}`);
  };

  if (tree.loading || !tree.data) return <Page><Body><Loading /></Body></Page>;
  if (tree.error) return <Page><Body><ErrorState error={tree.error} cause={tree.cause} onRetry={tree.reload} title="Mini cannot load the map" safe="Nothing was changed. Mini was only reading your workspaces." /></Body></Page>;
  const groups = [...new Set(frames.map((f) => f.group))];
  const curTiles = current ? tilesOf(layouts.data?.[current.id], names, pageTitle) : [];

  return (
    <Page>
      <div class="map-fit"><div class="map-split">
        <div style={{ flex: 1, minWidth: 0, overflow: "auto" }} class="dotbg">
          <div style={{ padding: "22px var(--sp-6) var(--sp-8)", display: "flex", flexDirection: "column", gap: 22 }}>
            <PageHead icon="map" title="Map" sub="Every workspace at once. Click one to open it." />
            {frames.length === 0 ? <Empty icon="layers" title="No workspaces" sub="Create a workspace in Settings, Workspaces." /> : groups.map((g) => (
              <div>
                <h2 class="cap" style={{ margin: "0 0 var(--sp-2)" }}>{g}</h2>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-4)", alignItems: "flex-start" }}>
                  {frames.filter((f) => f.group === g).map((f) => {
                    const tiles = tilesOf(layouts.data?.[f.id], names, pageTitle);
                    return <WorkspaceFrame frame={f} tiles={tiles} loading={layouts.loading && !layouts.data} selected={current?.id === f.id} onOpen={(p) => void open(f, p)} />;
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
        {current && (
          <aside aria-label="Selected workspace" class="map-side" style={{ padding: "var(--sp-5) 18px", display: "flex", flexDirection: "column", gap: "var(--sp-4)", overflow: "auto", background: "var(--ground)" }}>
            <div>
              <div class="cap">Selected workspace</div>
              <h2 style={{ fontSize: "var(--fs-head)", fontWeight: 650, margin: "var(--sp-1) 0 0", overflowWrap: "anywhere" }}>{current.name}</h2>
              <div class="muted" style={{ fontSize: textPx(12.5) }}>{current.group}</div>
            </div>
            <div style={{ display: "flex", gap: 22 }}>
              <Stat size={26} n={curTiles.length} label={curTiles.length === 1 ? "view" : "views"} />
              <Stat size={26} n={curTiles.filter((t) => t.slot === "pane").length} label={curTiles.filter((t) => t.slot === "pane").length === 1 ? "pane" : "panes"} />
              <Stat size={26} n={current.projects.length} label={current.projects.length === 1 ? "project" : "projects"} />
            </div>
            <div>
              <h3 class="cap" style={{ margin: "0 0 var(--sp-15)" }}>Layout</h3>
              <div style={{ fontSize: textPx(12.5) }}>{layouts.loading && !layouts.data ? "Loading…" : layoutSummary(layouts.data?.[current.id], curTiles)}</div>
            </div>
            {current.projects.length > 0 && (
              <div>
                <h3 class="cap" style={{ margin: "0 0 var(--sp-15)" }}>Projects</h3>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-15)" }}>{current.projects.map((p) => <Chip onClick={() => void open(current, p.id)}>{p.name}</Chip>)}</div>
              </div>
            )}
            <div style={{ flex: 1 }} />
            <Button kind="primary" disabled={current.active} onClick={() => void open(current)}>{current.active ? "Already open" : "Open workspace"}</Button>
          </aside>
        )}
      </div></div>
    </Page>
  );
}

function WorkspaceFrame({ frame, tiles, selected, loading, onOpen }: { frame: Frame; tiles: ReturnType<typeof tilesOf>; selected: boolean; loading: boolean; onOpen: (project?: string) => void }) {
  // The card is one button, so only its name is read: it says what the card draws, which workspace this is and what is in it.
  const inside = loading ? "" : tiles.length ? `. ${plural(tiles.length, "view")}: ${tiles.map((t) => (t.title && t.title !== t.app ? `${t.app}, ${t.title}` : t.app)).join("; ")}` : ". Empty workspace";
  const projects = frame.projects.length ? `. ${plural(frame.projects.length, "project")}: ${frame.projects.map((p) => p.name).join(", ")}` : "";
  return (
    <div role="button" tabIndex={0} class="map-card" aria-label={`${frame.active ? `Show ${frame.name}, open now` : `Open ${frame.name}`}${inside}${projects}`} aria-current={frame.active ? "true" : undefined}
      onClick={() => onOpen()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}
      style={{ width: 360, maxWidth: "100%", borderRadius: "var(--r-2xl)", padding: "var(--sp-3)", display: "flex", flexDirection: "column", gap: "var(--sp-25)", boxShadow: frame.active ? "0 0 0 1.5px var(--sys-accent), var(--card-shadow)" : selected ? "0 0 0 1.5px var(--hair3), var(--card-shadow)" : "var(--card-shadow)", transition: "box-shadow var(--dur-fast) var(--ease)" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--sp-2)" }}>
        <b style={{ fontWeight: 650, fontSize: textPx(13.5), minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{frame.name}</b>
        <span class="muted num" style={{ flex: "none", fontSize: "var(--fs-sm)" }}>{plural(tiles.length, "view")}</span>
        <span style={{ flex: 1 }} />
        {frame.active && <Pill kind="ok" dot>Open</Pill>}
      </div>
      {loading ? <Loading rows={2} />
        : tiles.length === 0 ? <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-35) var(--sp-1)" }}>Empty workspace</div>
        : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--sp-2)" }}>
            {tiles.map((t) => (
              <div style={{ borderRadius: 9, background: "var(--raised)", boxShadow: "var(--pill-shadow)", padding: "var(--sp-2) var(--sp-25)", minHeight: 52, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-15)", fontSize: textPx(11.5), color: "var(--muted)" }}><Icon name={t.appId.endsWith("agent") ? "agent" : t.appId.endsWith("terminal") ? "term" : t.appId.endsWith("browser") ? "globe" : "box"} size={12} /><span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.app}</span></div>
                <div style={{ fontSize: "var(--fs-sm)", fontWeight: "var(--fw-semibold)", marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.title || slotWord(t.slot)}</div>
                {t.title && <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>{slotWord(t.slot)}</div>}
              </div>
            ))}
          </div>
        )}
      {frame.projects.length > 0 && <div class="muted" style={{ fontSize: textPx(11.5) }}>{frame.projects.map((p) => p.name).join(" · ")}</div>}
    </div>
  );
}
