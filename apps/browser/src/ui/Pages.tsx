// In-app sections: start page, history, bookmarks manager.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Badge, Button, Empty, Field, Icon, IconButton, PageHead, Pill, Segmented, Select } from "@mini/kit";
import { groupByDay, searchHistory } from "../core/history";
import { hostOf } from "../core/url";
import { allHistory, bm, bookmarks, clearHistory, history, loadHostHistory, mutateBookmarks, uid } from "../state";
import { SiteTile } from "./common";

export function StartPage({ onOpen, privateTab }: { onOpen(url: string): void; privateTab: boolean }) {
  const quick = bookmarks.value.items.slice(0, 8);
  const recent = useMemo(() => {
    const seen = new Set<string>(); const out = [];
    for (let i = history.value.length - 1; i >= 0 && out.length < 6; i--) { const h = history.value[i]!; const k = hostOf(h.url); if (seen.has(k)) continue; seen.add(k); out.push(h); }
    return out;
  }, [history.value]);
  return (
    <div class="int"><div class="int-in">
      <PageHead icon={privateTab ? "eyeoff" : "globe"} title={privateTab ? "Private tab" : "New tab"} sub={privateTab ? "Pages you open here aren't saved to history, and cookies are cleared when the tab closes. They never reach the agent." : "Search or type an address above."} />
      {quick.length > 0 && (
        <section aria-label="Bookmarks"><div class="cap" style={{ marginBottom: 8 }}>Bookmarks</div>
          <div class="qgrid">{quick.map((b) => <button type="button" class="qtile" onClick={() => onOpen(b.url)} title={b.url}><SiteTile url={b.url} title={b.title} size={28} /><span class="n">{b.title}</span></button>)}</div>
        </section>
      )}
      {!privateTab && recent.length > 0 && (
        <section aria-label="Recently visited"><div class="cap" style={{ marginBottom: 8 }}>Recently visited</div>
          <div class="qgrid">{recent.map((h) => <button type="button" class="qtile" onClick={() => onOpen(h.url)} title={h.url}><SiteTile url={h.url} title={h.title} size={28} /><span class="n">{h.title || hostOf(h.url)}</span></button>)}</div>
        </section>
      )}
      {!quick.length && (privateTab || !recent.length) && <Empty icon="globe" title="Nothing here yet" sub="Bookmark a page with the star and it will show up here." />}
    </div></div>
  );
}

/** The marker on an agent visit: "Agent", and the run's name when the host has one. */
export const agentMarker = (h: { runName?: string }) => (h.runName ? `Agent · ${h.runName.length > 40 ? h.runName.slice(0, 39) + "…" : h.runName}` : "Agent");

export function HistoryPage({ onOpen }: { onOpen(url: string): void }) {
  const [q, setQ] = useState("");
  const [by, setBy] = useState<"all" | "you" | "agent">("all");
  const [confirm, setConfirm] = useState(false);
  // The host keeps who opened each page (and for the agent, which run): read it again whenever the page is opened.
  useEffect(() => { void loadHostHistory(); }, []);
  const rows = useMemo(() => searchHistory(allHistory.value, q, 400, by === "all" ? undefined : by), [allHistory.value, q, by]);
  const groups = useMemo(() => groupByDay(rows), [rows]);
  const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  return (
    <div class="int"><div class="int-in">
      <PageHead icon="history" title="History" sub={`mini://history · ${allHistory.value.length.toLocaleString()} pages`}
        right={confirm ? <span style={{ display: "flex", gap: 6, alignItems: "center" }}><span class="muted">Delete all history?</span><Button size="sm" kind="danger" onClick={() => { void clearHistory(); setConfirm(false); }}>Delete</Button><Button size="sm" onClick={() => setConfirm(false)}>Cancel</Button></span> : <Button size="sm" icon="trash" onClick={() => setConfirm(true)} disabled={!allHistory.value.length}>Clear history</Button>} />
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <div style={{ flex: 1, maxWidth: 320 }}><Field icon="search" value={q} onInput={setQ} placeholder="Search history" /></div>
        <Segmented label="Who opened it" value={by} onChange={setBy} items={[{ value: "all", label: "All" }, { value: "you", label: "You" }, { value: "agent", label: "Agent" }]} />
      </div>
      {!rows.length && <Empty icon="history" title={q || by !== "all" ? "No matching pages" : "No history yet"} sub={q ? "Try fewer words." : "Pages you visit are listed here. Private tabs never appear."} />}
      {groups.map((g) => (
        <section key={g.label} aria-label={g.label}>
          <div class="cap" style={{ margin: "6px 0" }}>{g.label}</div>
          {g.entries.map((h) => (
            <div class="hist-row" key={h.id ?? h.url + h.visitedAt}>
              <span class="time num">{time(h.visitedAt)}</span>
              <SiteTile url={h.url} title={h.title} />
              <button type="button" class="lnk" onClick={() => onOpen(h.url)} title={h.url}><span class="ti">{h.title || hostOf(h.url)}</span><span class="ho">{hostOf(h.url)}</span></button>
              {h.by === "agent" && <Pill kind="agent"><span title={h.run ? `Run ${h.run}` : undefined}>{agentMarker(h)}</span></Pill>}
              <IconButton icon="x" label={`Remove ${h.title || h.url} from history`} size={13} onClick={() => void clearHistory((x) => x.url === h.url && x.visitedAt === h.visitedAt)} />
            </div>
          ))}
        </section>
      ))}
    </div></div>
  );
}

