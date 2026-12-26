// The story of a line (Labs, `labsLineStory`): the card beside it. The commit that wrote it, its task, the notes that keep it and
// what came before it that day; and, page after page, what the line was before. "Show the change" lays that commit's own change over
// the text (./CommitChange.tsx), and closing it comes back here.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, LinkButton, Popover, RollingTally, Skeleton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { copyText } from "@mini/kit/src/copyText";
import { NOTES_APP } from "../handOff";
import { openOnBoard } from "../tasks/board";
import { Dot } from "../tasks/TaskChip";
import { CommitChange } from "./CommitChange";
import type { Commit, Row, Story } from "./story";
import type { LineStory } from "./useStory";
import { ago, exact, plainStory } from "./words";
import "./story.css";
import "../tasks/tasks.css";

const WIDE = 380;
/** The popover gives the focus to what carries `autofocus`: the title, so a stray Enter does nothing (as ../changes/ChangesCard.tsx). */
const takesFocus = (el: HTMLElement | null) => el?.setAttribute("autofocus", "");
const openNote = (id: string) => { try { mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId: id } }); } catch { mini.ui.toastError("The note could not be opened. Try again."); } };

/** One row of the story. While it is asked for it keeps room for one line, and closes when nothing came. */
function Part<T>({ row, name, children }: { row: Row<T>; name: string; children(what: T): ComponentChildren }) {
  const open = row.is !== "none";
  return (
    <div class="ls-part" data-open={open ? "" : undefined} aria-hidden={row.is === "some" ? undefined : "true"}>
      <div>{row.is === "asking" ? <div class="ls-wait"><Skeleton width="55%" /></div> : row.is === "some" && <section class="ls-rows" aria-label={name}>{children(row.what)}</section>}</div>
    </div>
  );
}

/** The rest of the message, three lines of it until it is asked for. */
function Body({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null), [all, setAll] = useState(false), [cut, setCut] = useState(false);
  useLayoutEffect(() => { const el = ref.current; if (el) setCut(el.scrollHeight > el.clientHeight + 1 || text.split("\n").length > 3); }, [text]);
  return <div class="ls-body"><p ref={ref} data-all={all ? "" : undefined}>{text}</p>{cut && <LinkButton size="inline" expanded={all} onClick={() => setAll(!all)}>{all ? "Less" : "More"}</LinkButton>}</div>;
}

export function StoryCard({ story: view }: { story: LineStory }) {
  const { now } = view;
  if (!now) return null;
  if (view.change) return <CommitChange change={view.change} view={now.view} onBack={view.closeChange} />;
  return <Card key={now.id} view={view} story={now.story} at={now.at} />;
}

function Card({ view, story, at }: { view: LineStory; story: Story; at: { x: number; y: number; up: boolean; room: number } }) {
  const [, again] = useReducer((n: number) => n + 1, 0), foot = useRef<HTMLDivElement>(null), turned = useRef(false), leafed = useRef(false);
  useEffect(() => { again(undefined); return story.subscribe(() => again(undefined)); }, [story]);
  const { snap, ask } = story, { pages, notes, turning } = snap, top = story.top, { head } = top, one = ask.is === "line", commit = head?.is === "commit" ? head.commit : null;
  // A press can take its own button away (the last page back, the first change of all): the keyboard goes to the one beside it.
  useLayoutEffect(() => { if (turned.current && !turning && top.older.is !== "asking") { turned.current = false; if (document.activeElement === document.body || !document.activeElement) foot.current?.querySelector("button")?.focus(); } });

  const title = !head ? "Looking…" : head.is === "none" ? "No history" : head.is === "now" ? "You are writing this now" : head.commit.subject;
  const turn = (fn: () => void) => () => { turned.current = leafed.current = true; fn(); };
  const task = top.task.is === "some" ? top.task.what : null;
  const copy = (c: Commit) => {
    const text = plainStory({ ...c, ...(task ? { task: task.title } : {}) });
    void copyText(text).then((ok) => { if (ok) mini.ui.toast("Copied the story"); else mini.ui.toastError("Could not copy the story. Your browser did not allow it."); });
  };
  const older = top.older.is, moved = commit?.path && ask.is === "line" && commit.path !== ask.path ? commit.path : "";
  return (
    <Popover x={at.x} y={at.y} up={at.up} width={Math.min(WIDE, window.innerWidth - 16)} label={ask.is === "line" ? `Why line ${ask.line} is here` : "What this commit was"} role="dialog" modal onClose={view.close}>
      <div class="ls" style={{ maxHeight: at.room }}>
        <div class="ls-story">
          <div class="ls-head" aria-live="polite">
            <h2 key={top.key} tabIndex={-1} ref={takesFocus} data-turned={(leafed.current && snap.turned) || undefined} class={head ? undefined : "ls-soon"}>{title}</h2>
            {!head && <div class="ls-wait"><Skeleton width="40%" /></div>}
            {commit && <p class="ls-who" title={exact(commit.at)}>{commit.author}, <RollingTally value={ago(commit.at, Date.now())} />{moved && <>, in {moved}</>}</p>}
            {head?.is === "now" && <p class="ls-who">{head.unsaved ? "The file has edits that are not saved." : head.savedAt ? <span title={exact(head.savedAt)}>Not committed yet. The file was saved {ago(head.savedAt, Date.now())}.</span> : "Not committed yet."}</p>}
            {head?.is === "none" && <p class="ls-who">{head.why}</p>}
          </div>
          {top.body && <Body key={top.key} text={top.body} />}
          <Part row={top.task} name="Task">{(t) => t.id
            ? <button type="button" class="ls-row" title="Open on Board" onClick={() => { view.close(); openOnBoard(t.id as string); }}><Dot id={t.id} /><span class="ls-t">{t.title}</span>{t.column && <span class="ls-d">{t.column}</span>}</button>
            : <p class="ls-row"><Icon name="kanban" size={13} /><span class="ls-t">{t.title}</span></p>}</Part>
          {one && <Part row={notes} name="Notes">{(all) => all.map((n) => <button key={n.id} type="button" class="ls-row" title="Open the note" onClick={() => { view.close(); openNote(n.id); }}><Icon name="note" size={13} /><span class="ls-t">{n.title}</span></button>)}</Part>}
          <Part row={top.day} name="Before it, that day">{(all) => all.map((w) => <p key={w} class="ls-row"><Icon name="cal" size={13} /><span class="ls-t">{w}</span></p>)}</Part>
        </div>
        {commit || pages.length > 1 ? (
          <div ref={foot} class="ls-foot">
            {pages.length > 1 && <Button size="sm" kind="ghost" icon="left" onClick={turn(() => story.back())}>Back</Button>}
            {one && commit && (older === "none" ? <span class="ls-began">This line began here</span>
              : <Button size="sm" kind="ghost" title="What this line said one change earlier" aria-disabled={older !== "some" || turning ? "true" : undefined} onClick={turn(() => void story.older())}>Before this change</Button>)}
            <span class="grow" />
            {commit && <Button size="sm" onClick={() => view.showChange(commit)}>Show the change</Button>}
            {commit && <IconButton icon="copy" size={14} label="Copy the story" onClick={() => copy(commit)} />}
          </div>
        ) : null}
      </div>
    </Popover>
  );
}
