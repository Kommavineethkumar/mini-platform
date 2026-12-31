import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Empty, MenuItem, Toggle, useListMotion } from "@mini/kit";
import { exportFromTool } from "../core/builderExport";
import { freeTitle } from "../core/notebook";
import { slug, type Tool } from "../core/session";
import { TOGETHER_TEMPLATES, TOOL_TEMPLATES } from "../core/samples";
import { entryOf, isViewKey, newShareId, sourceMark, type Shareable, type TeamView } from "../core/teamViews";
import { canTogether } from "../core/together";
import type { SurfaceProps } from "../services";
import { tellTeam } from "../teamDid";
import type { TeamViews } from "../teamViews";
import { ConfirmDialog } from "./ConfirmDialog";
import { ExportDialog } from "./ExportDialog";
import { useFocusAfter } from "./hooks";
import { MenuButton } from "./MenuButton";
import { useNav } from "./nav";
import { Panel } from "./Panel";
import { SharedView, SharedViews, ViewMissing, type OwnCopy } from "./SharedView";
import { ShareView } from "./ShareView";
import { TeamTogether } from "./Together";
import { dropDraft, hasDraft, ToolEditor, type ToolTeam } from "./ToolEditor";
import { useShared } from "./useShared";
import { useTeamViews } from "./useTeam";
import "./surfaces.css";

function uniqueId(base: string, taken: string[]): string {
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(id)) return id;
  }
}

