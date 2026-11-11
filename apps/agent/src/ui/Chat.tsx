// A1 · Agent chat (full page / pane): conversation list, thread, composer.
import { Button, Empty, Icon, IconButton, Skeleton, Tile, ago } from "@mini/kit";
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ConversationSummary } from "../core/types";
import { readSettings } from "../core/settings";
import type { Controller, DeletePreview, UiState } from "./controller";
import { MemorySheet } from "./MemorySheet";
import { Composer, NoModels, RunBody, StatusPill, attIcon, openRun, openView, useCtl } from "./parts";
import { Tasks } from "./Tasks";

function useWide(min: number) {
  const [wide, setWide] = useState(() => window.innerWidth >= min);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= min);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [min]);
  return wide;
}

/** Keep the thread pinned to the bottom while new content streams in, unless the person scrolled up. */
function useStickToBottom(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = () => (pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    el.addEventListener("scroll", on);
    return () => el.removeEventListener("scroll", on);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [dep]);
  return ref;
}

const LIST_STATUS: Record<string, [string, string]> = { waiting: ["Needs you", "needs"], running: ["Working", "working"], done: ["Done", ""], stopped: ["Stopped", ""], error: ["Failed", ""] };

type RowMenuState = { id: string; kind: "menu" | "project" | "delete" } | undefined;

