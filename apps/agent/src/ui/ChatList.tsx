// The Agent's side list: how to start a chat, the places beside the chats (Tasks, Bots, Shared chats), and the chats themselves,
// those that wait on the person first. What a row says of itself is one mark at its end and, while there is something to follow,
// a line under its name. Notes on the look: docs/design/agent-side-list.md.
import { ago, Button, EmptyPanel, HoverCard, Icon, IconButton, ListRow, MenuItem, Popover, SideHead, Skeleton, Spinner, useAutoChunk, useFocusScope, useHoverCard, useListMotion, useMakesRoom, useScrollEdges } from "@mini/kit";
import { SEND_TO } from "@mini/sdk/sendTo";
import { TASK_LINK_ICON, TASK_LINK_LABEL } from "@mini/sdk/taskLink";
import { createPortal, memo } from "preact/compat";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { dayKey, dayLabel, daysBetween } from "../core/stream/days";
import { kindRefusal } from "../core/team/shared";
import type { ConversationSummary } from "../core/types";
import { botActivity, type BotStanding, botStanding, botStateLine } from "./bot";
import { BotFace } from "./BotFace";
import { chatDays, DAY_TITLES, TODAY, YESTERDAY } from "./chatDays";
import "./chatList.css";
import "./listLooks.css";
import { pinChat } from "./chatPlace";
import { shownRunStatus } from "./childRequests";
import { keyLabel } from "./CommandPalette";
import type { ChatFilter, Controller, UiState } from "./controller";
import { DeleteConfirm } from "./DeleteConfirm";
import { copyChatLink, exportChatFromList } from "./export";
import { foundWords } from "./foundWords";
import { KeptAnswers } from "./KeptAnswers";
import { BY_KEY, useRovingRows } from "./keyFocus";
import { useArrive } from "./motion";
import { NOTES_FROM_CHAT_LABEL, openNotesFromChat } from "./notesFromChat";
import { sendChat } from "./sendTo";
import { TeamDoor } from "./team/door";
import { chatOnTask, mayGoOnTask } from "./toTask";

const LIST_STATUS: Record<string, [string, string]> = { waiting: ["Needs you", "needs"], running: ["Working", "working"], interrupted: ["Interrupted", "needs"], done: ["Done", ""], stopped: ["Stopped", ""], error: ["Failed", "failed"] };

const lastUsed = (at: number) => `Last used ${new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;

type RowMenuState = { id: string; kind: "menu" | "project" | "delete" } | undefined;

function RowMenu({ c, s, cv, kind, onKind, onClose, onArchived, running, anchor }: { onArchived?: (cv: ConversationSummary) => void; c: Controller; s: UiState; cv: ConversationSummary; kind: "menu" | "project" | "delete"; onKind: (k: "menu" | "project" | "delete") => void; onClose: () => void; running: boolean; anchor: HTMLDivElement | null }) {
  const ref = useRef<HTMLDivElement>(null);
  // The rows few people need wait behind More…, which shows them in place and moves the keyboard to the first of them.
  // They are open from the start while memory is off for the chat, so that it can be seen.
  const [rest, setRest] = useState(!!cv.memoryOff);
  const firstOfRest = useRef<HTMLButtonElement>(null), unfolded = useRef(false);
  useEffect(() => { if (rest && unfolded.current) firstOfRest.current?.focus(); }, [rest]);
  // Counts the delete confirmation's loads: what it lists changes its height, so the menu is placed again.
  const [loaded, setLoaded] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor) return;
    const a = anchor.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(window.innerWidth - box.width - 4, a.right - box.width))}px`;
    el.style.top = `${Math.max(4, Math.min(window.innerHeight - box.height - 4, a.bottom))}px`;
  }, [anchor, kind, loaded, rest, s.contexts]);
  // Arrow keys, Escape, and focus back on the row's button when the menu goes, however it goes.
  useFocusScope(ref, { menu: true, autofocus: false, onEscape: onClose });
  useEffect(() => { (ref.current?.querySelector("button:not(:disabled), input") as HTMLElement | null)?.focus(); }, [kind]);
  useEffect(() => {
    if (kind === "project" && s.contexts === null) void c.loadContexts();
  }, [kind]);
  const done = (fn: () => unknown) => () => {
    void fn();
    onClose();
  };
  const archive = async () => {
    try {
      await c.archive(cv.id, !cv.archived);
      if (!cv.archived) onArchived?.(cv);
    } catch (e) { c.set({ error: e instanceof Error ? e.message : String(e) }); }
  };
  const choices = s.contexts ?? [];
  const door = useContext(TeamDoor);
  return createPortal(
    <>
      <div aria-hidden="true" onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 34 }} /* style-ok: under the row menu (35), over the list */ />
      <div ref={ref} role="menu" aria-label={`Actions for ${cv.title}`} class="rowmenu">
        {kind === "menu" && (
          <>
            <button type="button" role="menuitem" class="mrow" onClick={done(() => pinChat(c, cv.id, !cv.pinned))}><span class="l"><Icon name="pin" size={14} />{cv.pinned ? "Unpin" : "Pin to top"}</span></button>
            <button type="button" role="menuitem" class="mrow" title="Or press F2 on the chat, or double-click its name" onClick={() => { onClose(); c.startRename(cv.id); }}><span class="l"><Icon name="edit" size={14} />Rename</span></button>
            <button type="button" role="menuitem" class="mrow" onClick={done(() => openNotesFromChat(c, cv))}><span class="l"><Icon name="note" size={14} />{NOTES_FROM_CHAT_LABEL}</span></button>
            {door?.scope.capabilities.canWrite && !kindRefusal(cv) && <button type="button" role="menuitem" class="mrow" onClick={done(() => door.share(cv.id))}><span class="l"><Icon name="share" size={14} />Share with {door.team}…</span></button>}
            <button type="button" role="menuitem" class="mrow" onClick={done(() => copyChatLink(c, cv.id))}><span class="l"><Icon name="link" size={14} />Copy link</span></button>
            <button type="button" role="menuitem" class="mrow" onClick={done(() => sendChat(c, cv))}><span class="l"><Icon name="send" size={14} />{SEND_TO}</span></button>
            {mayGoOnTask(cv, s.runs) && <button type="button" role="menuitem" class="mrow" onClick={done(() => chatOnTask(c, cv))}><span class="l"><Icon name={TASK_LINK_ICON} size={14} />{TASK_LINK_LABEL}</span></button>}
            <button type="button" role="menuitem" class="mrow" onClick={() => onKind("project")}><span class="l"><Icon name="folder" size={14} />{cv.project ? `Project: ${cv.project}` : "Move to project…"}</span></button>
            {rest ? <>
              <button type="button" role="menuitem" class="mrow" ref={firstOfRest} onClick={done(() => exportChatFromList(c, cv))}><span class="l"><Icon name="download" size={14} />Export as Markdown</span></button>
              <button type="button" role="menuitem" class="mrow" aria-checked={!cv.memoryOff} onClick={done(() => c.setMemoryOff(cv.id, !cv.memoryOff))}><span class="l"><Icon name={cv.memoryOff ? "eye" : "eyeoff"} size={14} />{cv.memoryOff ? "Memory is off here: turn on" : "Don't remember in this chat"}</span></button>
            </> : <button type="button" role="menuitem" class="mrow" aria-expanded={false} onClick={() => { unfolded.current = true; setRest(true); }}><span class="l"><Icon name="more" size={14} />More…</span></button>}
            <button type="button" role="menuitem" class="mrow" onClick={done(archive)}><span class="l"><Icon name="box" size={14} />{cv.archived ? "Unarchive" : "Archive"}</span></button>
            <button type="button" role="menuitem" class="mrow danger" onClick={() => onKind("delete")}><span class="l"><Icon name="trash" size={14} />Delete…</span></button>
            {/* The rows under a day do not repeat the date; a screen reader hears it on the row. */}
            <span class="rowmenu-when" aria-hidden="true">{lastUsed(cv.updatedAt)}</span>
          </>
        )}
        {kind === "project" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)", padding: "var(--sp-15)", maxHeight: 300, overflowY: "auto" }}>
            <div class="menu-head" style={{ padding: "0 var(--sp-05)" }}>Project</div>
            <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "0 var(--sp-05) var(--sp-1)" }}>The chat's tools and memory use the project you pick.</div>
            {s.contexts === null && <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-1)" }}>Projects are not available on this host.</div>}
            {choices.length === 0 && s.contexts !== null && <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-1)" }}>There are no projects yet. Make one in Mini's sidebar.</div>}
            {choices.map((w) => (
              <div key={w.workspace}>
                <div class="menu-head" style={{ padding: "var(--sp-1) var(--sp-05) 0", fontSize: "var(--fs-meta)" }}>{w.workspaceName}{w.org ? " · organisation" : ""}</div>
                {w.projects.map((p) => (
                  <button key={p.id} type="button" role="menuitemradio" aria-checked={cv.projectId === p.id} class="mrow" onClick={done(() => c.setProject(cv.id, { workspace: w.workspace, project: p.id, name: p.name }))}>
                    <span class="l"><Icon name="folder" size={14} />{p.name}</span>{cv.projectId === p.id && <Icon name="check" size={14} />}
                  </button>
                ))}
              </div>
            ))}
            {cv.project && <button type="button" role="menuitem" class="mrow" onClick={done(() => c.setProject(cv.id, null))}><span class="l">No project</span></button>}
          </div>
        )}
        {kind === "delete" && <DeleteConfirm c={c} cv={cv} running={running} onClose={onClose} onLoaded={() => setLoaded((n) => n + 1)} onArchive={cv.archived ? undefined : () => void archive()} />}
      </div>
    </>, document.body
  );
}

