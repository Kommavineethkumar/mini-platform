// Map (S3, first version): every workspace as a frame with its open views; click to switch context.
import { useMemo, useRef, useState } from "preact/hooks";
import type { Layout } from "@mini/types";
import { Button, Chip, Empty, Icon, IconButton, MenuItem, PageHead, Pill, Popover } from "@mini/kit";
import { api } from "../../api/client";
import { switchContext } from "../../state";
import { deviceWord } from "../../state/journalStore";
import { pageIcon, pageTitle } from "../../state/pages";
import { toLayout } from "../../state/layout";
import { layout as shown, newWorkspaceOpen } from "../../state/store";
import { useApps, useContexts } from "../common/data";
import { plural } from "../common/format";
import { useLoad, useSettlePicked } from "../common/hooks";
import { workspaceEdit, type WorkspaceEdit } from "../../state/workspaceEdit";
import { AppIcon, Body, ErrorState, Loading, Page } from "../common/ui";
import type { PageProps } from "../common/shell";
import { framesOf, layoutSummary, pictureOf, slotWord, tilesOf, type Frame, type ViewTile } from "./logic";
import "./map.css";

export function MapPage(props: PageProps) {
  const tree = useContexts();
  const apps = useApps();
  const frames = useMemo(() => (tree.data ? framesOf(tree.data, deviceWord()) : []), [tree.data]);
  const [sel, setSel] = useState<string | undefined>();
  const [menu, setMenu] = useState<{ x: number; y: number; id: string }>();
  const edit = (kind: WorkspaceEdit["kind"]) => () => { if (menu) workspaceEdit.value = { id: menu.id, kind }; setMenu(undefined); };
  const ids = frames.map((f) => f.id).join("|");
  const layouts = useLoad(async () => {
    const res = await Promise.allSettled(frames.map((f) => api.layout(f.id)));
    const out: Record<string, Layout | undefined> = {};
    frames.forEach((f, i) => { const r = res[i]; out[f.id] = r.status === "fulfilled" ? r.value : undefined; });
    return out;
  }, [ids, tree.data?.active.workspace]);

  const names = useMemo(() => Object.fromEntries((apps.data ?? []).map((a) => [a.id, { name: a.manifest.name, views: Object.fromEntries(a.manifest.views.map((v) => [v.id, v.title])) }])), [apps.data]);
  const current = frames.find((f) => f.id === sel) ?? frames.find((f) => f.active);
  const side = useRef<HTMLElement>(null);
  useSettlePicked(side, current?.id);
  const open = async (f: Frame, project?: string) => {
    setSel(f.id);
    if (f.active && !project) return;
    await switchContext(project ? f.projects.find((p) => p.id === project)!.context : f.context);
    props.toast(`Switched to ${f.name}`);
  };

  if (tree.loading || !tree.data) return <Page><Body><Loading /></Body></Page>;
  if (tree.error) return <Page><Body><ErrorState error={tree.error} cause={tree.cause} onRetry={tree.reload} title="Mini cannot load the map" safe="Nothing was changed. Mini was only reading your workspaces." /></Body></Page>;
  const groups = [...new Set(frames.map((f) => f.group))];
  // The open workspace is drawn as it stands now; the saved copy is a moment behind.
  const layoutOf = (f: Frame) => (f.active && shown.value.items.length ? toLayout(shown.value) : layouts.data?.[f.id]);
  const curTiles = current ? tilesOf(layoutOf(current), names, pageTitle) : [];

  return (
    <Page>
      <div class="map">
        <div class="map-board dotbg">
          <div style={{ padding: "22px var(--sp-6) var(--sp-8)", display: "flex", flexDirection: "column", gap: 22 }}>
            <PageHead icon="map" title="Map" sub="Every workspace at once. Click one to open it." />
            {frames.length === 0 ? <Empty icon="layers" title="No workspaces" sub="Create a workspace in Settings › Accounts › Workspaces." /> : groups.map((g) => (
              <div>
                <h2 class="cap" style={{ margin: "0 0 var(--sp-2)" }}>{g}</h2>
                <div class="map-frames">
                  {frames.filter((f) => f.group === g).map((f) => (
                    <WorkspaceFrame frame={f} layout={layoutOf(f)} tiles={tilesOf(layoutOf(f), names, pageTitle)} loading={layouts.loading && !layouts.data} onOpen={(p) => void open(f, p)}
                      onMenu={f.local ? (x, y) => setMenu({ x, y, id: f.id }) : undefined} />
                  ))}
                  {frames.some((f) => f.group === g && f.local) && (
                    <button type="button" class="map-new" onClick={() => { newWorkspaceOpen.value = true; }}><Icon name="plus" size={16} />New workspace</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
        {current && (
          <aside ref={side} aria-label="Selected workspace" class="map-side">
            <div>
              <h2>{current.name}</h2>
              <div class="muted">{current.group}{current.active ? " · Open now" : ""}</div>
            </div>
            <div>
              <h3 class="cap">Views</h3>
              {curTiles.length > 0 ? (
                <ul class="map-views">
                  {curTiles.map((t) => (
                    <li key={t.key}><TileIcon tile={t} size={20} /><span class="name">{t.appId === "core" ? t.title : t.app}{t.appId !== "core" && t.title && <span class="muted"> · {t.title}</span>}</span><span class="muted">{slotWord(t.slot)}</span></li>
                  ))}
                </ul>
              ) : <div class="muted">{layouts.loading && !layouts.data ? "Loading…" : layoutSummary(layoutOf(current), curTiles)}</div>}
            </div>
            {current.projects.length > 0 && (
              <div>
                <h3 class="cap">Projects</h3>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-15)" }}>{current.projects.map((p) => <Chip onClick={() => void open(current, p.id)}>{p.name}</Chip>)}</div>
              </div>
            )}
            {!current.active && <Button kind="primary" onClick={() => void open(current)}>Open workspace</Button>}
          </aside>
        )}
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} label={frames.find((f) => f.id === menu.id)?.name ?? "Workspace"} onClose={() => setMenu(undefined)}>
          <MenuItem icon="edit" onClick={edit("rename")}>Rename…</MenuItem>
          {(tree.data?.local.length ?? 0) > 1 && <MenuItem icon="trash" danger onClick={edit("remove")}>Remove…</MenuItem>}
        </Popover>
      )}
    </Page>
  );
}

/** The app's own icon; Mini's pages have the shell's. */
const TileIcon = ({ tile, size }: { tile: ViewTile; size: number }) => (tile.appId === "core" ? <Icon name={pageIcon(tile.viewId.split("/")[0])} size={size - 2} /> : <AppIcon appId={tile.appId} name={tile.app} size={size} />);

function WorkspaceFrame({ frame, layout, tiles, loading, onOpen, onMenu }: { frame: Frame; layout: Layout | undefined; tiles: ViewTile[]; loading: boolean; onOpen: (project?: string) => void; onMenu?: (x: number, y: number) => void }) {
  // The card is one button, so only its name is read: it says what the card draws, which workspace this is and what is in it.
  const inside = loading ? "" : tiles.length ? `. ${plural(tiles.length, "view")}: ${tiles.map((t) => (t.title && t.title !== t.app ? `${t.app}, ${t.title}` : t.app)).join("; ")}` : ". Empty workspace";
  const projects = frame.projects.length ? `. ${plural(frame.projects.length, "project")}: ${frame.projects.map((p) => p.name).join(", ")}` : "";
  const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
  return (
    <div class="map-card" onContextMenu={(e) => { if (!onMenu) return; e.preventDefault(); onMenu(e.clientX, e.clientY); }}>
    <button type="button" class="map-frame" aria-label={`${frame.active ? `Show ${frame.name}, open now` : `Open ${frame.name}`}${inside}${projects}`} aria-current={frame.active ? "true" : undefined} onClick={() => onOpen()}>
      <span class="map-picture">
        {loading ? null : tiles.length === 0 ? <span class="map-empty muted">Empty workspace</span>
          : pictureOf(layout, tiles).map(({ tile, x, y, w, h }) => (
            <span key={tile.key} class={`map-box ${tile.slot}`} style={{ left: pct(x), top: pct(y), width: pct(w), height: pct(h) }}>
              <span class="map-box-in"><TileIcon tile={tile} size={tile.slot === "dock" ? 16 : 24} /><span class="name">{tile.appId === "core" ? tile.title : tile.app}</span></span>
            </span>
          ))}
      </span>
      <span class="map-foot">
        <b>{frame.name}</b>
        <span class="muted">{tiles.length > 0 && plural(tiles.length, "view")}</span>
        {frame.active && <Pill kind="ok" dot>Open</Pill>}
      </span>
      {frame.projects.length > 0 && <span class="map-projects muted">{frame.projects.map((p) => p.name).join(" · ")}</span>}
    </button>
    {onMenu && <span class="map-more"><IconButton icon="more" label={`More for ${frame.name}`} haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); onMenu(r.left, r.bottom + 4); }} /></span>}
    </div>
  );
}