export function Tools(p: SurfaceProps) {
  const { session } = p.services;
  const [tools, setTools] = useState(() => session.listTools());
  const [selectedId, setSelectedId] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState<{ tool: Tool; title: string; source: string }>();
  // What a dialog asks about, with the room it was opened over: in another team it is not the same question.
  const [sharing, setSharing] = useState<{ tool: Tool; was?: TeamView; book: TeamViews }>();
  const [stopping, setStopping] = useState<{ view: TeamView; book: TeamViews }>();
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  /** The shared view that is open to use together, by its key. */
  const [joined, setJoined] = useState<string>();
  const team = useTeamViews(p.services.team), book = team?.book;
  const focusAfter = useFocusAfter();
  // Views made in this visit carry a small New badge until Moldable is reopened.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const root = useRef<HTMLDivElement>(null);
  useNav("tools", (r) => setSelectedId(r.toolId));
  useEffect(() => {
    const sync = () => setTools(session.listTools());
    sync();
    return session.onToolsChange(sync);
  }, [session]);

  const [unsaved, setUnsaved] = useState<string[]>([]);
  useEffect(() => p.services.views?.onUnsaved(setUnsaved), [p.services.views]);

  const sharedKey = isViewKey(selectedId) ? selectedId : undefined;
  const view = book?.find(sharedKey);
  const tool = sharedKey ? undefined : tools.find((t) => t.id === selectedId) ?? tools[0];
  // Not while it waits on this device: teammates do not have it yet.
  const talk = useShared(p.services.team, view && !view.waiting ? view.key : undefined, view?.title);
  // A view that is made or deleted joins or leaves the list; one that got an error line under it makes room.
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, tools.map((t) => t.id), { layout: tools.map((t) => (!t.enabled && t.error ? 1 : 0)).join("") });
  const create = async (base: string, title: string, source: string, changes?: Tool["changes"]) => {
    const id = uniqueId(base, session.listTools().map((t) => t.id));
    await session.saveTool({ id, title, source, enabled: true, ...(changes ? { changes } : {}) });
    made(id);
  };
  const made = (id: string) => { setFresh((f) => new Set(f).add(id)); setSelectedId(id); };
  const remove = (gone: Tool) => {
    setDeleting(false);
    setSelectedId(tools[tools.indexOf(gone) + 1]?.id ?? tools[tools.indexOf(gone) - 1]?.id);
    dropDraft(session, gone.id);
    session.removeTool(gone.id);
    requestAnimationFrame(() => row()?.focus());
  };
  const row = () => root.current?.querySelector<HTMLElement>(".sf-tool-title[aria-current='true']");

  // --- what the team shares
  /** The person's own view that it was shared from, or their copy of it (also of one they shared from another device). */
  const ownOf = (v: TeamView): Tool | undefined => tools.find((t) => book?.ofMine(t.shareId)?.key === v.key) ?? tools.find((t) => t.from?.key === v.key);
  // Only what the person opened is open: not again by itself when it is shared anew, or in another team that has one of the same name.
  useEffect(() => { if (joined && book && book.status !== "loading" && !book.find(joined)) setJoined(undefined); });
  useEffect(() => setJoined(undefined), [team?.book]);
  const join = (key: string) => { setJoined(key); setSelectedId(key); };
  const isNewer = (v: TeamView, t: Tool): boolean => t.from?.key === v.key && t.from.took !== sourceMark(v.source);
  const copyState = (v: TeamView): OwnCopy | undefined => {
    const t = ownOf(v);
    return t && { newer: isNewer(v, t), edited: t.from?.took !== sourceMark(t.source) || hasDraft(session, t.id), on: t.enabled };
  };
  /** Off until the person turns it on: having a copy runs nothing. */
  const add = async (v: TeamView) => {
    const id = uniqueId(`shared-${slug(v.title)}`, session.listTools().map((t) => t.id));
    await session.saveTool({ id, title: freeTitle(session.listTools(), v.title), source: v.source, enabled: false, from: { key: v.key, took: sourceMark(v.source) } });
    focusAfter(row);
    made(id);
  };
  const update = async (v: TeamView) => {
    const t = ownOf(v);
    if (!t) return;
    dropDraft(session, t.id);
    await session.saveTool({ ...t, source: v.source, from: { key: v.key, took: sourceMark(v.source) } });
    focusAfter(row);
    setSelectedId(t.id);
  };
  const share = async (what: Shareable) => {
    if (!sharing) return;
    const { tool: t, book: to, was } = sharing, known = session.listTools().find((x) => x.id === t.id)?.shareId, id = known ?? newShareId();
    // Kept before it goes: whatever becomes of this try, the next one is of the same view.
    if (!known) session.setShareId(t.id, id);
    const key = await to.share(id, what);
    tellTeam(p.services.team, to, was ? "shared a new version" : "shared it", { key, title: what.title });
    setSharing(undefined);
  };
  const clearValue = async (v: TeamView) => {
    // One that an older Moldable shared again has lost its mark, but not what people put in it.
    if (!v.together && !canTogether(v.source)) return;
    const value = await p.services.team?.openValue(v.key).catch(() => { throw new Error("What people put in this view could not be opened, so it is still shared. Check your connection, then try again."); });
    try { if (value?.size || value?.status !== "live") await value?.clear(); } finally { value?.close(); }
  };
  const stop = () => {
    if (!stopping) return;
    const { view: v, book: from } = stopping, back = ownOf(v)?.id;
    setStopping(undefined);
    setProblem("");
    focusAfter(row);
    // What people put in it goes first: once the view is gone nobody could find it, or take it away.
    clearValue(v).then(() => from.stop(v.key)).then(() => setSelectedId((now) => (now === v.key ? back : now)), (e: Error) => setProblem(e.message));
  };
  const teamOf = (t: Tool): ToolTeam | undefined => {
    if (!team || !book) return undefined;
    const mine = book.ofMine(t.shareId), theirs = book.find(t.from?.key), can = book.canWrite;
    const now = entryOf({ title: t.title, about: "", source: t.source }, "");
    const changed = mine && (mine.source !== now.source || mine.title !== now.title);
    const both = [mine, theirs].find((v) => v?.together && !v.waiting);
    const open = both && session.togetherOf(t.id) && <Button size="sm" onClick={() => join(both.key)}>Open together</Button>;
    const ask = () => setSharing({ tool: t, was: mine, book });
    const line = theirs && isNewer(theirs, t) ? <>{theirs.by} shared a newer version of this view. <Button size="sm" onClick={() => { setJoined(undefined); setSelectedId(theirs.key); }}>See it</Button></>
      : mine && (mine.waiting ? "Waiting for a connection to share this." : changed ? <>Your changes are not shared with {team.name}. {can && <Button size="sm" onClick={ask}>Share the new version…</Button>}</> : <>Shared with {team.name}. Teammates can add a copy. {open}</>)
      || (both && <>{team.name} uses this view together. {open || (t.enabled ? "" : "Turn it on to use it with them.")}</>);
    return { name: team.name, line: line && <div class="sf-tool-team" role="status">{line}</div>, onShare: can && !mine ? ask : undefined, onStop: can && mine ? () => setStopping({ view: mine, book }) : undefined };
  };
  const script = view?.together && !view.waiting ? session.togetherOf(ownOf(view)?.id) : undefined, open = view && joined === view.key ? script : undefined;
  const templates = team ? [...TOOL_TEMPLATES, ...TOGETHER_TEMPLATES] : TOOL_TEMPLATES;
  // New view starts from a template. While there is no view yet the templates are the screen, so nothing hides behind a menu.
  const newView = (
    <MenuButton icon="plus" label="New view">
      {(close) => templates.map((t) => (
        <MenuItem key={t.id} sub={t.hint} onClick={() => { close(); void create(t.id, t.title, t.source); }}>{t.title}</MenuItem>
      ))}
    </MenuButton>
  );

  const start = (
    <>
      <Empty icon="puzzle" title="No views yet" sub="A view is a tab of your own in the inspector, for one kind of object. Start from one of these and change it." />
      <ul aria-label="Templates">
        {templates.map((t) => <li key={t.id}><button type="button" onClick={() => void create(t.id, t.title, t.source)}><b>{t.title}</b><span>{t.hint}</span></button></li>)}
      </ul>
    </>
  );
  const notKept = unsaved.length > 0 && (
    <Banner tone="danger" layout="bleed" role="alert" action={<Button size="sm" onClick={() => p.services.views?.again()}>Try again</Button>}>
      Your changes to {unsaved.length === 1 ? `“${unsaved[0]}”` : `${unsaved.length} views`} could not be saved on this device, and are lost when you close Moldable. Moldable goes on trying.
    </Banner>
  );
  if (!tools.length && !team && !sharedKey) return <div ref={root} class="sf sf-tool-start">{notKept}{start}</div>;

  const own = (
    <ul ref={list}>
      {tools.map((t) => (
        <li key={t.id} data-flip-key={t.id}>
          <div class="sf-tool-row">
            <Toggle on={t.enabled} label={`${t.title} is on`} onChange={(on) => void session.setToolEnabled(t.id, on)} />
            <button type="button" class="sf-tool-title" aria-current={t.id === tool?.id ? "true" : undefined} onClick={() => setSelectedId(t.id)}>{t.title}</button>
            {fresh.has(t.id) && <span class="sf-new">New</span>}
          </div>
          {!t.enabled && t.error && <p class="sf-error-text">View turned off after an error: {t.error}.</p>}
        </li>
      ))}
    </ul>
  );
  /** The first of the script's variables that this view is for. */
  const shownIn = (t: Tool): unknown => {
    const def = session.views.list().find((d) => d.id === `tool:${t.id}`);
    const values = session.variables();
    const fitKey = def ? Object.keys(values).find((k) => { try { return def.when(values[k]); } catch { return false; } }) : undefined;
    return fitKey ? values[fitKey] ?? undefined : undefined;
  };
  const exportTool = async (t: Tool, title: string, source: string, withData = false) => {
    setExporting(undefined);
    if (!p.services.exportToBuilder || !source.trim()) return;
    setProblem("");
    setNotice("");
    try {
      const ok = await p.services.exportToBuilder(exportFromTool({ id: t.id, title, source }, { [withData ? "sample" : "like"]: shownIn(t) }));
      if (ok) setNotice("Opened in Builder.");
      else setProblem("Builder is not installed here. Get it in the Library.");
    } catch {
      setProblem("Could not hand the view to Builder.");
    }
  };
  const said = problem || book?.problem;
  return (
    <div ref={root} class="sf sf-tools">
      <aside class="sf-tool-list" aria-label="Views">
        {newView}
        {!team ? own : (
          <>
            <section class="sf-group">
              <header class="sf-group-head"><h3>Only you</h3></header>
              {tools.length ? own : <p class="sf-muted">No views yet.</p>}
            </section>
            <SharedViews team={team} selected={sharedKey} onSelect={(id) => { setNotice(""); setSelectedId(id); }}
              about={(v) => { const c = copyState(v); return v.waiting ? "waiting for a connection" : !c ? undefined : c.newer ? "newer version" : v.mine ? undefined : "you have a copy"; }} />
          </>
        )}
      </aside>
      <Panel id={sharedKey ?? tool?.id}>
        {said && <Banner tone="danger" layout="bleed" onDismiss={() => { setProblem(""); book?.dismiss(); }}>{said}</Banner>}
        {notKept}
        {notice && <p role="status" class="sf-muted">{notice}</p>}
        {sharedKey && !view && <ViewMissing key={sharedKey} team={team} onClose={() => setSelectedId(undefined)} />}
        {view && team && (
          <SharedView key={view.key} view={view} team={team.name} copyOf={copyState} talk={talk} onAdd={(read) => void add(read)} onUpdate={(read) => void update(read)}
            onTogether={script && !open ? () => join(view.key) : undefined} onScript={() => setJoined(undefined)}
            onOpenCopy={() => setSelectedId(ownOf(view)?.id)} onStop={book && (view.mine ? book.canWrite : book.manages) ? () => setStopping({ view, book }) : undefined}>
            {open && <TeamTogether access={p.services.team} viewKey={view.key} script={open} team={team.name} title={view.title} clears={!!book && (view.mine || book.manages)} onInspect={p.inspect} />}
          </SharedView>
        )}
        {!sharedKey && !tool && <div class="sf-tool-start">{start}</div>}
        {tool && (
          <ToolEditor key={tool.id} tool={tool} session={session} inspect={p.inspect} talk={p.labs?.moldTalk === true} team={teamOf(tool)}
            onDuplicate={() => void create(`${tool.id}-copy`, `${tool.title} copy`, tool.source, tool.changes)}
            onExportToBuilder={p.services.exportToBuilder ? (title, source) => { if (shownIn(tool) === undefined) void exportTool(tool, title, source); else setExporting({ tool, title, source }); } : undefined}
            onDelete={() => setDeleting(true)} />
        )}
      </Panel>
      {exporting && <ExportDialog what="view" onExport={(withData) => void exportTool(exporting.tool, exporting.title, exporting.source, withData)} onClose={() => setExporting(undefined)} />}
      {deleting && tool && <ConfirmDialog title="Delete this view?" message={`"${tool.title}" will no longer appear as a tab.${team && book?.ofMine(tool.shareId) ? ` It stays shared with ${team.name} until you stop sharing it.` : ""}`} confirm="Delete view" onConfirm={() => remove(tool)} onCancel={() => setDeleting(false)} />}
      {sharing && team && sharing.book === book && <ShareView tool={sharing.tool} book={book} team={team.name} was={sharing.was} unsaved={hasDraft(session, sharing.tool.id)} onShare={share} onClose={() => setSharing(undefined)} />}
      {stopping && team && stopping.book === book && <ConfirmDialog title="Stop sharing this view?" message={`“${stopping.view.title}” leaves the list for everyone in ${team.name}. Copies people added stay with them.${stopping.view.together ? " What people put in it is cleared." : ""}`} confirm="Stop sharing" onConfirm={stop} onCancel={() => setStopping(undefined)} />}
    </div>
  );
}