function ChatNameEditor({ c, cv }: { c: Controller; cv: ConversationSummary }) {
  type Phase = "editing" | "saving" | "unconfirmed";
  const [phase, paintPhase] = useState<Phase>("editing");
  const currentPhase = useRef<Phase>("editing");
  const setPhase = (next: Phase) => { currentPhase.current = next; paintPhase(next); };
  const name = useRef<HTMLInputElement>(null);
  const initial = useRef(cv.title).current;
  const workspace = useRef(c.mini.context?.workspace).current;
  const composing = useRef(false);
  const active = useRef(true);
  // `autoFocus` alone does nothing in a page that already had a focus.
  useLayoutEffect(() => { name.current?.focus(); name.current?.select(); return () => { active.current = false; }; }, []);
  const here = () => active.current && c.state.renaming === cv.id && c.mini.context?.workspace === workspace;
  const close = () => {
    if (!here()) return;
    active.current = false;
    c.startRename(undefined);
  };
  const save = async (explicit: boolean) => {
    if (!here() || composing.current || currentPhase.current === "saving" ||
        (!explicit && currentPhase.current === "unconfirmed")) return;
    const next = name.current?.value;
    if (next === undefined) return;
    if (!explicit && next === initial) { close(); return; }
    setPhase("saving");
    try {
      await c.rename(cv.id, next);
      close();
    } catch {
      if (here()) setPhase("unconfirmed");
    }
  };
  return (
    <form style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)", padding: "0 var(--sp-15)" }}
      onSubmit={(e) => { e.preventDefault(); void save(true); }}>
      <input ref={name} class="inp" aria-label="Chat name" defaultValue={initial} autoFocus readOnly={phase === "saving"}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onBlur={() => void save(false)} onKeyDown={(e) => {
          if (composing.current || e.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape" && currentPhase.current !== "saving") { e.stopPropagation(); close(); }
        }} style={{ height: 24, width: "100%" }} />
      {phase === "saving" && <span class="muted" role="status">Saving chat name…</span>}
      {phase === "unconfirmed" && <>
        <span role="alert" class="muted">Could not confirm the chat name. Your edit is still here.</span>
        <Button type="submit" size="sm" style={{ alignSelf: "flex-start" }}>Retry rename</Button>
      </>}
    </form>
  );
}

/** When a chat was last used, as short as it can be said. */
function ShortAgo({ at }: { at: number }) {
  // `ago` counts hours: the night before last is still "Yesterday" to it. By the calendar, as the list's headings are, it is a weekday.
  const said = ago(at);
  const day = new Date(at), old = day.getFullYear() !== new Date().getFullYear() && daysBetween(at, Date.now()) > 180;
  // "Nov 19" for a chat of the year before would read as last month's.
  if (old) return <span title={day.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}>{day.toLocaleDateString(undefined, { month: "short", year: "numeric" })}</span>;
  const full = said === YESTERDAY && daysBetween(at, Date.now()) > 1 ? dayLabel(at) : said;
  // "20m" and "2h": the name beside it needs the room more. A screen reader hears it whole.
  const short = full === "Just now" ? "now" : full.replace(/^(\d+) (m|h)\w* ago$/, "$1$2").replace(/ ago$/, "");
  return short === full ? <span>{full}</span> : <span title={full}><span aria-hidden="true">{short}</span><span class="visually-hidden">{full}</span></span>;
}

/**
 * The line under a chat's name while there is something to follow: what it waits on the person for, the step it is on, or a bot's
 * own trouble. Nothing for a chat at rest: its name says enough.
 */
function followLine(s: UiState, cv: ConversationSummary): string | undefined {
  if (cv.archived) return undefined;
  const st: BotStanding = botStanding(s, cv);
  if (st.state === "working" || st.state === "thinking") return st.activity ?? botStateLine(st);
  // "Needs you" alone is what the heading over it says.
  if (st.state === "needs-you") return st.why === "needs-you" ? undefined : botStateLine(st);
  return cv.bot && (st.state === "trouble" || st.state === "paused") ? botStateLine(st) : undefined;
}

/** A bot's second line while there is nothing to follow: the last thing it wrote, or what it is for until it has written something. */
const botLine = (cv: ConversationSummary): string | undefined =>
  cv.bot && !cv.archived ? cv.botSaid || cv.botIdentity?.tagline?.trim() || cv.botRole?.trim() || undefined : undefined;

/**
 * What a row has no room for, on a card beside it when the pointer rests there or the keyboard stays: the whole name, what is going
 * on, where the chat belongs and when it was last used.
 */