export function BookmarksPage({ onOpen }: { onOpen(url: string): void }) {
  const [folder, setFolder] = useState<string | "all" | "none">("all");
  const [name, setName] = useState("");
  const b = bookmarks.value;
  const items = b.items.filter((x) => folder === "all" || (folder === "none" ? !x.folder : x.folder === folder));
  const nav = (id: string | "all" | "none", label: string, count: number) => (
    <button type="button" class="row" aria-current={folder === id ? "page" : undefined} onClick={() => setFolder(id)} style={{ border: 0, textAlign: "left", width: "100%", background: folder === id ? "var(--sel)" : "transparent", fontWeight: folder === id ? 600 : 400 }}>
      <Icon name={id === "all" ? "bookmark" : "folder"} size={14} /><span class="t">{label}</span><span class="muted" style={{ fontSize: 11.5 }}>{count}</span>
    </button>
  );
  const addFolder = () => { if (!name.trim()) return; const n = name; setName(""); void mutateBookmarks((s) => bm.addFolder(s, uid("f"), n)); };
  return (
    <div class="int"><div class="int-in" style={{ maxWidth: 960 }}>
      <PageHead icon="bookmark" title="Bookmarks" count={b.items.length} sub="mini://bookmarks" />
      <div style={{ display: "flex", gap: 24, alignItems: "flex-start" }}>
        <nav aria-label="Folders" style={{ width: 200, flex: "none", display: "flex", flexDirection: "column", gap: 2 }}>
          {nav("all", "All bookmarks", b.items.length)}
          {nav("none", "Unfiled", b.items.filter((x) => !x.folder).length)}
          {b.folders.map((f) => (
            <div style={{ display: "flex", alignItems: "center" }} key={f.id}>
              <div style={{ flex: 1, minWidth: 0 }}>{nav(f.id, f.name, b.items.filter((x) => x.folder === f.id).length)}</div>
              <IconButton icon="trash" label={`Delete folder ${f.name}`} size={13} onClick={() => { if (folder === f.id) setFolder("all"); void mutateBookmarks((s) => bm.removeFolder(s, f.id)); }} />
            </div>
          ))}
          <div style={{ marginTop: 8 }}><Field value={name} onInput={setName} placeholder="New folder" onEnter={addFolder} trailing={<IconButton icon="plus" label="Add folder" onClick={addFolder} />} /></div>
        </nav>
        <div style={{ flex: 1, minWidth: 0 }}>
          {!items.length && <Empty icon="bookmark" title="No bookmarks here" sub="Use the star in the address bar to bookmark the page you're on." />}
          {items.map((x) => (
            <div class="hist-row" key={x.id}>
              <SiteTile url={x.url} title={x.title} />
              <button type="button" class="lnk" onClick={() => onOpen(x.url)} title={x.url}><span class="ti">{x.title}</span><span class="ho">{hostOf(x.url)}</span></button>
              {b.folders.length > 0 && (
                <div style={{ width: 130 }}><Select value={x.folder ?? ""} onChange={(v) => void mutateBookmarks((s) => bm.move(s, x.id, v || null))} options={[{ value: "", label: "Unfiled" }, ...b.folders.map((f) => ({ value: f.id, label: f.name }))]} /></div>
              )}
              <IconButton icon="trash" label={`Remove bookmark ${x.title}`} size={13} onClick={() => void mutateBookmarks((s) => bm.remove(s, x.id))} />
            </div>
          ))}
        </div>
      </div>
    </div></div>
  );
}

void Badge;
