// A1 · Agent chat (full page / pane): conversation list, thread, composer.
import { Button, Empty, Icon, IconButton, Skeleton, Tile, ago } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ConversationSummary } from "../core/types";
import type { Controller, UiState } from "./controller";
import { MemorySheet } from "./MemorySheet";
import { Composer, NoModels, RunBody, StatusPill, attIcon, openRun, useCtl } from "./parts";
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

function RowMenu({ c, cv, kind, onKind, onClose, running }: { c: Controller; cv: ConversationSummary; kind: "menu" | "project" | "delete"; onKind: (k: "menu" | "project" | "delete") => void; onClose: () => void; running: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [project, setProject] = useState(cv.project ?? "");
  useEffect(() => {
    (ref.current?.querySelector("button, input") as HTMLElement | null)?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [kind]);
  const done = (fn: () => unknown) => () => {
    void fn();
    onClose();
  };
  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 34 }} />
      <div ref={ref} role="menu" aria-label={`Actions for ${cv.title}`} class="rowmenu">
        {kind === "menu" && (
          <>
            <button type="button" role="menuitem" class="mrow" onClick={done(() => c.pin(cv.id, !cv.pinned))}><span class="l"><Icon name="pin" size={13} />{cv.pinned ? "Unpin" : "Pin to top"}</span></button>
            <button type="button" role="menuitem" class="mrow" onClick={() => { onClose(); c.startRename(cv.id); }}><span class="l"><Icon name="edit" size={13} />Rename</span></button>
            <button type="button" role="menuitem" class="mrow" onClick={() => onKind("project")}><span class="l"><Icon name="folder" size={13} />{cv.project ? `Project: ${cv.project}` : "Move to project…"}</span></button>
            <button type="button" role="menuitem" class="mrow" onClick={done(() => c.archive(cv.id, !cv.archived))}><span class="l"><Icon name="box" size={13} />{cv.archived ? "Unarchive" : "Archive"}</span></button>
            <button type="button" role="menuitem" class="mrow danger" onClick={() => onKind("delete")}><span class="l"><Icon name="trash" size={13} />Delete…</span></button>
          </>
        )}
        {kind === "project" && (
          <form style={{ display: "flex", flexDirection: "column", gap: 6, padding: 6 }} onSubmit={(e) => { e.preventDefault(); void c.setProject(cv.id, project); onClose(); }}>
            <div class="menu-head" style={{ padding: "0 2px" }}>Project</div>
            <input class="inp" aria-label="Project name" placeholder="No project" list="ag-projects" value={project} onInput={(e) => setProject((e.target as HTMLInputElement).value)} />
            <datalist id="ag-projects">{c.projects().map((p) => <option value={p} />)}</datalist>
            <div style={{ display: "flex", gap: 6 }}>
              <Button type="submit" size="sm" kind="primary">Save</Button>
              {cv.project && <Button size="sm" onClick={() => { void c.setProject(cv.id, ""); onClose(); }}>Remove</Button>}
            </div>
          </form>
        )}
        {kind === "delete" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: 8 }} role="alertdialog" aria-label="Delete chat">
            <div style={{ fontWeight: 650, fontSize: 13 }}>Delete this chat?</div>
            <div class="muted" style={{ fontSize: 12 }}>
              This deletes its messages, attachments, run traces, usage counts and unsent draft. {running ? "The run going in it stops first. " : ""}Files the agent made in your folders and what it saved to memory stay.
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <Button size="sm" kind="danger" onClick={() => { void c.remove(cv.id); onClose(); }}>Delete chat</Button>
              <Button size="sm" onClick={onClose}>Cancel</Button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function ConvRow({ c, s, cv }: { c: Controller; s: UiState; cv: ConversationSummary }) {
  const [menu, setMenu] = useState<RowMenuState>();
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
    <div class={`row${unread ? " unread" : ""}`} aria-current={current ? "page" : undefined} style={{ padding: 0, position: "relative" }}>
      {renaming ? (
        <form style={{ flex: 1, display: "flex", padding: "0 6px" }} onSubmit={(e) => { e.preventDefault(); finish(true); }}>
          <input class="inp" aria-label="Chat name" value={name} autoFocus onInput={(e) => setName((e.target as HTMLInputElement).value)} onBlur={() => finish(true)} onKeyDown={(e) => { if (e.key === "Escape") finish(false); }} style={{ height: 24, width: "100%" }} />
        </form>
      ) : (
        <button type="button" onClick={() => void c.open(cv.id)} style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, border: 0, background: "transparent", height: 28, padding: "0 0 0 8px", textAlign: "left" }}>
          {cv.pinned ? <Icon name="pin" size={12} color="var(--muted)" /> : <Icon name="agent" size={13} color="var(--agent)" />}
          <span class="t">{cv.title}</span>
          {unread && <span class="ubadge" role="img" aria-label="Unread: finished or needs you since you last looked" />}
          <span class={`status ${cls}`}>{cls ? label : ago(cv.updatedAt)}</span>
        </button>
      )}
      {!renaming && <span class="del"><IconButton icon="more" size={13} label={`Actions for chat ${cv.title}`} onClick={() => setMenu({ id: cv.id, kind: "menu" })} /></span>}
      {menu && <RowMenu c={c} cv={cv} kind={menu.kind} onKind={(kind) => setMenu({ id: cv.id, kind })} onClose={() => setMenu(undefined)} running={!!sess?.running} />}
    </div>
  );
}

export function ConvList({ c, s, onTasks, tasksOpen }: { c: Controller; s: UiState; onTasks?: () => void; tasksOpen?: boolean }) {
  const [q, setQ] = useState("");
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
  const pinned = active.filter((x) => x.pinned);
  const rest = active.filter((x) => !x.pinned);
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
        <IconButton icon="plus" label="New chat" onClick={() => c.newChat()} />
      </div>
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
          {page === "chat" && s.session.running && <Button size="sm" icon="stop" onClick={() => c.stop()}>Stop</Button>}
          {currentRun && <IconButton icon="list" label="Open run inspector" onClick={() => openRun(c, currentRun.id)} />}
          <IconButton icon="note" label="Memory" onClick={() => void c.openMemory()} active={s.memory.open} />
          <IconButton icon="edit" label="New chat" onClick={() => { c.newChat(); setPage("chat"); }} />
        </header>
        {page === "tasks" ? <Tasks c={c} onOpenChat={() => setPage("chat")} /> : <>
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
        <Composer c={c} s={s} />
        </>}
        <MemorySheet c={c} s={s} />
      </main>
    </div>
  );
}