function RowCard({ cv, line, state, branches }: { cv: ConversationSummary; line: string | undefined; state: string; branches: number }) {
  const facts = [
    cv.project || cv.projectId,
    cv.forkOf && `Forked from ${cv.forkOf.title}`,
    cv.worktree && `Works on ${cv.worktree.branch}`,
    branches > 1 && `${branches} branches`,
    cv.archived && "Archived",
  ].filter(Boolean);
  const role = cv.bot ? cv.botIdentity?.tagline?.trim() || cv.botRole?.trim() : undefined;
  return <>
    <span class="mini-hovercard-title" dir="auto">{cv.title}</span>
    {role && role !== line && <span class="ag-card-dim">{role}</span>}
    {(line || state) && <span class="ag-card-line">{line || state}</span>}
    {facts.map((f) => <span key={String(f)} class="ag-card-dim">{f}</span>)}
    <span class="ag-card-dim">{lastUsed(cv.updatedAt)}</span>
  </>;
}

/** Whether a row's words are cut, so that its card has something to add. */
const isCut = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>(".t, .conv-line")].some((el) => el.scrollWidth > el.clientWidth + 1);

/** PROTOTYPE: three looks to choose from. "faces": bots as faces, chats as two lines; "page": plain type; "cards": groups as cards. */
export type ListLook = "faces" | "page" | "cards";
function useListLook(c: Controller): ListLook | undefined {
  const [look, setLook] = useState<ListLook | undefined>((globalThis as { listLook?: ListLook }).listLook);
  useEffect(() => {
    const read = () => void c.mini.kv?.get<ListLook>("ui:list-look").then((v) => { if (v) setLook(v); }).catch(() => undefined);
    read();
    const t = setInterval(read, 1000);
    return () => clearInterval(t);
  }, [c]);
  return look;
}
/** A colour of its own for each project, the same every time. */
const tintOf = (name: string) => [...name].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7) % 8;

/** What the heading over a row already says of it: only a screen reader hears it again, and the title gets the room. */
type Under = "status" | "day" | undefined;

const ConvRow = memo(function ConvRow({ look, edge, gap, c, s, cv, under, inProject, last, onPicked, onArchived }: { look?: ListLook; edge?: string; gap?: boolean; c: Controller; s: UiState; cv: ConversationSummary; under?: Under; /** It hangs on its project's line. */ inProject?: boolean; /** The last one there: the line ends at it. */ last?: boolean; onPicked?: () => void; onArchived?: (cv: ConversationSummary) => void }) {
  const [menu, setMenu] = useState<RowMenuState>();
  const row = useRef<HTMLDivElement>(null);
  const archive = () => { void c.archive(cv.id, true).then(() => onArchived?.(cv)).catch((e: unknown) => c.set({ error: e instanceof Error ? e.message : String(e) })); };
  const sess = s.sessions[cv.id];
  // A run held only on a sub-agent that waits on the person needs you (`shownRunStatus`), as its chat's pill says.
  const live = sess?.running ? (sess.waiting ? "waiting-slot" : (shownRunStatus(s, s.runs[sess.runId ?? ""]) ?? "running")) : cv.lastStatus;
  const [label, cls] = live === "waiting-slot" ? ["Queued", "working"] : LIST_STATUS[live ?? ""] ?? ["", ""];
  const current = s.conv?.id === cv.id;
  const unread = !!cv.unread && !current;
  // The open chat's own branches are newer than the list's summary of it.
  const branchCount = (current ? s.conv?.branches?.length : undefined) ?? cv.branchCount ?? 0;
  const renaming = c.state.renaming === cv.id;
  // Its run is over and only its session is still closing: there is nothing more to follow, and "Thinking" beside a new answer is untrue.
  const over = !!sess?.running && cls !== "working" && cls !== "needs";
  const follow = renaming || over ? undefined : followLine(s, cv);
  const line = follow ?? (renaming ? undefined : botLine(cv) ?? (look === "faces" ? cv.botSaid : undefined));
  const tag = look && look !== "cards" && !cv.bot ? cv.project : undefined;
  // The line under the name says that it works or waits, and only today's chats show when: the rest have a day over them, or are
  // pinned, a bot's or a project's, where the name matters more than the date. The words stay for a screen reader.
  const said = under === "status" || (under === "day" && !cls) || (!cls && !under && !cv.bot && !cv.archived && daysBetween(cv.updatedAt, Date.now()) > 0) || (!!follow && cls !== "failed" && live !== "waiting-slot");
  const card = useHoverCard({ id: `chat-${cv.id}`, disabled: !!menu || renaming });
  /** A short name with nothing behind it needs no card. */
  const worth = (row: HTMLElement) => !!(cv.bot || cv.forkOf || cv.worktree || branchCount > 1 || (cv.project && !inProject)) || isCut(row);
  // A bot's trouble is on its face and in the line under its name: its row's end keeps the time.
  const told = !!cv.bot && !!follow && cls === "failed";
  return (
    <div ref={row} data-flip-key={cv.id} data-edge={edge} data-gap={gap || undefined} class={["row", unread && "unread", cv.bot && "is-bot", under === "status" && "wants", told && "trouble", inProject && "in-project", inProject && last && "last"].filter(Boolean).join(" ")} aria-current={current ? "page" : undefined} onContextMenu={(e) => { e.preventDefault(); setMenu({ id: cv.id, kind: "menu" }); }}>
      {renaming ? (
        <ChatNameEditor c={c} cv={cv} />
      ) : (
        <button type="button" class="conv-open" aria-keyshortcuts="F2 Delete" aria-describedby={card.describedBy} {...card.props}
          onPointerEnter={(e) => { if (worth(e.currentTarget)) card.props.onPointerEnter(e); }} onFocus={(e) => { if (worth(e.currentTarget)) card.props.onFocus(e); }} onClick={() => { void c.open(cv.id); onPicked?.(); }}
          onDblClick={() => c.startRename(cv.id)}
          onKeyDown={(e) => { if (e.key === "F2" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); c.startRename(cv.id); }
            // Delete (Backspace on a Mac keyboard) asks; nothing goes until the question is answered.
            else if ((e.key === "Delete" || e.key === "Backspace") && !e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); setMenu({ id: cv.id, kind: "delete" }); } }}>
          {cv.bot && <BotFace s={s} bot={cv} size="md" />}
          <span class="conv-body">
            <span class="t">{cv.title}</span>
            {(line || tag) && <span class="conv-line">{tag && <span class="conv-tag" data-tint={tintOf(tag)}>{tag}</span>}{line}</span>}
          </span>
          {look && cv.pinned && <span class="conv-pin" role="img" aria-label="Pinned"><Icon name="pin" size={12} /></span>}
          {look === "cards" && under === "status" && <span class="conv-answer" aria-hidden="true">Answer</span>}
          {cv.forkOf && <span class="ag-fork-badge" role="img" aria-label={`Forked from ${cv.forkOf.title}${cv.worktree ? " · shares worktree" : ""}`} ><Icon name="copy" size={12} /></span>}
          {branchCount > 1 && <span class="ag-fork-badge" role="img" aria-label={`${branchCount} branches`}><Icon name="branch" size={12} />{branchCount}</span>}
          {cv.worktree && <span class="ag-fork-badge ag-wt-badge" role="img" aria-label={`Worktree on ${cv.worktree.branch}`}><Icon name="branch" size={12} /></span>}
          {((cls === "failed" && !told) || (cls === "needs" && under !== "status")) && <span class={`ag-status-dot ${cls === "failed" ? "failed" : "waiting"}`} aria-hidden="true" />}
          {cls === "working" && !cv.bot && <span class="conv-spin" aria-hidden="true"><Spinner size={12} label="" /></span>}
          {unread && !cls && <span class="ubadge" role="img" aria-label="Unread: finished or needs you since you last looked" />}
          <span class={`status ${told ? "" : cls}${said ? " visually-hidden" : ""}`}>{cls && !told ? label : <ShortAgo at={cv.updatedAt} />}</span>
        </button>
      )}
      {/* The one thing done to many chats in a row has a button of its own, for a pointer; everybody has it in the row's menu. A bot is
          somebody and a chat at work or waiting is not done with, so theirs is in the menu only. */}
      {!renaming && !cv.bot && !cv.archived && !cls.match(/needs|working/) && <span class="put-away"><IconButton icon="box" size={14} label={`Archive chat ${cv.title}`} title="Archive" onClick={archive} /></span>}
      {!renaming && <span class="del"><IconButton icon="more" size={14} label={`Actions for chat ${cv.title}`} haspopup="menu" expanded={!!menu} onClick={() => setMenu({ id: cv.id, kind: "menu" })} /></span>}
      {card.open && card.anchor && card.describedBy && <HoverCard anchor={card.anchor} id={card.describedBy} beside fits={line ?? ""}><RowCard cv={cv} line={line} state={label} branches={branchCount} /></HoverCard>}
      {menu && <RowMenu c={c} s={s} cv={cv} kind={menu.kind} onKind={(kind) => setMenu({ id: cv.id, kind })} onClose={() => setMenu(undefined)} onArchived={onArchived} running={!!sess?.running} anchor={row.current} />}
    </div>
  );
}, (prev, next) => {
  if (prev.look !== next.look || prev.edge !== next.edge || prev.gap !== next.gap || prev.c !== next.c || prev.cv !== next.cv || prev.under !== next.under || prev.inProject !== next.inProject || prev.last !== next.last || prev.onPicked !== next.onPicked || prev.onArchived !== next.onArchived) return false;
  const id = next.cv.id;
  const prevCur = prev.s.conv?.id === id;
  const nextCur = next.s.conv?.id === id;
  if (prevCur !== nextCur) return false;
  if (nextCur && (prev.s.conv?.branches?.length ?? 0) !== (next.s.conv?.branches?.length ?? 0)) return false;
  const prevSess = prev.s.sessions[id];
  const nextSess = next.s.sessions[id];
  if (prevSess !== nextSess) return false;
  if (nextSess?.running) {
    const rId = nextSess.runId ?? "";
    if (prev.s.runs[rId]?.status !== next.s.runs[rId]?.status) return false;
  }
  // The step a chat is on is a line of its row, so that row is drawn again with it, and no other.
  if ((nextSess?.running || next.cv.lastStatus === "running" || next.cv.lastStatus === "waiting" || next.cv.bot) && followLine(prev.s, prev.cv) !== followLine(next.s, next.cv)) return false;
  if ((prev.s.renaming === id) !== (next.s.renaming === id)) return false;
  if (prev.s.contexts !== next.s.contexts) return false;
  if (next.cv.bot) {
    if (prev.s.botPictures?.[id]?.src !== next.s.botPictures?.[id]?.src) return false;
    if (botActivity(prev.s, prev.cv) !== botActivity(next.s, next.cv)) return false;
  }
  return true;
});

