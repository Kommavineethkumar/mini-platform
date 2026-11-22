// A1 · Agent chat (full page / pane): conversation list, thread, composer.
import { Button, Checkbox, Icon, IconButton, Pill, Popover, Skeleton, ago } from "@mini/kit";
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Conversation, ConversationSummary, ConvItem, RunCheckpoint } from "../core/types";
import { readSettings } from "../core/settings";
import { MAIN_BRANCH_ID } from "../core/branch";
import type { ChatFilter, Controller, DeletePreview, RestoreFilesResult, UiState } from "./controller";
import { botWorking } from "./bot";
import { BotAvatar, BotPresence, BotSettingsSheet, BotStudioModal, NewBotSheet, QuietChecks, RecoveryBanner, Responsibilities } from "./BotStudio";
import { CommandPalette } from "./CommandPalette";
import { inShell } from "./common";
import { IMODE_INFO, type HeroStarter } from "./Composer";
import { DitherBackdrop } from "./DitherBackdrop";
import { Inspector } from "./Inspector";
import { imageSrc } from "./images";
import { MemorySheet } from "./MemorySheet";
import { PlaybooksPage } from "./Playbooks";
import { Composer, NoModels, RunBody, StatusPill, attIcon, openRun, useCtl } from "./parts";
import { turnBranches, type TurnBranches } from "./run/branches";
import { Tasks } from "./Tasks";
import { MailView } from "./MailView";
import { WorkView } from "./WorkView";
import { WorktreeDialog } from "./WorktreeDialog";

/** "◀ 1/2 ▶" on a message that exists in more than one version: step between the branches that start here. */
function TurnVersions({ c, v, busy }: { c: Controller; v: TurnBranches; busy: boolean }) {
  const go = (d: 1 | -1) => { const to = v.members[v.index + d]; if (to) void c.switchChatBranch(to.id); };
  const why = busy ? "Wait for the run to finish before switching versions" : undefined;
  return (
    <span class="turn-branch" role="group" aria-label={`Version ${v.index + 1} of ${v.members.length} of this message`}>
      <button type="button" aria-label="Previous version" title={why ?? v.members[v.index - 1]?.label ?? "Previous version"} disabled={busy || v.index <= 0} onClick={() => go(-1)}><Icon name="left" size={11} /></button>
      <span class="num">{v.index + 1}/{v.members.length}</span>
      <button type="button" aria-label="Next version" title={why ?? v.members[v.index + 1]?.label ?? "Next version"} disabled={busy || v.index >= v.members.length - 1} onClick={() => go(1)}><Icon name="right" size={11} /></button>
    </span>
  );
}

const REWIND_OP: Record<string, [string, "agent" | "warn" | "neutral"]> = { restore: ["Restore", "agent"], delete: ["Remove", "warn"], skip: ["Skip", "neutral"] };