function RowMenu({ c, s, cv, kind, onKind, onClose, running, anchor }: { c: Controller; s: UiState; cv: ConversationSummary; kind: "menu" | "project" | "delete"; onKind: (k: "menu" | "project" | "delete") => void; onClose: () => void; running: boolean; anchor: HTMLDivElement | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<DeletePreview | undefined>();
  const [forgetMemory, setForgetMemory] = useState(readSettings(c.mini.settings).memoryConfig.forgetWithChat);
  const [deleteFiles, setDeleteFiles] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor) return;
    const a = anchor.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(window.innerWidth - box.width - 4, a.right - box.width))}px`;
    el.style.top = `${Math.max(4, Math.min(window.innerHeight - box.height - 4, a.bottom))}px`;
  }, [anchor, kind, preview, s.contexts]);
  useEffect(() => {
    (ref.current?.querySelector("button, input") as HTMLElement | null)?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [kind]);
  useEffect(() => {
    if (kind === "project" && s.contexts === null) void c.loadContexts();
    if (kind === "delete") void c.deletePreview(cv.id).then(setPreview).catch(() => setPreview({ learned: [], removable: [], kept: [] }));
  }, [kind]);
  const done = (fn: () => unknown) => () => {
    void fn();
    onClose();
  };
  const del = async () => {
    onClose();
    let r: Awaited<ReturnType<Controller["remove"]>>;
    try { r = await c.remove(cv.id, { forgetMemory, deleteFiles }); }
    catch (e) {
      c.mini.ui.toast(`Could not delete chat: ${e instanceof Error ? e.message : String(e)}. Retry deletion if cleanup started.`);
      return;
    }
    const bits = [r.forgotten ? `forgot ${r.forgotten} note${r.forgotten === 1 ? "" : "s"}` : "", r.filesDeleted ? `deleted ${r.filesDeleted} file${r.filesDeleted === 1 ? "" : "s"}` : "", r.filesAsked ? `${r.filesAsked} file deletion${r.filesAsked === 1 ? " needs" : "s need"} your OK in Requests` : ""].filter(Boolean);
    if (bits.length) {
      try {
        c.mini.ui.toast(`Chat deleted: ${bits.join(", ")}.`);
      } catch {
        // outside the shell
      }
    }
  };
  const choices = s.contexts ?? [];
  return createPortal(
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 34 }} />
      <div ref={ref} role="menu" aria-label={`Actions for ${cv.title}`} class="rowmenu">
        {kind === "menu" && (
          <>
            <button type="button" role="menuitem" class="mrow" onClick={done(() => c.pin(cv.id, !cv.pinned))}><span class="l"><Icon name="pin" size={13} />{cv.pinned ? "Unpin" : "Pin to top"}</span></button>
            <button type="button" role="menuitem" class="mrow" onClick={() => { onClose(); c.startRename(cv.id); }}><span class="l"><Icon name="edit" size={13} />Rename</span></button>
            <button type="button" role="menuitem" class="mrow" onClick={() => onKind("project")}><span class="l"><Icon name="folder" size={13} />{cv.project ? `Project: ${cv.project}` : "Move to project…"}</span></button>
            <button type="button" role="menuitem" class="mrow" aria-checked={!cv.memoryOff} onClick={done(() => c.setMemoryOff(cv.id, !cv.memoryOff))}><span class="l"><Icon name="note" size={13} />{cv.memoryOff ? "Memory is off here: turn on" : "Don't remember in this chat"}</span></button>
            <button type="button" role="menuitem" class="mrow" onClick={done(() => c.archive(cv.id, !cv.archived))}><span class="l"><Icon name="box" size={13} />{cv.archived ? "Unarchive" : "Archive"}</span></button>
            <button type="button" role="menuitem" class="mrow danger" onClick={() => onKind("delete")}><span class="l"><Icon name="trash" size={13} />Delete…</span></button>
          </>
        )}
        {kind === "project" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 2, padding: 6, maxHeight: 300, overflowY: "auto" }}>
            <div class="menu-head" style={{ padding: "0 2px" }}>Project</div>
            <div class="muted" style={{ fontSize: 11.5, padding: "0 2px 4px" }}>The chat's tools and memory use the project you pick.</div>
            {s.contexts === null && <div class="muted" style={{ fontSize: 12, padding: 4 }}>Projects are not available on this host.</div>}
            {choices.length === 0 && s.contexts !== null && <div class="muted" style={{ fontSize: 12, padding: 4 }}>There are no projects yet. Make one in Mini's sidebar.</div>}
            {choices.map((w) => (
              <div key={w.workspace}>
                <div class="menu-head" style={{ padding: "4px 2px 0", fontSize: 11 }}>{w.workspaceName}{w.org ? " · organization" : ""}</div>
                {w.projects.map((p) => (
                  <button key={p.id} type="button" role="menuitemradio" aria-checked={cv.projectId === p.id} class="mrow" onClick={done(() => c.setProject(cv.id, { workspace: w.workspace, project: p.id, name: p.name }))}>
                    <span class="l"><Icon name="folder" size={13} />{p.name}</span>{cv.projectId === p.id && <Icon name="check" size={12} />}
                  </button>
                ))}
              </div>
            ))}
            {cv.project && <button type="button" role="menuitem" class="mrow" onClick={done(() => c.setProject(cv.id, null))}><span class="l">No project</span></button>}
          </div>
        )}
        {kind === "delete" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: 8 }} role="alertdialog" aria-label="Delete chat">
            <div style={{ fontWeight: 650, fontSize: 13 }}>Delete this chat?</div>
            <div class="muted" style={{ fontSize: 12 }}>
              This deletes its messages, attachments, run traces, usage counts, unsent draft and finished-task records. {running ? "The run going in it stops first." : ""}
            </div>
            {preview && preview.learned.length > 0 && (
              <label class="muted" style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "flex-start" }}>
                <input type="checkbox" checked={forgetMemory} onChange={(e) => setForgetMemory((e.target as HTMLInputElement).checked)} />
                <span>Forget the {preview.learned.length} thing{preview.learned.length === 1 ? "" : "s"} only this chat taught the agent</span>
              </label>
            )}
            {preview && preview.removable.length > 0 && cv.bot && <div class="muted" style={{ fontSize: 12 }}>Bot-created files are kept; delete them separately if needed.</div>}
            {preview && preview.removable.length > 0 && !cv.bot && (
              <label class="muted" style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "flex-start" }}>
                <input type="checkbox" checked={deleteFiles} onChange={(e) => setDeleteFiles((e.target as HTMLInputElement).checked)} />
                <span>Also delete the {preview.removable.length} file{preview.removable.length === 1 ? "" : "s"} the agent made ({preview.removable.slice(0, 3).map((f) => f.title).join(", ")}{preview.removable.length > 3 ? ", …" : ""})</span>
              </label>
            )}
            {preview && preview.kept.length > 0 && <div class="muted" style={{ fontSize: 12 }}>{preview.kept.length} file{preview.kept.length === 1 ? "" : "s"} the agent wrote stay where {preview.kept.length === 1 ? "it is" : "they are"}: they replaced something or can't be removed from here.</div>}
            <div style={{ display: "flex", gap: 6 }}>
              <Button size="sm" kind="danger" onClick={() => void del()}>Delete chat</Button>
              <Button size="sm" onClick={onClose}>Cancel</Button>
            </div>
          </div>
        )}
      </div>
    </>, document.body
  );
}

function ConvRow({ c, s, cv }: { c: Controller; s: UiState; cv: ConversationSummary }) {
  const [menu, setMenu] = useState<RowMenuState>();
  const row = useRef<HTMLDivElement>(null);
  const sess = s.sessions[cv.id];
  const live = sess?.running ? (sess.waiting ? "waiting-slot" : (s.runs[sess.runId ?? ""]?.status ?? "running")) : cv.lastStatus;
  const [label, cls] = live === "waiting-slot" ? ["Queued", "working"] : LIST_STATUS[live ?? ""] ?? ["", ""];
  const current = s.conv?.id === cv.id;
  const unread = !!cv.unread && !current;
  const renaming = c.state.renaming === cv.id;
  const [name, setName] = useState(cv.title);
  useEffect(() => {
    if (renaming) setName(cv.title);
  }, [renaming]);
  const finish = (save: boolean) => {
    if (c.state.renaming !== cv.id) return;
    c.startRename(undefined);
    if (save) void c.rename(cv.id, name);
  };
  return (
    <div ref={row} class={`row${unread ? " unread" : ""}`} aria-current={current ? "page" : undefined} style={{ padding: 0, position: "relative" }} onContextMenu={(e) => { e.preventDefault(); setMenu({ id: cv.id, kind: "menu" }); }}>
      {renaming ? (
        <form style={{ flex: 1, display: "flex", padding: "0 6px" }} onSubmit={(e) => { e.preventDefault(); finish(true); }}>
          <input class="inp" aria-label="Chat name" value={name} autoFocus onInput={(e) => setName((e.target as HTMLInputElement).value)} onBlur={() => finish(true)} onKeyDown={(e) => { if (e.key === "Escape") finish(false); }} style={{ height: 24, width: "100%" }} />
        </form>
      ) : (
        <button type="button" onClick={() => void c.open(cv.id)} style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, border: 0, background: "transparent", height: 28, padding: "0 0 0 8px", textAlign: "left" }}>
          {cv.bot ? <BotAvatar name={cv.title} working={!!sess?.running && !sess.waiting && s.runs[sess.runId ?? ""]?.status !== "waiting" && !s.runs[sess.runId ?? ""]?.paused} /> : cv.pinned ? <Icon name="pin" size={12} color="var(--muted)" /> : <Icon name="agent" size={13} color="var(--agent)" />}
          <span class="t">{cv.title}</span>
          {unread && <span class="ubadge" role="img" aria-label="Unread: finished or needs you since you last looked" />}
          <span class={`status ${cls}`}>{cls ? label : ago(cv.updatedAt)}</span>
        </button>
      )}
      {!renaming && <span class="del"><IconButton icon="more" size={13} label={`Actions for chat ${cv.title}`} onClick={() => setMenu({ id: cv.id, kind: "menu" })} /></span>}
      {menu && <RowMenu c={c} s={s} cv={cv} kind={menu.kind} onKind={(kind) => setMenu({ id: cv.id, kind })} onClose={() => setMenu(undefined)} running={!!sess?.running} anchor={row.current} />}
    </div>
  );
}

function BotAvatar({ name, working = false }: { name: string; working?: boolean }) {
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "✦";
  return <span class={`bot-avatar${working ? " bot-avatar-working" : ""}`} aria-hidden="true"><span>{initial}</span></span>;
}

function NewBot({ c, close }: { c: Controller; close: () => void }) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("Assistant");
  const [instructions, setInstructions] = useState("");
  const [error, setError] = useState("");
  return <form class="bot-create" onSubmit={(e) => { e.preventDefault(); void c.createBot(name, role, instructions).then(close).catch((e) => setError(String(e))); }}>
    <div class="bot-preview"><BotAvatar name={name} /><div><b>{name.trim() || "Your bot"}</b><div class="muted">{role.trim() || "Assistant"}</div></div></div>
    <div class="muted">Give your bot a name and a role. Add instructions to guide its work.</div>
    <label>Name<input class="inp" aria-label="Bot name" value={name} maxLength={80} onInput={(e) => setName(e.currentTarget.value)} /></label>
    <label>Role<input class="inp" aria-label="Bot role" value={role} maxLength={500} onInput={(e) => setRole(e.currentTarget.value)} /></label>
    <label>Instructions<textarea class="inp" aria-label="Bot instructions" value={instructions} maxLength={20000} onInput={(e) => setInstructions(e.currentTarget.value)} /></label>
    <div class="muted">Uses Agent permissions and workspace memory. Add a schedule after creation; schedules run only while Mini is open.</div>
    {error && <div role="alert">{error}</div>}
    <div><Button type="submit" size="sm">Create bot</Button> <Button size="sm" onClick={close}>Cancel</Button></div>
  </form>;
}

function BotSettings({ c, id, role, instructions }: { c: Controller; id: string; role: string; instructions: string }) {
  const [r, setRole] = useState(role);
  const [i, setInstructions] = useState(instructions);
  const [error, setError] = useState("");
  const [claim, setClaim] = useState<unknown>();
  const [deletion, setDeletion] = useState<unknown>();
  const [confirmed, setConfirmed] = useState(false);
  const [deletionConfirmed, setDeletionConfirmed] = useState(false);
  return <details style={{ padding: "6px 14px", fontSize: 12 }}>
    <summary>Bot settings and recovery</summary>
    <label>Role <input class="inp" aria-label="Edit bot role" value={r} maxLength={500} onInput={(e) => setRole(e.currentTarget.value)} /></label>
    <label> Instructions <textarea class="inp" aria-label="Edit bot instructions" value={i} maxLength={20000} onInput={(e) => setInstructions(e.currentTarget.value)} /></label>
    <Button size="sm" onClick={() => void c.configureBot(id, r, i).then(() => setError("Saved.")).catch((e) => setError(String(e)))}>Save bot settings</Button>
    <p>Bots share Agent permissions and workspace memory. Schedules run only while Mini is open.</p>
    <Button size="sm" onClick={() => void c.botLock(id).then((x) => { setClaim(x); setConfirmed(false); setError(x ? "" : "No claim found."); }).catch((e) => setError(String(e)))}>Inspect interrupted run</Button>
    {!!claim && <div role="status"><p>Claim: {String((claim as { id?: unknown }).id ?? "unknown")}. A run may still be active, or an action may have completed without a recorded result. Stop the other run and check its effects before recovery. Recovery does not undo or repeat it.</p>
      <label><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.currentTarget.checked)} /> I verified the run is no longer active and checked its possible effects.</label>
      <Button size="sm" disabled={!confirmed} onClick={() => void c.recoverBot(id, claim).then((ok) => { setClaim(undefined); setError(ok ? "Claim cleared. You can choose what to do next." : "Claim changed; inspect it again."); }).catch((e) => setError(String(e)))}>Clear this claim</Button>
    </div>}
    <Button size="sm" onClick={() => void c.botDeletion(id).then((x) => { setDeletion(x); setDeletionConfirmed(false); setError(x ? "" : "No deletion claim found."); }).catch((e) => setError(String(e)))}>Inspect interrupted deletion</Button>
    {!!deletion && (deletion as { started?: boolean }).started && <div role="status">Deletion has started and may have removed data. Retry deleting this bot to finish cleanup; the claim cannot be cleared.</div>}
    {!!deletion && !(deletion as { started?: boolean }).started && <div role="status"><p>Verify the other deletion is no longer active before clearing its claim; this does not replay messages.</p>
      <label><input type="checkbox" checked={deletionConfirmed} onChange={(e) => setDeletionConfirmed(e.currentTarget.checked)} /> I verified the deletion is no longer active and checked its effects.</label>
      <Button size="sm" disabled={!deletionConfirmed} onClick={() => void c.recoverBotDeletion(id, deletion).then((ok) => { setDeletion(undefined); setError(ok ? "Deletion claim cleared." : "Deletion claim changed; inspect it again."); }).catch((e) => setError(String(e)))}>Clear deletion claim</Button>
    </div>}
    {error && <div role="status">{error}</div>}
  </details>;
}

export function ConvList({ c, s, onTasks, tasksOpen }: { c: Controller; s: UiState; onTasks?: () => void; tasksOpen?: boolean }) {
  const [q, setQ] = useState("");
  const [newBot, setNewBot] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [project, setProject] = useState("");
  const onSearch = (v: string) => {
    setQ(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void c.runSearch(v), 200);
  };
  const projects = c.projects();
  const inProject = (x: ConversationSummary) => !project || x.project === project;
  const active = s.convs.filter((x) => !x.archived && inProject(x));
  const bots = active.filter((x) => x.bot);
  const pinned = active.filter((x) => x.pinned && !x.bot);
  const rest = active.filter((x) => !x.pinned && !x.bot);
  const archived = s.convs.filter((x) => x.archived && inProject(x));
  const running = Object.values(s.sessions).filter((x) => x.running).length;
  const searching = !!s.search.query;
  const byId = new Map(s.convs.map((x) => [x.id, x]));
  const section = (title: string, list: ConversationSummary[]) =>
    list.length > 0 && (
      <>
        <div class="list-head">{title}</div>
        {list.map((cv) => <ConvRow key={cv.id} c={c} s={s} cv={cv} />)}
      </>
    );
  return (
    <nav class="ag-list" aria-label="Chats">
      <div style={{ display: "flex", alignItems: "center", padding: "10px 8px 6px 14px" }}>
        <span style={{ fontWeight: 650, fontSize: 13 }}>Chats</span>
        <span style={{ flex: 1 }} />
        {onTasks && <IconButton icon="list" label={running > 1 ? `Tasks (${running} running)` : "Tasks"} active={tasksOpen} onClick={onTasks} />}
        <Button size="sm" onClick={() => setNewBot(!newBot)}>New bot</Button>
        <IconButton icon="plus" label="New chat" onClick={() => c.newChat()} />
      </div>
      {newBot && <NewBot c={c} close={() => setNewBot(false)} />}
      <div style={{ padding: "0 8px 6px" }}>
        <input class="inp" type="search" aria-label="Search chats" placeholder="Search chats" value={q} onInput={(e) => onSearch((e.target as HTMLInputElement).value)} style={{ width: "100%", height: 26 }} />
        {projects.length > 0 && (
          <select class="inp" aria-label="Project" value={project} onChange={(e) => setProject((e.target as HTMLSelectElement).value)} style={{ width: "100%", height: 26, marginTop: 4 }}>
            <option value="">All projects</option>
            {projects.map((p) => <option value={p}>{p}</option>)}
          </select>
        )}
      </div>
      <div style={{ flex: 1, overflow: "auto", display: "flex", flexDirection: "column", gap: 1, paddingBottom: 8 }}>
        {searching ? (
          s.search.hits === null ? (
            <div class="muted" style={{ fontSize: 12.5, padding: "6px 14px" }}>Searching…</div>
          ) : s.search.hits.length === 0 ? (
            <div class="muted" style={{ fontSize: 12.5, padding: "6px 14px" }}>No chat matches “{s.search.query}”.</div>
          ) : (
            s.search.hits.map((h) => (
              <button type="button" class="hit" onClick={() => void c.open(h.id)}>
                <span class="t">{byId.get(h.id)?.title ?? h.title}</span>
                {h.excerpt && <span class="s">{h.excerpt}</span>}
              </button>
            ))
          )
        ) : (
          <>
            {s.convs.length === 0 && <div class="muted" style={{ fontSize: 12.5, padding: "6px 14px" }}>No chats yet.</div>}
            {section("Bots", bots)}
            {section("Pinned", pinned)}
            {section(pinned.length ? "Chats" : "", rest)}
            {archived.length > 0 && (
              <button type="button" class="list-head toggle" aria-expanded={s.showArchived} onClick={() => c.setShowArchived(!s.showArchived)}>
                <Icon name={s.showArchived ? "down" : "right"} size={10} />Archived ({archived.length})
              </button>
            )}
            {s.showArchived && archived.map((cv) => <ConvRow key={cv.id} c={c} s={s} cv={cv} />)}
          </>
        )}
      </div>
    </nav>
  );
}

function suggestions(s: UiState): string[] {
  const ids = new Set(s.actions.map((a) => a.id.replace(/\.v\d+$/, "")));
  const out: string[] = [];
  if (ids.has("notes.list") || ids.has("notes.search")) out.push("What's in my notes?");
  if (ids.has("notes.create")) out.push("Make a note: call the dentist on Friday");
  if ([...ids].some((i) => i.startsWith("browser."))) out.push("Summarize the page I'm on");
  if ([...ids].some((i) => i.startsWith("terminal."))) out.push("Explain the last terminal error");
  out.push("What can you do in this workspace?");
  return out.slice(0, 4);
}

function Welcome({ c, s }: { c: Controller; s: UiState }) {
  return (
    <div class="welcome">
      <Tile icon="agent" size={44} radius={12} color="var(--agent)" />
      <h2>What should I do?</h2>
      <div class="muted" style={{ fontSize: 13, maxWidth: 440 }}>
        I work through your apps' actions{s.actions.length ? ` (${new Set(s.actions.filter((a) => a.appId !== "dev.mini.agent").map((a) => a.appId)).size} apps)` : ""}. Mini asks you before anything external or destructive.
      </div>
      <div class="suggest">
        {suggestions(s).map((t) => <Button size="sm" onClick={() => c.send(t)}>{t}</Button>)}
      </div>
    </div>
  );
}

export function Chat({ c }: { c: Controller }) {
  const s = useCtl(c);
  const wide = useWide(720);
  const [showList, setShowList] = useState<boolean | null>(null);
  const listOpen = showList ?? wide;
  const [page, setPage] = useState<"chat" | "tasks">("chat");
  const convId = s.conv?.id;
  useEffect(() => setPage("chat"), [convId]);
  const conv = s.conv;
  const currentRun = conv?.lastRunId ? s.runs[conv.lastRunId] : undefined;
  const liveRun = s.session.running && s.session.conversationId === conv?.id ? s.runs[s.session.runId ?? ""] : undefined;
  const tick = conv ? `${conv.items.length}:${Object.values(s.runs).map((r) => r.segments.length + ":" + (r.segments[r.segments.length - 1] as { text?: string })?.text?.length + r.status).join(",")}` : "";
  const scroll = useStickToBottom(tick);
  const noModels = s.modelsLoaded && !s.models.length;

  return (
    <div class="ag-shell">
      {listOpen && <ConvList c={c} s={s} onTasks={() => setPage(page === "tasks" ? "chat" : "tasks")} tasksOpen={page === "tasks"} />}
      <main class="ag-main">
        <header class="ag-head">
          <IconButton icon="sidebar" label={listOpen ? "Hide chats" : "Show chats"} onClick={() => setShowList(!listOpen)} />
          <span class="crumb"><Icon name="agent" size={14} color="var(--agent)" />Agent</span>
          <span class="muted">/</span>
          <span class="title">{page === "tasks" ? "Tasks" : conv?.title ?? "New chat"}</span>
          {page === "chat" && (liveRun ?? currentRun) && <StatusPill status={(liveRun ?? currentRun)!.status} />}
          <span style={{ flex: 1 }} />
          {!listOpen && <IconButton icon="list" label="Tasks" active={page === "tasks"} onClick={() => setPage(page === "tasks" ? "chat" : "tasks")} />}
          {page === "chat" && conv?.bot && <><Button size="sm" onClick={() => openView(c, { app: "dev.mini.recipes", view: "main", slot: "full-page", params: { tab: "routines", conversationId: conv.id, bot: true } })}>Add responsibility</Button><Button size="sm" onClick={() => openView(c, { app: "dev.mini.recipes", view: "main", slot: "full-page", params: { tab: "routines" } })}>Routines</Button></>}
          {page === "chat" && s.session.running && <Button size="sm" icon="stop" onClick={() => c.stop()}>Stop</Button>}
          {currentRun && <IconButton icon="list" label="Open run inspector" onClick={() => openRun(c, currentRun.id)} />}
          <IconButton icon="note" label="Memory" onClick={() => void c.openMemory()} active={s.memory.open} />
          <IconButton icon="edit" label="New chat" onClick={() => { c.newChat(); setPage("chat"); }} />
        </header>
        {page === "tasks" ? <Tasks c={c} onOpenChat={() => setPage("chat")} /> : <>
        {conv?.bot && <div class="bot-presence">
          <BotAvatar name={conv.title} working={!!s.sessions[conv.id]?.running && !s.sessions[conv.id]?.waiting && liveRun?.status !== "waiting" && !liveRun?.paused} />
          <div class="bot-presence-info"><b>{conv.title}</b><span class="muted">{conv.botRole || "Assistant"} · {s.sessions[conv.id]?.waiting ? "Queued" : s.sessions[conv.id]?.running ? (liveRun?.paused ? "Paused" : liveRun?.status === "waiting" ? "Needs you" : "Working") : conv.lastStatus ? `Last reported: ${LIST_STATUS[conv.lastStatus]?.[0] ?? conv.lastStatus}` : "No runs yet"}</span></div>
          <Button size="sm" onClick={() => setPage("tasks")}>Task controls</Button>
        </div>}
        {conv?.bot && <BotSettings key={conv.id} c={c} id={conv.id} role={conv.botRole ?? "Assistant"} instructions={conv.botInstructions ?? ""} />}
        {s.session.error && <div role="alert">{s.session.error} Check the run before resending: {s.session.text}</div>}
        <div class="ag-scroll" ref={scroll}>
          {!s.ready ? (
            <div class="ag-thread"><Skeleton width="60%" /><Skeleton width="80%" /><Skeleton width="40%" /></div>
          ) : noModels && !conv ? (
            <NoModels c={c} />
          ) : !conv ? (
            <Welcome c={c} s={s} />
          ) : (
            <div class="ag-thread" aria-live="polite">
              {conv.items.map((it) =>
                it.kind === "user" ? (
                  <div class="msg-user" key={it.id}>
                    {it.attachments && it.attachments.length > 0 && (
                      <div class="att">{it.attachments.map((a) => <span class="chip"><Icon name={attIcon(a.kind)} size={11} />{a.label}</span>)}</div>
                    )}
                    {it.text}
                  </div>
                ) : it.kind === "note" ? (
                  <div class="note-line" key={it.id} role="status"><span>{it.text}</span></div>
                ) : s.runs[it.runId] ? (
                  <RunBody key={it.id} run={s.runs[it.runId]} c={c} />
                ) : (
                  <Skeleton key={it.id} width="50%" />
                ),
              )}
            </div>
          )}
        </div>
        <Composer key={convId ?? "new"} c={c} s={s} />
        </>}
        <MemorySheet c={c} s={s} />
      </main>
    </div>
  );
}
