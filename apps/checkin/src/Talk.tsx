// Under one shared check-in: its blockers' tasks, a quiet row to reply or make a task, and the replies once opened. See useTalk.ts.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, formatShortcut, IconButton, Kbd, LinkButton, MenuItem, Popover, reducedMotion, RollingTally, TextArea, useListMotion } from "@mini/kit";
import { explain, type Update } from "./core";
import { useFocusNext } from "./keepFocus";
import { timeAgo } from "./recent";
import { blockersOf, isNew, REPLY_MAX, type Blocker, type ReplyValue } from "./replies";
import { FULL, readTo, type Talk } from "./useTalk";

const MENU_WIDTH = 280;

/** `visible`: this app's view is on screen, so what is open here is being read. `stands`: where a blocker's task is now. `asked`: "Reply" was pressed elsewhere. */
export function EntryTalk({ u, talk, visible, onNotice, stands, asked, onAsked }: { u: Update; talk: Talk; visible: boolean; onNotice(text: string): void; stands?(task: string, blocker: string): ComponentChildren; asked?: boolean; onAsked?(): void }) {
  const { replies, tasks } = talk.thread(u.id), who = u.author?.name.trim() || "";
  const [open, setOpen] = useState(false), [writing, setWriting] = useState(false);
  /** Replies later than this stay marked while the thread is open, though they now count as read. */
  const [from, setFrom] = useState(Infinity);
  const [problem, setProblem] = useState<string | null>(null), [undo, setUndo] = useState<{ id: string; value: ReplyValue } | null>(null);
  const [making, setMaking] = useState<string | null>(null), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [heard, setHeard] = useState("");
  const root = useRef<HTMLDivElement>(null), list = useRef<HTMLOListElement>(null), busy = useRef(false), id = useId();
  useListMotion(list, replies.map(r => r.id));

  const { focus, focusOn } = useFocusNext(root);

  const seen = talk.seenTo(u.id), to = readTo(replies), fresh = seen === undefined ? 0 : replies.filter(r => isNew(r, seen)).length;
  const show = () => { if (open) return; setFrom(seen ?? Infinity); setOpen(true); };
  useEffect(() => { if (open && visible && seen !== undefined && to > seen) talk.see(u.id, to); }, [open, visible, seen, to]);
  // One polite line for a reply that arrives while its thread is open. The count says it for the others.
  const last = useRef<Set<string> | null>(null);
  useEffect(() => {
    const before = last.current;
    last.current = open ? new Set(replies.map(r => r.id)) : null;
    const came = before && open ? replies.filter(r => !r.mine && !before.has(r.id)).at(-1) : undefined;
    if (came) setHeard(`New reply from ${came.name}`);
  }, [open, replies]);
  // Words written offline that could not go after all: they are in the box again, with why.
  const returned = talk.returned;
  useEffect(() => {
    if (returned?.on !== u.id) return;
    setOpen(true); setWriting(true);
    setProblem("A reply you wrote offline could not be sent. Its words are back in the box.");
  }, [returned?.on, u.id]);

  const bring = useRef(false);
  useEffect(() => {
    if (!asked) return;
    onAsked?.();
    bring.current = true;
    show(); setWriting(true); focusOn("textarea", true);
    root.current?.querySelector("textarea")?.focus();
  }, [asked]);
  // The box and its Send button, with the check-in over them: focus alone brings only the edge of the box into view.
  useEffect(() => {
    const at = bring.current ? root.current?.querySelector(".talk-box") : null;
    if (!at) return;
    bring.current = false;
    // Taking focus scrolls too, in the next frame, and the later of the two holds.
    requestAnimationFrame(() => requestAnimationFrame(() => at.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" })));
  });

  const blockers = useMemo(() => blockersOf(u), [u]);
  if (!talk.ready) return null;
  const taken = new Set(tasks.map(t => t.key)), left = blockers.filter(b => !taken.has(b.key));
  // While this window makes a task its button stays where it is and says so; the row comes when the task is there.
  const rows = tasks.filter(t => t.key !== making), offer = talk.canWrite && (making !== null || left.length > 0);
  if (!replies.length && !rows.length && !talk.canWrite) return null;

  const draft = talk.draft(u.id), over = draft.trim().length - REPLY_MAX, box = writing && talk.canWrite;
  const close = () => { setWriting(false); setProblem(null); if (!replies.length) { setOpen(false); setUndo(null); } };
  const reply = () => {
    show(); setWriting(true); focusOn("textarea", !talk.full);
    const area = root.current?.querySelector("textarea");
    if (area) { focus.current = null; area.focus(); }
  };
  const send = async () => {
    if (busy.current || !draft.trim() || over > 0) return;
    busy.current = true;
    setProblem(null); setUndo(null); setHeard("");
    focusOn("textarea");
    const failed = await talk.send(u.id, draft);
    busy.current = false;
    setProblem(failed);
  };
  const remove = async (reply: string) => {
    setProblem(null);
    focusOn(".talk-undo button");
    const done = await talk.remove(reply);
    if ("why" in done) { focus.current = null; setProblem(done.why); return; }
    setUndo({ id: reply, value: done.undo });
  };
  const putBack = async () => {
    if (!undo) return;
    setUndo(null);
    focusOn(`[data-flip-key="${undo.id}"] button`);
    const failed = await talk.putBack(undo.id, undo.value);
    if (failed) { focus.current = null; setProblem(failed); setUndo(undo); }
  };
  const make = async (blocker: Blocker) => {
    if (making) return;
    setMenu(null); setProblem(null); setMaking(blocker.key);
    const out = await talk.makeTask(u, blocker);
    setMaking(null);
    if (out.is === "refused") { setProblem(out.why); return; }
    if (out.is === "gone") return;
    focusOn(`[data-task="${blocker.key}"] button`);
    if (out.is === "made") onNotice(out.found ? "That task was already on the project’s Board, so it is linked here." : "Task added to the project’s Board, where everyone in the project sees it.");
  };
  const openTask = (task: string) => {
    try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { task } }); }
    catch (e) { setProblem(`Could not open the Board. ${explain(e)}`); }
  };

  return <div class="talk" ref={root}>
    {rows.length > 0 && <ul class="talk-tasks" aria-label="Tasks from its blockers">{rows.map(t => <li key={t.key} data-task={t.key}>
      {t.state === "made" ? <><LinkButton icon="kanban" tone="muted" title="Open this task on the Board" onClick={() => openTask(t.task)}>{`Task: ${t.title}`}</LinkButton>{stands?.(t.task, t.key)}</>
        : <span class="muted">{t.mine ? "You are" : `${t.name} is`} making a task for “{blockers.find(b => b.key === t.key)?.text ?? t.words}”</span>}
    </li>)}</ul>}
    <div class="talk-row">
      {replies.length > 0 && <LinkButton tone="muted" icon={open ? "down" : "right"} expanded={open} onClick={() => { if (open) { setOpen(false); setWriting(false); setUndo(null); setProblem(null); setHeard(""); } else show(); }}>
        <span><RollingTally value={replies.length} /> {replies.length === 1 ? "reply" : "replies"}{fresh > 0 && <span class="talk-new">{`, ${fresh} new`}</span>}</span>
      </LinkButton>}
      {talk.canWrite && <LinkButton tone="muted" class="talk-reply" label={`${draft.trim() && !box ? "Finish your reply" : "Reply"} to ${who || "this check-in"}`} expanded={box} onClick={reply}>{draft.trim() && !box ? "Finish your reply" : "Reply"}</LinkButton>}
      {offer && <LinkButton tone="muted" busy={making !== null} haspopup={left.length > 1 ? "menu" : undefined} expanded={left.length > 1 ? !!menu : undefined}
        title="Adds a blocker to the project’s Board, where everyone in the project sees it"
        label={making === null && left.length === 1 ? `Make a task from “${left[0]?.text}”` : undefined}
        onClick={e => {
          if (making) return;
          if (left.length === 1 && left[0]) { void make(left[0]); return; }
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenu(menu ? null : { x: r.left, y: r.bottom + 4 });
        }}>{making ? "Making the task…" : "Make a task"}</LinkButton>}
    </div>
    {menu && left.length > 0 && <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Which blocker" onClose={() => setMenu(null)}>
      {left.map(b => <MenuItem key={b.key} onClick={() => void make(b)}>{b.text}</MenuItem>)}
    </Popover>}
    <ErrorNote error={problem} />
    {open && <div class="talk-thread">
      {replies.length > 0 && <ol class="talk-list" ref={list} aria-label={`Replies to ${who || "this check-in"}`}>{replies.map(r => <li key={r.id} data-flip-key={r.id}>
        <div class="talk-by"><strong class="talk-name">{r.name}</strong> <time class="muted" dateTime={new Date(r.at).toISOString()} title={new Date(r.at).toLocaleString()}>{timeAgo(r.at)}</time>
          {isNew(r, from) && <span class="talk-new">New</span>}
          {r.waiting && talk.offline && <span class="muted">Not sent yet</span>}
          {r.mine && talk.canWrite && <span class="talk-delete"><IconButton icon="trash" label="Delete your reply" size={14} onClick={() => void remove(r.id)} /></span>}
        </div>
        <p dir="auto">{r.text}</p>
      </li>)}</ol>}
      {undo && talk.canWrite && <p class="talk-undo muted" role="status">Reply deleted. <LinkButton onClick={() => void putBack()}>Undo</LinkButton></p>}
      {!talk.canWrite && <p class="muted">You can read replies here. Your access to this project is view only, so you cannot add one.</p>}
      {box && (talk.full && !draft.trim() ? <p class="muted">{FULL}</p>
        // biome-ignore lint/a11y/noStaticElementInteractions: watches Escape and Ctrl/Cmd+Enter from the box and button inside, which stay the keyboard path
        : <div class="talk-box" onKeyDown={e => {
        if (e.isComposing) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); focusOn(".talk-reply", true); close(); }
        // The same keys that post a check-in.
        else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target instanceof HTMLTextAreaElement) { e.preventDefault(); e.stopPropagation(); void send(); }
      }}>
        <TextArea ariaLabel={`Reply to ${who || "this check-in"}`} placeholder="Write a reply" rows={2} value={draft} onInput={text => talk.setDraft(u.id, text)} invalid={over > 0} describedBy={`${id}-note`} />
        <div class="talk-send"><Button size="sm" disabled={!draft.trim() || over > 0} describedBy={`${id}-note`} onClick={() => { void send(); }}>Send reply</Button>
          <span class="muted talk-hint"><Kbd>{formatShortcut("Mod+Enter")}</Kbd> to send</span>
          <span class="muted" id={`${id}-note`}>{over > 0 ? `Shorten it by ${over} ${over === 1 ? "character" : "characters"} to send it.` : talk.offline ? "You are offline. It goes out when you are back online." : `Everyone in ${talk.project || "this project"} can read it.`}</span></div>
      </div>)}
      <span class="sr-only" role="status">{heard}</span>
    </div>}
  </div>;
}