/** What rewinding a run's files would do, checked without changing anything, and the button that does it. */
function RewindPanel({ c, cp, locked }: { c: Controller; cp: RunCheckpoint; locked: boolean }) {
  const [plan, setPlan] = useState<RestoreFilesResult | undefined>(undefined);
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    let live = true;
    void c.restoreCheckpointFiles(cp.id, { dryRun: true }).then((r) => { if (live) setPlan(r); });
    return () => { live = false; };
  }, [cp.id]);
  const steps = plan?.steps ?? [];
  const changed = (plan?.conflicts ?? []).filter((x) => x.reason === "modified_since_run");
  const other = (plan?.conflicts ?? []).length - changed.length;
  const doable = steps.filter((x) => x.op !== "skip").length + (force ? changed.length : 0);
  const run = async () => {
    setBusy(true);
    try {
      const r = await c.restoreCheckpointFiles(cp.id, force ? { force: true } : {});
      setNote(r.errors.length ? `Put back ${r.restored}; ${r.errors.join(" ")}` : r.restored ? `Put back ${r.restored} file${r.restored === 1 ? "" : "s"}.` : "Nothing needed putting back.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  return (
    <div class="ag-rewind">
      <div><b>Rewind files</b> <span class="muted">to before “{cp.label}”</span></div>
      {!plan ? <div class="muted" role="status">Checking the files…</div> : plan.errors.length > 0 && !steps.length ? <div role="alert" style={{ color: "var(--danger-ink)" }}>{plan.errors.join(" ")}</div> : (
        <>
          <ul aria-label="What rewinding would do">
            {steps.map((st) => {
              const [label, kind] = REWIND_OP[st.op] ?? [st.op, "neutral"];
              return <li key={st.path} title={st.reason}><Pill kind={kind}>{label}</Pill><span class="p">{st.path}</span>{st.reason && <span class="muted">{st.reason}</span>}</li>;
            })}
          </ul>
          {changed.length > 0 && (
            <div class="ag-rewind-conflict" role="alert">
              <Icon name="warn" size={13} />
              <span>{changed.length} file{changed.length === 1 ? " was" : "s were"} changed after this run and {changed.length === 1 ? "is" : "are"} left alone, so that work is not lost.</span>
            </div>
          )}
          {changed.length > 0 && <Checkbox checked={force} onChange={(on) => setForce(on)} label="Overwrite the files changed since" />}
          {other > 0 && <div class="muted">{other} file{other === 1 ? "" : "s"} cannot be put back here.</div>}
        </>
      )}
      {note && <div role="status">{note}</div>}
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        <Button size="sm" kind="primary" disabled={!plan || busy || locked || doable === 0} onClick={() => void run()}>{busy ? "Restoring…" : "Restore files"}</Button>
      </div>
      {locked && <div class="muted">Wait for the run to finish first.</div>}
    </div>
  );
}

/** Under a run that changed files: rewind them to how they were before it. */
function Rewind({ c, cp, locked }: { c: Controller; cp: RunCheckpoint; locked: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <div class="ag-rewind-row">
      <Button size="sm" kind="ghost" icon="history" haspopup="dialog" label={`Rewind the files this run changed: ${cp.label}`}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: r.left, y: r.bottom + 4 }); }}>Rewind files</Button>
      {at && <Popover x={at.x} y={at.y} width={360} label="Rewind files" onClose={() => setAt(null)}><RewindPanel c={c} cp={cp} locked={locked} /></Popover>}
    </div>
  );
}

/** One of your messages: its images as thumbnails, its other attachments as chips, and Edit & resend while the chat is idle. */
function UserMessage({ c, it, canEdit, versions, busy: running }: { c: Controller; it: Extract<ConvItem, { kind: "user" }>; canEdit: boolean; versions?: TurnBranches; busy?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(it.text);
  const [busy, setBusy] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing) return;
    setText(it.text);
    const el = ta.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [editing]);
  useEffect(() => { if (!canEdit) setEditing(false); }, [canEdit]);
  const all = it.attachments ?? [];
  const images = all.filter((a) => !!imageSrc(a));
  const others = all.filter((a) => !imageSrc(a));
  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    const ok = await c.editAndResend(it.id, text);
    setBusy(false);
    if (ok) setEditing(false);
  };
  if (editing) {
    return (
      <form class="msg-user-edit" aria-label="Edit your message" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <textarea ref={ta} class="inp" aria-label="Edit your message" rows={3} value={text} disabled={busy}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); setEditing(false); }
            else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); }
          }} />
        <div class="msg-edit-acts">
          <span class="muted">Sends it again from here: the replies after it are replaced.</span>
          <span style={{ flex: 1 }} />
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>
          <Button size="sm" kind="primary" type="submit" disabled={busy || !text.trim()}>{busy ? "Sending…" : "Save & resend"}</Button>
        </div>
      </form>
    );
  }
  return (
    <div class="msg-user-row">
      {versions && <TurnVersions c={c} v={versions} busy={!!running} />}
      {canEdit && (
        <span class="msg-user-acts">
          {typeof c.branchChatFromItem === "function" && (
            <span class="ag-turn-actions" role="group" aria-label="Branch or fork from this message">
              <IconButton icon="branch" size={13} label="Branch from this message: try it another way and keep this thread" onClick={() => void c.branchChatFromItem(it.id, { edit: true })} />
              <IconButton icon="split" size={13} label="Fork into a new chat from this message" onClick={() => void c.forkChat(it.id)} />
            </span>
          )}
          <IconButton icon="edit" size={13} label="Edit and resend this message" onClick={() => setEditing(true)} />
        </span>
      )}
      <div class="msg-user">
        {images.length > 0 && (
          <div class="att-imgs">{images.map((a) => <img class="att-img" src={imageSrc(a)} alt={a.label} title={a.label} loading="lazy" />)}</div>
        )}
        {others.length > 0 && (
          <div class="att">{others.map((a) => <span class="chip"><Icon name={attIcon(a.kind)} size={11} />{a.label}</span>)}</div>
        )}
        {it.text}
      </div>
    </div>
  );
}