/** How long the note about an archived chat stays, unless the pointer or the keyboard is on it. */
const ARCHIVED_NOTE_MS = 10_000;

/** Says that a chat was archived, under the list its row left, and puts it back (pinned again, if it was). */
function ArchivedNote({ c, cv, onDone, onLeave }: { c: Controller; cv: ConversationSummary | undefined; onDone: () => void; /** The note goes with the keyboard on it: focus goes to the chat's row, or near it. */ onLeave: (id: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const holds = () => !!el.current?.contains(document.activeElement);
  useEffect(() => {
    if (!cv) return;
    setBusy(false);
    const timer = setInterval(() => { if (!el.current?.matches(":hover") && !holds()) onDone(); }, ARCHIVED_NOTE_MS);
    return () => clearInterval(timer);
  }, [cv]);
  const undo = async () => {
    if (!cv || busy) return;
    setBusy(true);
    try {
      await c.archive(cv.id, false);
      if (cv.pinned) await c.pin(cv.id, true);
      onLeave(cv.id);
      onDone();
    } catch (e) {
      setBusy(false);
      c.set({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  // The region stays while it is empty, so a screen reader hears the words that arrive in it.
  const region = useRef<HTMLDivElement>(null);
  useMakesRoom(region, cv?.id ?? "");
  return (
    <div ref={region} role="status" class="ag-archived-note">
      {cv && <div ref={el}>
        <span title={cv.title}>Archived “{cv.title}”</span>
        <Button size="sm" label={`Undo archiving ${cv.title}`} onClick={() => void undo()}>Undo</Button>
        <IconButton icon="x" size={12} label="Dismiss" onClick={() => { onLeave(cv.id); onDone(); }} />
      </div>}
    </div>
  );
}

const CHAT_FILTERS: [ChatFilter, string][] = [["all", "All"], ["bots", "Bots"], ["running", "Running"], ["needs", "Needs you"], ["unread", "Unread"], ["kept", "Kept"]];

/** Is a chat stopped on the person: an approval or a question it cannot go on without? */
type LiveView = Pick<UiState, "conv"> & Partial<Pick<UiState, "sessions" | "runs">>;
/** The list's own record of a chat lags its live run, so a run going in this window is asked first, as the chat's row does. */
const needsYou = (s: LiveView, x: ConversationSummary) => {
  if (x.archived) return false;
  const sess = s.sessions?.[x.id];
  const live = sess?.running && !sess.waiting ? s.runs?.[sess.runId ?? ""] : undefined;
  return (live ? shownRunStatus(s as Pick<UiState, "sessions" | "runs">, live) : x.lastStatus) === "waiting";
};

/**
 * How many chats want the person: those waiting on them, and those that finished unseen (the open chat is never unseen).
 * The chat list's "Needs you" chip counts every chat it lists, the open one too; with `openChat: false` the open chat is
 * left out of the waiting count as well, for a count shown beside the chat itself, whose own approval card already asks.
 */
export function attention(s: Pick<UiState, "convs"> & LiveView, { openChat = true }: { openChat?: boolean } = {}): { needs: number; unread: number } {
  let needs = 0;
  let unread = 0;
  for (const x of s.convs) {
    if (x.archived) continue;
    if (needsYou(s, x)) {
      if (openChat || s.conv?.id !== x.id) needs++;
    } else if (x.unread && s.conv?.id !== x.id) unread++;
  }
  return { needs, unread };
}

/** Does a chat pass the navigator's filter? */
export function matchesFilter(s: Pick<UiState, "sessions" | "conv"> & LiveView, x: ConversationSummary, f: ChatFilter): boolean {
  if (f === "bots") return !!x.bot;
  // Kept lists answers, not chats (KeptAnswers.tsx).
  if (f === "kept") return false;
  // A chat stopped on the person is still mid-run, so it is under Running too; "Needs you" is only those.
  if (f === "needs") return needsYou(s, x);
  if (f === "running") return !!s.sessions[x.id]?.running || x.lastStatus === "running" || x.lastStatus === "waiting";
  if (f === "unread") return !!x.unread && s.conv?.id !== x.id;
  return true;
}

/** Beside a found chat: when it was last used, and that it is archived, which is why the list did not show it. */
function HitWhen({ cv }: { cv: ConversationSummary | undefined }) {
  return cv ? <span class="status">{cv.archived && "Archived · "}<ShortAgo at={cv.updatedAt} /></span> : null;
}

/** A heading of the list and the chats under it: a day in words, or a project (`project` is its key). */
interface ListGroup { title: string; list: ConversationSummary[]; project?: string }

/**
 * The chats that are neither waiting, pinned nor bots: those of no project under the days they were last used, and each project
 * after the day of its newest chat. A project used today stands near the top however old the rest of the list is, and one left
 * alone sinks with its day.
 */
export function listGroups(loose: readonly ConversationSummary[], projects: ReadonlyMap<string, ConversationSummary[]>, now = Date.now()): ListGroup[] {
  const newest = (list: readonly ConversationSummary[]) => Math.max(...list.map((x) => x.updatedAt));
  const days = chatDays(loose, now);
  const byDay = chatDays([...projects.entries()].map(([project, list]) => ({ project, list, updatedAt: newest(list) })).sort((a, b) => b.updatedAt - a.updatedAt), now);
  return DAY_TITLES.flatMap((title): ListGroup[] => [
    ...days.filter((d) => d.title === title),
    ...(byDay.find((d) => d.title === title)?.list ?? []).map(({ project, list }) => ({ title: list[0]?.project || list[0]?.projectId || "", list, project })),
  ]);
}

/** The shape of the list while it is read, so nothing jumps when it comes. */
function ListWaiting() {
  return <div class="ag-list-waiting" aria-hidden="true">{[72, 54, 84, 63, 48].map((w) => <Skeleton key={w} width={`${w}%`} />)}</div>;
}

/** How many rows the chat list draws at a time (more than fit a tall window), and how near the last of them the keyboard brings more. */
const LIST_ROWS = 60, LIST_AHEAD = 8;

/** Where the folded projects of the list are kept, on this device. */
const FOLDS_KEY = "ui:list-folds";
/** Pinned, Bots and the days are folded under a name no project's key has. */
const foldKey = (title: string) => `#${title}`;
/** Most folded groups remembered. */
const MAX_FOLDS = 100;

/** The groups whose chats are folded away: a project by its key, any other group by `foldKey`. Kept in the app's own storage; without it, for as long as the list is open. */
function useFolds(c: Controller): [ReadonlySet<string>, (key: string, open: boolean) => void] {
  const [folds, setFolds] = useState<ReadonlySet<string>>(new Set());
  const kv = c.mini.kv;
  useEffect(() => {
    let here = true;
    void kv?.get<unknown>(FOLDS_KEY).then((kept) => { if (here && Array.isArray(kept)) setFolds(new Set(kept.filter((k): k is string => typeof k === "string"))); }).catch(() => undefined);
    return () => { here = false; };
  }, [c]);
  return [folds, (key, open) => {
    const next = new Set(folds);
    if (open) next.delete(key); else next.add(key);
    setFolds(next);
    void kv?.set(FOLDS_KEY, [...next].slice(-MAX_FOLDS)).catch(() => undefined);
  }];
}

/** The page beside the list, when it is not a chat. */
export type ListPlace = "tasks" | "bots" | "shared";

/** New chat, and beside it the other ways to start one. */
function StartRow({ look, c, onPicked, onNewWorktree }: { look?: ListLook; c: Controller; onPicked?: () => void; onNewWorktree?: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const more = useRef<HTMLSpanElement>(null);
  const close = () => setAt(undefined);
  const open = () => { const r = more.current?.getBoundingClientRect(); if (r) setAt({ x: Math.max(8, r.right - 240), y: r.bottom + 4 }); };
  return (
    <div class="ag-start">
      <button type="button" class="ag-new" aria-label="New chat" title={`New chat (${keyLabel("mod+shift+o")})`} onClick={() => { c.newChat(); onPicked?.(); }}>
        <span class="ag-new-plus" aria-hidden="true"><Icon name="plus" size={look === "cards" ? 14 : 12} /></span>{look === "faces" || look === "page" ? "New" : "New chat"}
      </button>
      {onNewWorktree && c.mini.git && <span ref={more} class="ag-start-more"><IconButton icon="down" size={14} label="More ways to start" haspopup="menu" expanded={!!at} onClick={() => (at ? close() : open())} /></span>}
      {at && <Popover x={at.x} y={at.y} width={240} label="More ways to start" onClose={close}>
        <MenuItem icon="branch" onClick={() => { close(); onNewWorktree?.(); }}>New chat with its own branch and folder</MenuItem>
        <MenuItem icon="download" onClick={() => { close(); c.set({ importChats: true }); }}>Import chats</MenuItem>
      </Popover>}
    </div>
  );
}

export function ConvList({ c, s, onTasks, tasksOpen, onNewBot, onPicked, onNewWorktree, onBots, onShared, place }: { c: Controller; s: UiState; onTasks?: () => void; tasksOpen?: boolean; onNewBot?: () => void; onPicked?: () => void; onNewWorktree?: () => void; /** Opens the page with every bot. */ onBots?: () => void; /** Opens the team's shared chats; only in a team. */ onShared?: () => void; place?: ListPlace | undefined }) {
  const [q, setQ] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [composing, setComposing] = useState(false);
  const composingNow = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const look = useListLook(c);
  const chatRows = useRovingRows(".row, .hit, .list-head.toggle");
  const panel = useRef<HTMLElement>(null);
  useArrive(panel);
  // The chat just archived here, as its row was: said at the foot of the list, with Undo.
  const [archivedNow, setArchivedNow] = useState<ConversationSummary>();
  // Enter in the search box opens the first match. Pressed before the matches are in, it waits for them (the search it
  // was pressed for); more typing, or leaving the box, takes it back.
  const enterFor = useRef<string>();
  const [project, setProject] = useState("");
  const [folds, setFold] = useFolds(c);
  // What narrows the list waits behind one button; while something does, it stays in sight.
  const [filtering, setFiltering] = useState(false);
  const filterId = useId();
  const onSearch = (v: string) => { enterFor.current = undefined; setQ(v); clearTimeout(timer.current); };
  const projectKey = (x: ConversationSummary) => x.projectId && x.projectWorkspace ? JSON.stringify([x.projectWorkspace, x.projectId]) : x.project || x.projectId || "";
  const filter: ChatFilter = s.chatFilter ?? "all";
  const canFilter = typeof c.setChatFilter === "function";
  const want = attention(s);
  // A filter that would show nothing is left out, unless it is the one chosen (docs/dev/SIMPLE_FIRST.md, rule 3). Bots stays:
  // with none, it is where the first one is made.
  const filled = new Set(CHAT_FILTERS.map(([f]) => f).filter((f) => s.convs.some((x) => !x.archived && matchesFilter(s, x, f))));
  // Which chats those are: the list below is made again when one starts or stops waiting, not on every token.
  const needing = want.needs ? s.convs.filter((x) => needsYou(s, x)).map((x) => x.id).join() : "";
  const today = dayKey(Date.now());
  // One pass over the chats, redone only when the list, the sessions, the open chat or a filter changes: not on every
  // streamed token, which re-renders this list with the same inputs.
  const openId = s.conv?.id;
  const list = useMemo(() => {
    const projects = new Map<string, string>();
    const active: ConversationSummary[] = [], waiting: ConversationSummary[] = [], bots: ConversationSummary[] = [], pinned: ConversationSummary[] = [], archived: ConversationSummary[] = [];
    const eligible: string[] = [];
    const projectChats = new Map<string, ConversationSummary[]>();
    const loose: ConversationSummary[] = [];
    const byId = new Map<string, ConversationSummary>();
    const scope = { sessions: s.sessions, runs: s.runs, conv: openId === undefined ? undefined : { id: openId } } as Pick<UiState, "sessions" | "conv" | "runs">;
    for (const x of s.convs) {
      byId.set(x.id, x);
      const key = projectKey(x);
      const projectName = x.project || x.projectId;
      if (projectName) projects.set(key, projectName);
      if ((project && key !== project) || !matchesFilter(scope, x, filter)) continue;
      if (!x.archived || s.showArchived) eligible.push(x.id);
      if (x.archived) archived.push(x);
      else active.push(x);
      if (x.archived) continue;
      if (needsYou(scope, x)) waiting.push(x);
      else if (x.bot) bots.push(x);
      else if (x.pinned) pinned.push(x);
      else {
        const g = key ? projectChats.get(key) : loose;
        if (g) g.push(x); else projectChats.set(key, [x]);
      }
    }
    // Sorted, so a chat moving up the list while it runs does not search again (and flicker the results).
    const eligibleKey = [...eligible].sort().join("\n");
    return {
      projects: [...projects.entries()], active, waiting, bots, pinned, archived, eligible, eligibleKey, byId,
      groups: listGroups(loose, projectChats),
    };
  }, [s.convs, s.sessions, openId, project, filter, needing, today, s.showArchived]);
  const { projects, active, waiting, bots, pinned, archived, eligible, eligibleKey, groups, byId } = list;
  // Kept answers whose chat is still here, and in the project picked above. Archived chats count: the mark was the person's.
  const chatOf = new Map(s.convs.map((x) => [x.id, x]));
  const kept = (s.keptAnswers ?? []).filter((k) => { const x = chatOf.get(k.chat); return x && (!project || projectKey(x) === project); });
  if (kept.length) filled.add("kept");
  const running = Object.values(s.sessions).filter((x) => x.running).length;
  const listRead = s.convs.length === 0 ? s.chatListRead : undefined;
  const missingProject = s.ready && !s.chatListRead && !!project && !projects.some(([key]) => key === project);
  let unlistedOption = "project-not-listed";
  if (missingProject) {
    // Keep the exact filter in state, not in the generic option. Legacy project keys can be plain names.
    const keys = new Set(projects.map(([key]) => key));
    while (keys.has(unlistedOption)) unlistedOption += "-";
  }
  useEffect(() => {
    if (listRead || composing) return;
    timer.current = setTimeout(() => { if (!composingNow.current) void c.runSearch(q, eligible); }, 200);
    return () => clearTimeout(timer.current);
  }, [c, q, eligibleKey, listRead, composing]);
  const query = q.trim();
  const search = s.search.query === query && s.search.scopeKey === eligibleKey ? s.search : undefined;
  const currentSearch = () => !composingNow.current && search !== undefined && c.state.search === search && searchInput.current?.value.trim() === query;
  // What a search with no match did not look through, and the way to look there too.
  const leftOut = filter !== "all" || project ? { why: "Only the chats picked above were searched.", action: "Search all chats" }
    : !s.showArchived && archived.length ? { why: "Archived chats were not searched.", action: "Search archived chats too" } : undefined;
  const searchAll = () => {
    if (filter !== "all") c.setChatFilter("all");
    setProject("");
    c.setShowArchived(true);
    // The button goes as the search starts again: the keyboard goes on in the search box.
    searchInput.current?.focus();
  };
  const openHit = (id: string) => { void c.open(id); onPicked?.(); };
  useEffect(() => {
    const top = enterFor.current === query && currentSearch() ? search?.hits : undefined;
    if (!top) return;
    enterFor.current = undefined;
    if (top[0] && document.activeElement === searchInput.current) openHit(top[0].id);
  }, [search]);
  const searchKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composingNow.current || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === "ArrowDown") {
      // To the first chat, past the heading over it (one Up from there, to fold the group); a list of folded groups starts at a heading.
      const first = chatRows.current?.querySelector<HTMLElement>(".conv-open, .hit") ?? chatRows.current?.querySelector<HTMLElement>(".list-head.toggle");
      if (!first) return;
      e.preventDefault();
      first.focus(BY_KEY);
    } else if (e.key === "Enter" && query) {
      e.preventDefault();
      if (filter === "kept") { chatRows.current?.querySelector<HTMLElement>(".hit")?.click(); return; }
      const top = currentSearch() ? search?.hits : undefined;
      if (top?.[0]) openHit(top[0].id);
      else if (!top) enterFor.current = query;
    }
  };
  /** Up from the first row goes back to the search box; everywhere else in the list it is the row above (`useRovingRows`). */
  const backToSearch = (e: KeyboardEvent) => {
    if (e.key !== "ArrowUp" || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!chatRows.current?.querySelector(".row, .hit, .list-head.toggle")?.contains(e.target as Node) || (e.target as Element).closest("input")) return;
    e.preventDefault();
    searchInput.current?.focus();
  };
  const retrySearch = () => {
    if (!search?.failed || !currentSearch()) return;
    clearTimeout(timer.current);
    void c.runSearch(query, eligible);
  };
  // A chat pinned, archived or deleted: its row travels or goes, and the rest close up. Another filter is another list.
  // A long list draws its first rows, and more as it is scrolled or walked to. A folded project's rows are not among them.
  // Folding a group puts away what is at rest: the open chat, a new one and one at work stay in sight under its name.
  const inSight = (x: ConversationSummary) => x.id === openId || !!x.unread || !!s.sessions[x.id]?.running || x.lastStatus === "running";
  const shownOf = (key: string, all: ConversationSummary[]) => (folds.has(key) ? all.filter(inSight) : all);
  const groupKey = (g: ListGroup) => g.project ?? foldKey(g.title);
  const flat = useMemo(() => {
    if (!look || look === "cards") return undefined;
    const rest = [...groups.flatMap((g) => g.list)].sort((a, b) => b.updatedAt - a.updatedAt);
    const days: { title: string; list: ConversationSummary[] }[] = [];
    for (const d of chatDays(rest, Date.now())) {
      const title = d.title === TODAY || d.title === YESTERDAY ? d.title : "Earlier", at = days.find((x) => x.title === title);
      if (at) at.list.push(...d.list); else days.push({ title, list: [...d.list] });
    }
    return { pinned: [...pinned].sort((a, b) => b.updatedAt - a.updatedAt), days };
  }, [look, groups, pinned]);
  const listed = query || composing || listRead || missingProject ? []
    : flat ? [...waiting, ...bots, ...flat.pinned, ...flat.days.flatMap((d) => shownOf(foldKey(d.title), d.list)), ...(s.showArchived ? archived : [])]
    : [...waiting, ...shownOf(foldKey("Pinned"), pinned), ...shownOf(foldKey("Bots"), bots), ...groups.flatMap((g) => shownOf(groupKey(g), g.list)), ...(s.showArchived ? archived : [])];
  useListMotion(chatRows, listed.map((x) => x.id), { view: `${filter}|${project}|${query}` });
  useScrollEdges(chatRows, `${listed.length}|${query}`);
  const [listBox, setListBox] = useState<HTMLElement | null>(null);
  useEffect(() => setListBox(chatRows.current), []);
  const chunk = useAutoChunk(listed.length, { initial: LIST_ROWS, step: LIST_ROWS, root: listBox, resetKey: `${filter}|${project}` });
  const order = new Map(listed.map((x, i) => [x.id, i]));
  const drawn = (list: ConversationSummary[]) => list.filter((x) => (order.get(x.id) ?? 0) < chunk.shown);
  /** The keyboard brings the next rows before it reaches the last one drawn. */
  const walked = (e: FocusEvent) => {
    const id = chunk.shown < listed.length && (e.target as Element | null)?.closest<HTMLElement>("[data-flip-key]")?.dataset.flipKey;
    if (id && (order.get(id) ?? -1) >= chunk.shown - LIST_AHEAD) chunk.loadMore();
  };
  const more = chunk.shown < listed.length && <div key={`more-${chunk.shown}`} ref={chunk.sentinelRef} aria-hidden="true" style={{ flex: "none", height: 1 }} />;
  const rowOf = (cv: ConversationSummary, under?: Under, inProject?: boolean, last?: boolean, edge?: string, gap?: boolean) => <ConvRow key={cv.id} look={look} edge={edge} gap={gap} c={c} s={s} cv={cv} under={under} inProject={inProject} last={last} onPicked={onPicked} onArchived={setArchivedNow} />;
  const edgeOf = (i: number, n: number) => (n === 1 ? "only" : i === 0 ? "first" : i === n - 1 ? "last" : "mid");
  /** Rows that say themselves what they are (a pin, a face): no heading, only air before them. */
  const bare = (all: ConversationSummary[], under?: Under) => drawn(all).map((cv, i, l) => rowOf(cv, under, false, false, edgeOf(i, l.length), i === 0));
  const headKey = (title: string) => ({ "data-flip-key": `head:${title}` });
  /** The chats that wait on the person: always all of them, so this group does not fold. */
  const waits = drawn(waiting);
  /** A group under its name, which folds it. A project's chats hang on a line from the folder. */
  const section = (title: string, all: ConversationSummary[], o: { under?: Under; project?: string } = {}) => {
    const key = o.project ?? foldKey(title), open = !folds.has(key), list = drawn(shownOf(key, all));
    if (!all.length || (open && !list.length)) return null;
    return (
      <>
        <SideHead class="list-head" icon={o.project ? "folder" : undefined} title={title} count={all.length} open={open} onToggle={(to) => setFold(key, to)} attrs={{ ...headKey(o.project ?? title), ...(o.project ? { "data-tint": String(tintOf(title)) } : {}) }} />
        {list.map((cv, i) => rowOf(cv, o.under, !!o.project && !look, !!o.project && i === list.length - 1, edgeOf(i, list.length)))}
      </>
    );
  };
  const narrowed = filter !== "all" || !!project;
  const filtersShown = filtering || narrowed;
  const clearFilters = () => { if (filter !== "all") c.setChatFilter("all"); setProject(""); setFiltering(false); };
  const chips = CHAT_FILTERS.filter(([f]) => f === "all" || f === "bots" || f === filter || filled.has(f));
  const places = onTasks || onBots || onShared || onNewBot;
  return (
    <nav ref={panel} data-look={look} class="ag-list" aria-label="Chats" data-mini-region="chat-list" data-mini-region-label="Chat list">
      <div class="ag-list-top">
        {look === "page" && <h2 class="ll-title">Chats</h2>}
        <StartRow look={look} c={c} onPicked={onPicked} onNewWorktree={onNewWorktree} />
        {places && look && (
          <div class="ll-places">
            {onTasks && <button type="button" class="ll-place" data-of="tasks" aria-current={(tasksOpen ?? place === "tasks") ? "page" : undefined} onClick={onTasks}><span class="ll-icon" aria-hidden="true"><Icon name="list" size={14} /></span><span class="ll-word">Tasks</span>{running > 1 ? <span class="ll-n">{running}{look === "cards" && " running"}</span> : look === "cards" && <span class="ll-n">0 running</span>}</button>}
            {onBots && <button type="button" class="ll-place" data-of="bots" aria-current={place === "bots" ? "page" : undefined} onClick={onBots}><span class="ll-icon" aria-hidden="true"><Icon name="agent" size={14} /></span><span class="ll-word">Bots</span>{look === "cards" && <span class="ll-n">{bots.filter((b) => b.unread).length ? `${bots.filter((b) => b.unread).length} new` : `${bots.length} here`}</span>}</button>}
            {onShared && <button type="button" class="ll-place" data-of="shared" aria-current={place === "shared" ? "page" : undefined} onClick={onShared}><span class="ll-icon" aria-hidden="true"><Icon name="users" size={14} /></span><span class="ll-word">Shared</span></button>}
          </div>
        )}
        {places && !look && (
          <div class="ag-places">
            {onTasks && <ListRow icon="list" title="Tasks" selected={tasksOpen ?? place === "tasks"} current="page" onClick={onTasks} aria-label={running > 1 ? `Tasks (${running} running)` : "Tasks"} meta={running > 1 ? `${running} running` : undefined} />}
            {(onBots || onNewBot) && <ListRow icon="agent" title="Bots" selected={place === "bots"} current="page" {...(onBots ? { onClick: onBots } : {})}
              actions={onNewBot && <Button size="sm" kind="ghost" icon="plus" label="New bot" title="New bot" haspopup="dialog" onClick={onNewBot}><span class="visually-hidden">New bot</span></Button>} />}
            {onShared && <ListRow icon="users" title="Shared chats" selected={place === "shared"} current="page" onClick={onShared} />}
          </div>
        )}
        <div class="ag-seek">
          <span class="ag-seek-icon" aria-hidden="true"><Icon name="search" size={14} /></span>
          <input ref={searchInput} class="inp" type="search" aria-label={filter === "kept" ? "Search kept answers" : "Search chats"} placeholder={filter === "kept" ? "Search kept answers" : look === "faces" ? "Search" : "Search chats"} value={q}
            onInput={(e) => onSearch(e.currentTarget.value)} onKeyDown={searchKey}
            onCompositionStart={() => { composingNow.current = true; clearTimeout(timer.current); setComposing(true); }}
            onCompositionEnd={(e) => { composingNow.current = false; onSearch(e.currentTarget.value); setComposing(false); }} />
          {(canFilter || projects.length > 0) && s.convs.length > 0 && <IconButton icon={narrowed ? "x" : "filter"} size={14} label={narrowed ? "Clear filters" : "Filter"} expanded={filtersShown} active={filtersShown} onClick={() => { if (narrowed) clearFilters(); else setFiltering((v) => !v); }} />}
        </div>
        <div id={filterId} class="ag-narrow" hidden={!filtersShown}>
          {canFilter && (
            <div class="ag-filter-bar" role="group" aria-label="Filter chats">
              {chips.map(([f, label]) => {
                const n = f === "needs" ? want.needs : f === "unread" ? want.unread : 0;
                return <button key={f} type="button" aria-pressed={filter === f} data-attention={f === "needs" && n > 0 ? "" : undefined} onClick={() => c.setChatFilter(f)}>{label}{n > 0 && <span class="ag-filter-n"> {n}</span>}</button>;
              })}
            </div>
          )}
          {(projects.length > 0 || missingProject) && (
            <select class="inp" aria-label="Project" value={missingProject ? unlistedOption : project}
              onChange={(e) => {
                const value = e.currentTarget.value;
                if (!missingProject || value !== unlistedOption) setProject(value);
              }}>
              <option value="">All projects</option>
              {projects.map(([key, label]) => <option value={key}>{label}</option>)}
              {missingProject && <option value={unlistedOption} disabled>Selected project not in list</option>}
            </select>
          )}
        </div>
      </div>
      <div ref={chatRows} onKeyDownCapture={backToSearch} onFocusCapture={walked} class="ag-list-rows mini-scroll-fade">
        {listRead ? (
          <div class="ag-list-say">
            {listRead.phase === "checking" ? <><span class="visually-hidden" role="status">Reading saved chats…</span><ListWaiting /></> : <>
              <span role="alert">Could not read saved chats.</span>
              <Button size="sm" onClick={() => void c.retryChatList(listRead)}>Retry chat list</Button>
            </>}
          </div>
        ) : missingProject ? (
          <div class="ag-list-say muted" role="status">No chats from the selected project are in this list.</div>
        ) : composing ? null : filter === "kept" ? (
          <KeptAnswers c={c} kept={kept} chats={chatOf} query={query} onPicked={onPicked} onAll={() => c.setChatFilter("all")} />
        ) : query ? (
          search?.failed ? (
            <div class="ag-list-say">
              <span role="alert">Could not search chats.</span>
              <Button size="sm" onClick={retrySearch}>Retry search</Button>
            </div>
          ) : !search || search.hits === null ? (
            <div class="ag-list-say muted" role="status">Searching…</div>
          ) : search.hits.length === 0 ? (
            <div class="ag-search-none">
              <div class="muted" role="status">No chat matches “{query}”.{leftOut && ` ${leftOut.why}`}</div>
              {leftOut && <Button size="sm" onClick={searchAll}>{leftOut.action}</Button>}
            </div>
          ) : (
            search.hits.filter((h) => eligible.includes(h.id)).map((h) => (
              <button key={h.id} type="button" class="hit" onClick={() => { if (currentSearch()) openHit(h.id); }}>
                <span class="hit-top">
                  <span class="t">{foundWords(byId.get(h.id)?.title ?? h.title, query)}</span>
                  <HitWhen cv={byId.get(h.id)} />
                </span>
                {h.excerpt && <span class="s">{foundWords(h.excerpt, query)}</span>}
              </button>
            ))
          )
        ) : (
          <>
            {s.convs.length === 0 && filter !== "bots" && <EmptyPanel size="compact" icon="chat" title="No chats yet" body="What you ask is kept here, so you can come back to it." secondary={{ label: "Import chats", haspopup: "dialog", onClick: () => c.set({ importChats: true }) }} />}
            {filter !== "all" && active.length + archived.length === 0 && (s.convs.length > 0 || filter === "bots") && (
              <EmptyPanel size="compact" icon={null} announce
                title={filter === "bots" ? "No bots yet." : filter === "running" ? "Nothing is running." : filter === "needs" ? "Nothing needs you." : "Nothing unread."}
                action={filter === "bots" && onNewBot ? { label: "New bot", haspopup: "dialog", onClick: onNewBot } : s.convs.length > 0 ? { label: "Show all chats", onClick: () => c.setChatFilter("all") } : undefined}
                secondary={filter === "bots" && onNewBot && s.convs.length > 0 ? { label: "Show all chats", onClick: () => c.setChatFilter("all") } : undefined} />
            )}
            {look === "faces" && filter === "all" && bots.length > 0 && (
              <div class="ll-faces" role="group" aria-label="Bots">
                {bots.map((b) => {
                  const st = botActivity(s, b);
                  return <button key={b.id} type="button" class={`ll-face${b.unread && openId !== b.id ? " new" : ""}`} data-state={st} aria-current={openId === b.id ? "page" : undefined} title={followLine(s, b) ?? botLine(b)} onClick={() => { void c.open(b.id); onPicked?.(); }}>
                    <span class="ll-ring"><BotFace s={s} bot={b} size="lg" /></span><span class="ll-name">{b.title}</span>
                  </button>;
                })}
                {onNewBot && <button type="button" class="ll-face ll-make" aria-label="New bot" onClick={onNewBot}><span class="ll-ring"><Icon name="plus" size={16} /></span><span class="ll-name">New bot</span></button>}
              </div>
            )}
            {waits.length > 0 && <SideHead class="list-head" title="Needs you" tone="attention" count={waiting.length} attrs={headKey("Needs you")} />}
            {waits.map((cv, i) => rowOf(cv, "status", false, false, edgeOf(i, waits.length)))}
            {flat && <>
              {bare(flat.pinned, "day")}
              {look !== "faces" && bare(bots)}
              {flat.days.map((d) => section(d.title, d.list, d.title === TODAY ? {} : { under: "day" }))}
            </>}
            {!flat && (look ? bare(pinned, "day") : section("Pinned", pinned))}
            {!flat && (look ? bare(bots) : section("Bots", bots))}
            {!flat && groups.map((g) => section(g.title, g.list, g.project ? { project: g.project } : g.title === TODAY ? {} : { under: "day" }))}
            {!s.showArchived && more}
            {archived.length > 0 && (
              <SideHead class="list-head" icon="box" title="Archived" count={archived.length} open={s.showArchived} onToggle={(o) => c.setShowArchived(o)} attrs={headKey("archived")} />
            )}
            {s.showArchived && drawn(archived).map((cv) => rowOf(cv))}
            {s.showArchived && more}
          </>
        )}
      </div>
      <ArchivedNote c={c} cv={archivedNow && byId.get(archivedNow.id)?.archived ? archivedNow : undefined}
        onDone={() => setArchivedNow(undefined)} onLeave={(id) => {
          const rows = chatRows.current;
          (rows?.querySelector<HTMLElement>(`[data-flip-key="${CSS.escape(id)}"] .conv-open`) ?? rows?.querySelector<HTMLElement>('[tabindex="0"]') ?? searchInput.current)?.focus();
        }} />
    </nav>
  );
}