/** The checkpoint of a run that changed files, if one is kept. */
const rewindable = (conv: Conversation, runId: string) => conv.checkpoints?.find((cp) => cp.runId === runId && cp.files.length > 0);

/** A message can be edited and sent again only while nothing runs or waits in its chat. */
const editable = (c: Controller, s: UiState, conv: Conversation) =>
  typeof c.editAndResend === "function" && !s.sessions[conv.id]?.running && !s.sessions[conv.id]?.queue.length && conv.lastStatus !== "running" && conv.lastStatus !== "waiting" && !s.failedSend && s.models.length > 0;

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

const LIST_STATUS: Record<string, [string, string]> = { waiting: ["Needs you", "needs"], running: ["Working", "working"], interrupted: ["Interrupted", "needs"], done: ["Done", ""], stopped: ["Stopped", ""], error: ["Failed", ""] };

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

function ConvRow({ c, s, cv, onPicked }: { c: Controller; s: UiState; cv: ConversationSummary; onPicked?: () => void }) {
  const [menu, setMenu] = useState<RowMenuState>();
  const row = useRef<HTMLDivElement>(null);
  const sess = s.sessions[cv.id];
  const live = sess?.running ? (sess.waiting ? "waiting-slot" : (s.runs[sess.runId ?? ""]?.status ?? "running")) : cv.lastStatus;
  const [label, cls] = live === "waiting-slot" ? ["Queued", "working"] : LIST_STATUS[live ?? ""] ?? ["", ""];
  const current = s.conv?.id === cv.id;
  const unread = !!cv.unread && !current;
  // The open chat's own branches are newer than the list's summary of it.
  const branchCount = (current ? s.conv?.branches?.length : undefined) ?? cv.branchCount ?? 0;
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
        <button type="button" class="conv-open" onClick={() => { void c.open(cv.id); onPicked?.(); }} style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, border: 0, background: "transparent", padding: "0 0 0 8px", textAlign: "left" }}>
          {cv.bot ? <BotAvatar name={cv.title} working={botWorking(s, cv)} /> : cv.pinned ? <Icon name="pin" size={12} color="var(--muted)" /> : <Icon name="agent" size={13} color="var(--agent)" />}
          <span class="t">{cv.title}</span>
          {cv.forkOf && <span class="ag-fork-badge" role="img" aria-label={`Forked from ${cv.forkOf.title}${cv.worktree ? " · shares worktree" : ""}`} title={`Forked from ${cv.forkOf.title}${cv.worktree ? " · shares worktree" : ""}`}><Icon name="split" size={10} /></span>}
          {branchCount > 1 && <span class="ag-fork-badge" role="img" aria-label={`${branchCount} branches`} title={`${branchCount} branches`}><Icon name="branch" size={10} />{branchCount}</span>}
          {cv.worktree && <span class="ag-fork-badge ag-wt-badge" role="img" aria-label={`Worktree on ${cv.worktree.branch}`} title={`Works in ${cv.worktree.path} on ${cv.worktree.branch}`}><Icon name="folder" size={10} />{cv.worktree.branch.replace(/^mini\//, "")}</span>}
          {(cls || live === "error") && <span class={`ag-status-dot ${live === "error" ? "failed" : cls === "needs" ? "waiting" : "running"}`} aria-hidden="true" />}
          {unread && <span class="ubadge" role="img" aria-label="Unread: finished or needs you since you last looked" />}
          <span class={`status ${cls}`}>{cls ? label : ago(cv.updatedAt)}</span>
        </button>
      )}
      {!renaming && <span class="del"><IconButton icon="more" size={13} label={`Actions for chat ${cv.title}`} haspopup="menu" expanded={!!menu} onClick={() => setMenu({ id: cv.id, kind: "menu" })} /></span>}
      {menu && <RowMenu c={c} s={s} cv={cv} kind={menu.kind} onKind={(kind) => setMenu({ id: cv.id, kind })} onClose={() => setMenu(undefined)} running={!!sess?.running} anchor={row.current} />}
    </div>
  );
}

const CHAT_FILTERS: [ChatFilter, string][] = [["all", "All"], ["bots", "Bots"], ["running", "Running"], ["unread", "Unread"]];

/** Does a chat pass the navigator's filter? */
export function matchesFilter(s: Pick<UiState, "sessions" | "conv">, x: ConversationSummary, f: ChatFilter): boolean {
  if (f === "bots") return !!x.bot;
  if (f === "running") return !!s.sessions[x.id]?.running || x.lastStatus === "running" || x.lastStatus === "waiting";
  if (f === "unread") return !!x.unread && s.conv?.id !== x.id;
  return true;
}

export function ConvList({ c, s, onTasks, tasksOpen, onNewBot, onPicked, onNewWorktree }: { c: Controller; s: UiState; onTasks?: () => void; tasksOpen?: boolean; onNewBot?: () => void; onPicked?: () => void; onNewWorktree?: () => void }) {
  const [q, setQ] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [project, setProject] = useState("");
  const onSearch = (v: string) => { setQ(v); clearTimeout(timer.current); };
  const projectKey = (x: ConversationSummary) => x.projectId && x.projectWorkspace ? JSON.stringify([x.projectWorkspace, x.projectId]) : x.project || x.projectId || "";
  const projects = [...new Map(s.convs.filter((x) => x.project || x.projectId).map((x) => [projectKey(x), x.project || x.projectId!])).entries()];
  const inProject = (x: ConversationSummary) => !project || projectKey(x) === project;
  const filter: ChatFilter = s.chatFilter ?? "all";
  const canFilter = typeof c.setChatFilter === "function";
  const inFilter = (x: ConversationSummary) => matchesFilter(s, x, filter);
  const active = s.convs.filter((x) => !x.archived && inProject(x) && inFilter(x));
  const bots = active.filter((x) => x.bot);
  const pinned = active.filter((x) => x.pinned && !x.bot);
  const rest = active.filter((x) => !x.pinned && !x.bot);
  const archived = s.convs.filter((x) => x.archived && inProject(x) && inFilter(x));
  const running = Object.values(s.sessions).filter((x) => x.running).length;
  const eligible = s.convs.filter((x) => inProject(x) && inFilter(x) && (!x.archived || s.showArchived)).map((x) => x.id);
  // Sorted, so a chat moving up the list while it runs does not search again (and flicker the results).
  const eligibleKey = JSON.stringify([...eligible].sort());
  useEffect(() => {
    timer.current = setTimeout(() => void c.runSearch(q, eligible), 200);
    return () => clearTimeout(timer.current);
  }, [q, eligibleKey]);
  const groups = [...new Set(rest.map(projectKey))].map((key) => ({ key, list: rest.filter((x) => projectKey(x) === key) }));
  const searching = !!s.search.query;
  const byId = new Map(s.convs.map((x) => [x.id, x]));
  const section = (title: string, list: ConversationSummary[]) =>
    list.length > 0 && (
      <>
        <div class="list-head">{title}</div>
        {list.map((cv) => <ConvRow key={cv.id} c={c} s={s} cv={cv} onPicked={onPicked} />)}
      </>
    );
  return (
    <nav class="ag-list" aria-label="Chats" data-mini-region="chat-list" data-mini-region-label="Chat list">
      <div style={{ display: "flex", alignItems: "center", padding: "10px 8px 6px 14px" }}>
        <span style={{ fontWeight: 650, fontSize: 13 }}>Chats</span>
        <span style={{ flex: 1 }} />
        {onTasks && <IconButton icon="list" label={running > 1 ? `Tasks (${running} running)` : "Tasks"} active={tasksOpen} pressed={!!tasksOpen} onClick={onTasks} />}
        {onNewBot && <Button size="sm" icon="agent" haspopup="dialog" onClick={onNewBot}>New bot</Button>}
        {onNewWorktree && c.mini.git && <IconButton icon="branch" label="New worktree thread: its own branch and folder" haspopup="dialog" onClick={onNewWorktree} />}
        <IconButton icon="plus" label="New chat" onClick={() => { c.newChat(); onPicked?.(); }} />
      </div>
      <div style={{ padding: "0 8px 6px" }}>
        <input class="inp" type="search" aria-label="Search chats" placeholder="Search chats" value={q} onInput={(e) => onSearch((e.target as HTMLInputElement).value)} style={{ width: "100%", height: 26 }} />
        {projects.length > 0 && (
          <select class="inp" aria-label="Project" value={project} onChange={(e) => setProject((e.target as HTMLSelectElement).value)} style={{ width: "100%", height: 26, marginTop: 4 }}>
            <option value="">All projects</option>
            {projects.map(([key, label]) => <option value={key}>{label}</option>)}
          </select>
        )}
        {canFilter && (
          <div class="ag-filter-bar" role="group" aria-label="Filter chats" style={{ marginTop: 6 }}>
            {CHAT_FILTERS.map(([f, label]) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => c.setChatFilter(f)}>{label}</button>)}
          </div>
        )}
      </div>
      <div style={{ flex: 1, overflow: "auto", display: "flex", flexDirection: "column", gap: 1, paddingBottom: 8 }}>
        {searching ? (
          s.search.hits === null ? (
            <div class="muted" style={{ fontSize: 12.5, padding: "6px 14px" }}>Searching…</div>
          ) : s.search.hits.length === 0 ? (
            <div class="muted" style={{ fontSize: 12.5, padding: "6px 14px" }}>No chat matches “{s.search.query}”.</div>
          ) : (
            s.search.hits.filter((h) => eligible.includes(h.id)).map((h) => (
              <button type="button" class="hit" onClick={() => { void c.open(h.id); onPicked?.(); }}>
                <span class="t">{byId.get(h.id)?.title ?? h.title}</span>
                {h.excerpt && <span class="s">{h.excerpt}</span>}
              </button>
            ))
          )
        ) : (
          <>
            {s.convs.length === 0 && <div class="muted" style={{ fontSize: 12.5, padding: "6px 14px" }}>No chats yet.</div>}
            {s.convs.length > 0 && filter !== "all" && active.length + archived.length === 0 && (
              <div class="muted" role="status" style={{ fontSize: 12.5, padding: "6px 14px" }}>
                {filter === "bots" ? "No bots yet." : filter === "running" ? "Nothing is running." : "Nothing unread."}{" "}
                <button type="button" class="lnk" onClick={() => c.setChatFilter("all")}>Show all chats</button>
              </div>
            )}
            {section("Pinned", pinned)}
            {section("Bots", bots)}
            {groups.map((g) => section(g.list[0]?.project || g.list[0]?.projectId || "Chats", g.list))}
            {archived.length > 0 && (
              <button type="button" class="list-head toggle" aria-expanded={s.showArchived} onClick={() => c.setShowArchived(!s.showArchived)}>
                <Icon name={s.showArchived ? "down" : "right"} size={10} />Archived ({archived.length})
              </button>
            )}
            {s.showArchived && archived.map((cv) => <ConvRow key={cv.id} c={c} s={s} cv={cv} onPicked={onPicked} />)}
          </>
        )}
      </div>
    </nav>
  );
}

/** The prompts offered under the hero card, for what the installed apps let the agent do. One ending in a space is for the person to finish. */
function heroStarters(s: UiState): HeroStarter[] {
  const ids = [...new Set(s.actions.map((a) => a.id.replace(/\.v\d+$/, "")))];
  const has = (re: RegExp) => ids.some((id) => re.test(id));
  const out: HeroStarter[] = [];
  if (has(/^notes\.(list|search)$/)) out.push({ slug: "summarize-notes", prompt: "Summarize what's in my notes" });
  if (has(/^notes\.create$/)) out.push({ slug: "quick-note", prompt: "Make a note: " });
  if (has(/^browser\./)) out.push({ slug: "summarize-page", prompt: "Summarize the page I'm viewing in Browser" });
  if (has(/^terminal\./)) out.push({ slug: "explain-error", prompt: "Explain the last terminal error and suggest a fix" });
  if (has(/(^|\.)tasks?\./)) out.push({ slug: "triage-tasks", prompt: "Review open tasks and suggest priorities" });
  out.push({ slug: "workspace-brief", prompt: "Give me a brief of this workspace and open apps" });
  out.push({ slug: "draft-plan", prompt: "Draft a step-by-step plan for " });
  return out;
}

/** What the hero card of a new chat says under the agent's name: how many apps it can work through. */
function heroTagline(s: UiState): string {
  const apps = new Set(s.actions.filter((a) => a.appId !== "dev.mini.agent").map((a) => a.appId)).size;
  return apps ? `works through ${apps} ${apps === 1 ? "app" : "apps"}` : "works through your apps";
}

/** The chat's branches (when it has more than one) and where it was forked from. */
export function BranchBar({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  const branches = conv.branches ?? [];
  if (branches.length < 2 && !conv.forkOf) return null;
  const activeId = conv.activeBranchId ?? MAIN_BRANCH_ID;
  const busy = !!s.sessions[conv.id]?.running;
  const origin = conv.forkOf;
  return (
    <div class="ag-branch-bar" role="group" aria-label="Branches of this chat" data-mini-region="branch-bar" data-mini-region-label="Branches">
      {origin && (
        <button type="button" class="ag-fork-badge" title={`Open the chat this was forked from: ${origin.title}`} disabled={!s.convs.some((x) => x.id === origin.conversationId)} onClick={() => void c.open(origin.conversationId)}>
          <Icon name="split" size={11} />Forked from {origin.title}{conv.worktree && " · shares worktree"}
        </button>
      )}
      {branches.length > 1 && <Icon name="branch" size={12} color="var(--muted)" />}
      {branches.length > 1 && branches.map((b) => (
        <button key={b.id} type="button" aria-pressed={b.id === activeId} disabled={busy && b.id !== activeId} title={busy && b.id !== activeId ? "Wait for the run to finish before switching branches" : b.id === activeId ? "The branch you are on" : `Switch to ${b.label}`}
          onClick={() => { if (b.id !== activeId) void c.switchChatBranch(b.id); }}>
          {b.label}
        </button>
      ))}
    </div>
  );
}

export function Chat({ c }: { c: Controller }) {
  const s = useCtl(c);
  const wide = useWide(720);
  // In Mini's shell the sidebar already lists the chats and the top band names the view: the list here starts closed.
  const [hosted] = useState(inShell);
  const roomy = useWide(1080);
  const [showList, setShowList] = useState<boolean | null>(null);
  const listOpen = showList ?? (hosted ? false : wide);
  const [page, setPage] = useState<"chat" | "tasks" | "mail" | "work" | "playbooks">("chat");
  // Bot Studio sheets: making a bot, and the open bot's settings.
  const [studio, setStudio] = useState<"new" | "settings" | null>(null);
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  // The palette and ⌘⇧W ask for this dialog through the controller.
  useEffect(() => { if (s.worktreeDialog) { setWorktreeOpen(true); c.set({ worktreeDialog: false }); } }, [s.worktreeDialog]);
  const convId = s.conv?.id;
  useEffect(() => setPage("chat"), [convId]);
  useEffect(() => { if (studio === "settings") setStudio(null); }, [convId]);
  const conv = s.conv;
  const currentRun = conv?.lastRunId ? s.runs[conv.lastRunId] : undefined;
  const liveRun = s.session.running && s.session.conversationId === conv?.id ? s.runs[s.session.runId ?? ""] : undefined;
  const tick = conv ? `${conv.items.length}:${Object.values(s.runs).map((r) => r.segments.length + ":" + (r.segments[r.segments.length - 1] as { text?: string })?.text?.length + r.status).join(",")}` : "";
  const scroll = useStickToBottom(tick);
  const noModels = s.modelsLoaded && !s.models.length;
  // On a narrow screen the chat list is a drawer over the thread: picking a chat closes it.
  const drawer = !wide && listOpen;
  const closeDrawer = () => { if (!wide) setShowList(false); };
  // A new chat is the hero: the full backdrop with the composer card in the middle of it. A thread keeps the forest as a
  // frame around the conversation, its text on smoked-glass cushions (`.ag-art-thread` in agent.css).
  const hero = page === "chat" && s.ready && !conv && !noModels;
  const title = page === "tasks" ? "Tasks" : page === "mail" ? "Mail" : conv?.title || "New chat";
  const hasBots = s.convs.some((x) => x.bot);
  useEffect(() => {
    // The shell's top band shows this next to the app's name, for every view and not only a chat that was just opened.
    if (!s.ready) return;
    try {
      c.mini.ui.setTitle(title, "Agent");
    } catch {
      // outside the shell
    }
  }, [s.ready, title]);
  // Over the artwork the header is only its buttons, in the ink that reads on it.
  const onArt = hero ? "var(--on-art-2)" : undefined;
  const fail = (e: unknown) => c.set({ error: e instanceof Error ? e.message : String(e) });
  const imode = s.interactionMode ?? "act";
  const branchCount = conv?.branches?.length ?? 0;
  const activeBranch = branchCount > 1 ? conv!.branches!.find((b) => b.id === (conv!.activeBranchId ?? MAIN_BRANCH_ID)) : undefined;
  const v2 = typeof c.toggleInspector === "function";

  return (
    <div class={`ag-shell ag-workspace${drawer ? " list-drawer" : ""}`}>
      {listOpen && <ConvList c={c} s={s} onTasks={() => { setPage(page === "tasks" ? "chat" : "tasks"); closeDrawer(); }} tasksOpen={page === "tasks"} onNewBot={() => { setStudio("new"); closeDrawer(); }} onPicked={closeDrawer} onNewWorktree={() => { setWorktreeOpen(true); closeDrawer(); }} />}
      {drawer && <div class="ag-list-scrim" aria-hidden="true" onClick={() => setShowList(false)} />}
      <main class={`ag-main${hero ? " ag-hero" : page === "chat" ? " ag-art-thread" : ""}`} data-mini-region="main" data-mini-region-label="Chat area">
        {page === "chat" && <DitherBackdrop key={hero ? "hero" : "thread"} variant={hero ? "hero" : "thread"} />}
        <header class={`ag-head ag-topbar${hosted ? " hosted" : ""}`} data-mini-region="header" data-mini-region-label="Header">
          <IconButton icon="sidebar" label={listOpen ? "Hide chats" : "Show chats"} expanded={listOpen} color={onArt} onClick={() => setShowList(!listOpen)} />
          {!hosted && (
            <>
              <span class="crumb"><Icon name="agent" size={14} color="var(--agent)" />Agent</span>
              <span class="muted crumb-sep">/</span>
              <span class="title">{title}</span>
            </>
          )}
          {page === "chat" && (liveRun ?? currentRun) && (liveRun ?? currentRun)!.status !== "done" && <StatusPill status={(liveRun ?? currentRun)!.status} />}
          {page === "chat" && (imode !== "act" || activeBranch || conv?.forkOf || conv?.worktree) && (
            <span class="ag-topbar-badges">
              {imode !== "act" && <Pill kind="agent" icon={IMODE_INFO[imode].icon}>{IMODE_INFO[imode].label} mode</Pill>}
              {activeBranch && <Pill kind="neutral" icon="branch">{activeBranch.label}</Pill>}
              {conv?.forkOf && <Pill kind="neutral" icon="split">Fork</Pill>}
              {conv?.worktree && (
                <button type="button" class="ag-wt-pill" title={`Works in ${conv.worktree.path}. Show the changes`} onClick={() => c.toggleInspector(true, "files")}>
                  <Pill kind="neutral" icon="branch">{conv.worktree.branch}</Pill>
                </button>
              )}
            </span>
          )}
          <span style={{ flex: 1 }} />
          {typeof c.toggleFollowRemote === "function" && (
            <Button size="sm" kind="ghost" class={`ag-follow${s.followRemote !== false ? " on" : ""}`} icon={s.followRemote !== false ? "sync" : "pin"}
              pressed={s.followRemote !== false}
              title={s.followRemote !== false ? "Following: a prompt from Remote opens its chat here. Click to stay on this chat" : "Not following: prompts from Remote stay in their own chats. Click to follow them"}
              onClick={() => c.toggleFollowRemote()}>
              {s.followRemote !== false ? "Following" : "Follow"}
            </Button>
          )}
          {!listOpen && <IconButton icon="list" label="Tasks" active={page === "tasks"} pressed={page === "tasks"} color={onArt} onClick={() => setPage(page === "tasks" ? "chat" : "tasks")} />}
          <IconButton icon="book" label="Playbooks" active={page === "playbooks"} pressed={page === "playbooks"} color={onArt} onClick={() => setPage(page === "playbooks" ? "chat" : "playbooks")} />
          {hasBots && <IconButton icon="mail" label="Bot mail" active={page === "mail"} pressed={page === "mail"} color={onArt} onClick={() => setPage(page === "mail" ? "chat" : "mail")} />}
          {hasBots && <IconButton icon="kanban" label="Bot work" active={page === "work"} pressed={page === "work"} color={onArt} onClick={() => setPage(page === "work" ? "chat" : "work")} />}
          {page === "chat" && s.session.running && <Button size="sm" icon="stop" onClick={() => c.stop()}>Stop</Button>}
          {v2 && <IconButton icon="search" label="Command palette" haspopup="dialog" expanded={!!s.paletteOpen} color={onArt} onClick={() => c.togglePalette()} />}
          {currentRun && <IconButton icon="history" label="Open run inspector" onClick={() => openRun(c, currentRun.id)} />}
          {v2 && <IconButton icon="info" label="Inspector" active={!!s.inspectorOpen} pressed={!!s.inspectorOpen} color={onArt} onClick={() => c.toggleInspector()} />}
          <IconButton icon="note" label="Memory" color={onArt} onClick={() => void c.openMemory()} active={s.memory.open} pressed={s.memory.open} />
          {!hero && <IconButton icon="edit" label="New chat" onClick={() => { c.newChat(); setPage("chat"); }} />}
        </header>
        {page === "tasks" ? <Tasks c={c} onOpenChat={() => setPage("chat")} /> : page === "playbooks" ? <PlaybooksPage c={c} onOpenChat={() => setPage("chat")} /> : page === "mail" ? <MailView c={c} s={s} /> : page === "work" ? <WorkView c={c} s={s} /> : <>
        {conv && <BranchBar c={c} s={s} conv={conv} />}
        {conv?.bot && <BotPresence c={c} s={s} conv={conv} onTasks={() => setPage("tasks")} onSettings={() => setStudio("settings")} />}
        {conv?.bot && <RecoveryBanner key={`rec-${conv.id}`} c={c} s={s} conv={conv} />}
        {conv?.bot && <Responsibilities c={c} s={s} conv={conv} />}
        {s.session.error && <div role="alert" class="ag-session-error" data-mini-region="session-error" data-mini-region-label="Run error">{s.session.error} Check the run before resending: {s.session.text}</div>}
        <div class="ag-scroll" ref={scroll} data-mini-region="thread" data-mini-region-label="Conversation">
          {!s.ready ? (
            <div class="ag-thread"><Skeleton width="60%" /><Skeleton width="80%" /><Skeleton width="40%" /></div>
          ) : noModels && !conv ? (
            <NoModels c={c} />
          ) : !conv ? null : (
            <div class="ag-thread" aria-live="polite">
              {conv.items.map((it, i) =>
                it.kind === "user" ? (
                  <div key={it.id} data-item={it.id} style={{ display: "contents" }}><UserMessage c={c} it={it} canEdit={editable(c, s, conv)} versions={v2 ? turnBranches(conv, it.id, i) : undefined} busy={!!s.sessions[conv.id]?.running} /></div>
                ) : it.kind === "note" ? (
                  <div class="note-line" key={it.id} data-item={it.id} role="status"><span>{it.text}</span></div>
                ) : s.runs[it.runId] ? (
                  <div key={it.id} data-item={it.id} style={{ display: "contents" }}><RunBody run={s.runs[it.runId]} c={c}
                    {...(v2 && it.runId === conv.lastRunId && !s.session.running ? {
                      onApprovePlan: (_r, mode) => void c.approvePlan(mode).catch(fail),
                      onRevisePlan: (_r, feedback) => void c.revisePlan(feedback).catch(fail),
                      onApplyFix: (_r, prompt) => void c.applyReviewFix(prompt).catch(fail),
                    } : {})}
                    {...(v2 && editable(c, s, conv) ? { onForkFromRun: () => void c.forkChat(it.id) } : {})} />
                    {v2 && rewindable(conv, it.runId) && <Rewind c={c} cp={rewindable(conv, it.runId)!} locked={!!s.sessions[conv.id]?.running} />}
                  </div>
                ) : (
                  <Skeleton key={it.id} width="50%" />
                ),
              )}
            </div>
          )}
        </div>
        {conv?.bot && <QuietChecks conv={conv} />}
        <Composer key={convId ?? `new-${s.newChatKey}`} c={c} s={s} onTasks={() => setPage("tasks")} hero={hero ? { tagline: heroTagline(s), starters: heroStarters(s) } : undefined} />
        </>}
        <MemorySheet c={c} s={s} />
      </main>
      {v2 && page === "chat" && <Inspector c={c} s={s} sheet={!roomy} />}
      {v2 && <CommandPalette c={c} s={s} onTasks={() => setPage("tasks")} />}
      {v2 && <BotStudioModal c={c} s={s} />}
      {studio === "new" && <NewBotSheet c={c} s={s} onClose={() => setStudio(null)} />}
      {worktreeOpen && <WorktreeDialog c={c} onClose={() => setWorktreeOpen(false)} />}
      {studio === "settings" && conv?.bot && <BotSettingsSheet key={conv.id} c={c} s={s} conv={conv} onClose={() => setStudio(null)} />}
    </div>
  );
}
