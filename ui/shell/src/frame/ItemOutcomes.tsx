// What comes of an item's discussion (docs/design/collaboration-framework.md, "What comes of a discussion"): the menu on a comment,
// the decisions at the top, making a task of a comment, and the workspace's decisions in the list. Drawn by ItemDiscussion.tsx, in
// the same sheet. A line somebody else's Mini wrote is drawn as text.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Empty, ErrorNote, Icon, ListRow, MenuItem, Popover, Radio, StatePanel } from "@mini/kit";
import type { Message } from "@mini/types";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { closeDiscussions, entryOf, loadIndex } from "../state/itemDiscussions";
import { decidedText, findDecided, type Actor, type DecidedRow, type Decision, type DiscussedItem, type TaskFrom } from "../state/itemDiscussionsLogic";
import { linkOf } from "../state/itemLinks";
import { answeredLine } from "../state/itemQuestions";
import { CORE } from "../state/layout";
import { TASK_TITLE_MAX, canMakeTask, canOpenTask, makeTask, openTask, taskPeople } from "../state/itemTask";
import { decide, lookFor, noteTask, undecide, type Thread } from "../state/itemThread";
import { NO_WORDS, dayAt, lineOf, shownDecisions, taskNotes, viaWords, type Looked } from "../state/itemThreadLogic";
import { appById, toast } from "../state/store";
import { useFirstNew } from "../pages/common/firstNew";
import { useMoreRows } from "../pages/common/hooks";

export type NameOf = (address: string) => string;
export const placeOf = (t: Thread): string => (t.item.scope.kind === "project" ? t.item.scope.label.project : undefined) ?? t.item.scope.label.workspace;

// ---------------------------------------------------------------- a comment's menu

const MENU_W = 232, WHICH_W = 272;

/** Mark a comment as decided, or take that back, with a way to undo the second. Of a closed question it is the answer most people picked. `instead`: it takes the place of that decision, which stands again on Undo. */
export async function setDecided(t: Thread, m: Message, was: Decision | undefined, nameOf: NameOf, instead?: Decision): Promise<void> {
  const why = was ? await undecide(t, m.id) : await decide(t, m, nameOf, { text: answeredLine(m, nameOf), instead: instead?.id });
  if (why) { toast(`Not changed. ${why}`, { icon: "warn" }); return; }
  if (instead) {
    const back = async () => { const no = await undecide(t, m.id, instead); if (no) toast(`Not put back. ${no}`, { icon: "warn" }); else announce("The earlier decision stands again."); };
    toast("Decision replaced.", { action: "Undo", undo: true, onAction: () => void back() });
    return;
  }
  if (!was) { announce("Marked as decided. It is at the top of this discussion."); return; }
  const undo = async () => { const no = await decide(t, was, nameOf); if (no) toast(`Not put back. ${no}`, { icon: "warn" }); else announce("Decided again."); };
  toast("No longer marked as decided.", { action: "Undo", undo: true, onAction: () => void undo() });
}

/** The first words of a comment, so that two by one person can be told apart by name. */
const startOf = (line: string) => (line.length <= 40 ? line : `${line.slice(0, 40).replace(/\s+\S*$/, "")}…`);

/** What a comment is called in the names of the buttons on it. */
export const commentName = (m: Message, who: string, nameOf: NameOf): string => `${who}'s comment: ${startOf(lineOf(m, nameOf))}`;

/** The one quiet button on a comment. Only one of them is a stop for Tab (`stop`); the arrow keys go from comment to comment. */
export function CommentMenu({ m, t, decided, others, who, stop, nameOf, onTask }: { m: Message; t: Thread; decided: Decision | undefined; /** What else is decided about the item. */ others: readonly Decision[]; who: string; stop: boolean; nameOf: NameOf; onTask: (m: Message) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // The second list: which of several decisions it takes the place of.
  const [which, setWhich] = useState(false);
  const run = (f: () => void) => () => { setAt(null); f(); };
  const instead = at && !decided ? shownDecisions(others, t.messages, t.looked, nameOf).shown : [];
  const replace = (d: Decision) => run(() => void setDecided(t, m, undefined, nameOf, d));
  return (
    <>
      <Button class="idisc-more" size="sm" kind="ghost" icon="more" label={`Options for ${commentName(m, who, nameOf)}`} haspopup="menu" expanded={!!at} tabIndex={stop ? 0 : -1}
        onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setWhich(false); setAt({ x: Math.max(8, b.right - MENU_W), y: b.bottom + 4 }); }} />
      {at && which && (
        <Popover key="which" x={Math.max(8, at.x + MENU_W - WHICH_W)} y={at.y} width={WHICH_W} onClose={() => setAt(null)} label="Decision to replace">
          {instead.map(({ d, line }) => <MenuItem key={d.id} icon="check" sub={`Marked as decided by ${markedBy(d, t.item.scope.self?.id, Date.now(), "you")}`} onClick={replace(d)}>{line}</MenuItem>)}
        </Popover>
      )}
      {at && !which && (
        <Popover x={at.x} y={at.y} width={MENU_W} onClose={() => setAt(null)} label={`Options for ${who}'s comment`}>
          {decided ? <MenuItem icon="x" onClick={run(() => void setDecided(t, m, decided, nameOf))}>Not decided any more</MenuItem>
            : <MenuItem icon="check" sub={`Everyone in ${placeOf(t)} sees it`} onClick={run(() => void setDecided(t, m, undefined, nameOf))}>Mark as decided</MenuItem>}
          {instead.length === 1 && <MenuItem icon="refresh" sub={instead[0].line} onClick={replace(instead[0].d)}>Replace the decision</MenuItem>}
          {instead.length > 1 && <MenuItem icon="refresh" sub="Choose which one" onClick={() => setWhich(true)}>Replace a decision…</MenuItem>}
          {canMakeTask(t.item.scope) && <MenuItem icon="kanban" onClick={run(() => onTask(m))}>Make a task…</MenuItem>}
        </Popover>
      )}
    </>
  );
}

/** Under a comment, the tasks somebody made from it, the first one first. Opening one puts the sheet away: the task's own panel is under it. `from`: the comment, as its menu calls it. */
export function TasksMade({ tasks, t, from }: { tasks: readonly TaskFrom[]; t: Thread; from: string }) {
  const mine = [...tasks].reverse(), scope = t.item.scope;
  return (
    <>
      {mine.map((x, i) => (
        <div key={x.task} class="idisc-made">
          <Icon name="check" size={13} /><span>{x.by.id === scope.self?.id ? "You made a task" : `${x.by.name} made a task`}</span>
          {canOpenTask() && <Button size="sm" kind="ghost" label={`Open ${mine.length > 1 ? `task ${i + 1}` : "the task"} from ${from}`} onClick={() => { if (openTask(scope, x.task)) closeDiscussions(); }}>Open</Button>}
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- what was decided, at the top

const SHOWN = 2;
/** "Priya, 24 Dec", or "Priya via Claude, 24 Dec": who marked it, as their Mini said. */
const markedBy = (d: Pick<Decision, "by" | "via" | "at">, me: string | undefined, now: number, you = "You"): string => `${d.by.id === me ? you : d.by.name}${d.via ? ` via ${d.via}` : ""}, ${dayAt(d.at, now)}`;
/** Read without the messages: nobody here can say more than what was noted. */
const everyUnread = (list: readonly Decision[]): Looked => Object.fromEntries(list.map((d) => [d.id, "unread"]));

export function Decisions({ t, decided, nameOf, onGo }: { t: Thread; decided: readonly Decision[]; nameOf: NameOf; onGo: (d: Decision) => void }) {
  const [all, setAll] = useState(false), list = useRef<HTMLUListElement>(null);
  useMoreRows(list, all, SHOWN);
  const readable = t.status === "ready" && !!t.conversation;
  const { shown, look } = shownDecisions(decided, readable ? t.messages : [], readable ? t.looked : everyUnread(decided), nameOf);
  const want = look.map((d) => d.id).join(" ");
  useEffect(() => { if (want) void lookFor(t.ref, look); }, [t.ref, want]);
  if (t.status === "loading" || !shown.length) return null;
  const now = Date.now(), rows = all ? shown : shown.slice(0, SHOWN);
  return (
    <div class="idisc-decs">
      <ul ref={list} aria-label="Decisions">
        {rows.map(({ d, line, from, before }) => {
          const by = markedBy(d, t.item.scope.self?.id, now), was = d.was && before && <span class="sheet-line idisc-quiet">{`Before: ${before} (${markedBy(d.was, t.item.scope.self?.id, now)})`}</span>;
          return (
            <li key={d.id}>
              {from === "message"
                ? <button type="button" class="idisc-dec" onClick={() => onGo(d)}><Icon name="check" size={13} /><span><span class="idisc-decl">{`Decided: ${line}`}</span> <span class="idisc-quiet">{by}</span>{was}</span></button>
                : <div class="idisc-dec"><Icon name="check" size={13} /><span><span class="idisc-decl">{`Decided: ${line}`}</span> <span class="idisc-quiet">{`${by}. This is a note of it; the comment itself cannot be read here.`}</span>{was}</span></div>}
            </li>
          );
        })}
      </ul>
      {shown.length > SHOWN && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${shown.length} decisions`}</Button>}
    </div>
  );
}

// ---------------------------------------------------------------- a task from a comment

/** More people than this, and a field finds them by name. */
const MANY = 6;

export function TaskForm({ t, item, title: name, m, nameOf, onDone }: { t: Thread; item: DiscussedItem; title: string; m: Message; nameOf: NameOf; onDone: () => void }) {
  const [title, setTitle] = useState(() => lineOf(m, nameOf) || NO_WORDS);
  const [people, setPeople] = useState<Actor[] | "busy" | "failed">("busy");
  const [q, setQ] = useState("");
  const [to, setTo] = useState<Actor | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId(), scope = item.scope;
  // The tasks made of this comment since the form was opened, by a teammate or in another window: nobody makes the same one twice without knowing.
  const ofIt = () => entryOf(item)?.tasks?.filter((x) => x.id === m.id) ?? [], [before] = useState(() => new Set(ofIt().map((x) => x.task)));
  const since = () => ofIt().filter((x) => !before.has(x.task)), by = (x: TaskFrom) => (x.by.id === scope.self?.id ? "You" : x.by.name), theirs = since().at(0);
  const load = () => { setPeople("busy"); taskPeople(scope).then(setPeople, () => setPeople("failed")); };
  // After the menu that opened this has given the keyboard back.
  useEffect(() => { load(); const wait = setTimeout(() => { field.current?.focus(); field.current?.select(); }, 0); return () => clearTimeout(wait); }, []);
  const list = Array.isArray(people) ? people : [];
  const found = list.filter((p) => p.id === to?.id || p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const go = async () => {
    const words = title.trim();
    if (busy || !words) return;
    setBusy(true); setFailed(null);
    if (!theirs) { await loadIndex(scope); if (since().length) { setBusy(false); return; } }
    const had = new Set(since().map((x) => x.task));
    const via = viaWords(m.via), where = `From a comment by ${nameOf(m.from)}${via ? ` via ${via}` : ""} on ${name} in ${appById.peek().get(item.appId)?.manifest.name ?? "Mini"}.`;
    const made = await makeTask(scope, { title: words, to, notes: taskNotes(m, nameOf, { title: words, where, link: linkOf({ appId: item.appId, viewId: item.viewId ?? "", key: item.key, scope }) }) });
    if ("why" in made) { setBusy(false); setFailed(made.why); return; }
    const noted = await noteTask(t, m.id, made.id), done = to ? `Task made for ${to.name}.` : "Task made.";
    setBusy(false);
    const same = since().find((x) => x.task !== made.id && !had.has(x.task));
    if (noted && same) toast(`${by(same)} made a task from this comment at the same moment. Both are on the board.`, { icon: "info" });
    else if (noted) announce(done);
    else toast(`${done} Mini could not show it under the comment.`, { icon: "warn", action: "Open the task", onAction: () => { if (openTask(scope, made.id)) closeDiscussions(); } });
    onDone();
  };
  return (
    <form class="idisc-foot idisc-hand idisc-task" aria-labelledby={`${id}-t`} onSubmit={(e) => { e.preventDefault(); void go(); }}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onDone(); } }}>
      <h3 id={`${id}-t`}>Make a task</h3>
      <input ref={field} class="inp" aria-label="Task" placeholder="What is to be done" maxLength={TASK_TITLE_MAX} value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
      {people === "busy" ? <StatePanel kind="loading" title="Looking for people" rows={2} />
        : people === "failed" ? <div class="idisc-old"><span class="idisc-quiet" role="alert">Mini cannot say who could do it right now. You can make the task without a person.</span><Button size="sm" onClick={load}>Try again</Button></div>
          : <>
            {list.length > MANY && <input class="inp" type="search" aria-label="Find a person" placeholder="Name" value={q} onInput={(e) => setQ(e.currentTarget.value)} />}
            <div class="idisc-pick" role="radiogroup" aria-label="Who does it">
              <Radio name={`${id}-to`} checked={!to} onChange={() => setTo(null)} label="No one yet" />
              {found.map((p) => <Radio key={p.id} name={`${id}-to`} checked={to?.id === p.id} onChange={() => setTo(p)} label={p.id === scope.self?.id ? `${p.name} (you)` : p.name} />)}
            </div>
          </>}
      {theirs && <p class="idisc-quiet" role="status">{`${by(theirs)} made a task from this comment just now.`}</p>}
      {failed && <ErrorNote error={`Not made. ${failed}`} />}
      <p class="idisc-quiet">{`It goes on the board of ${placeOf(t)}, with a link back to ${name}.`}</p>
      <div class="idisc-send">
        <Button size="sm" onClick={onDone}>Cancel</Button>
        <Button type="submit" kind="primary" size="sm" busy={busy} disabled={busy || !title.trim()}>{theirs ? "Make another" : "Make task"}</Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- the workspace's decisions, in the list

/** More rows than this, and a field finds them by their words. */
const FIND_FROM = 6;

/** What the team decided in this place: one row for each item, meeting and poll, the newest decision first, to look through and to copy out. Its lines are what was noted, not the comments. */
export function DecidedList<R extends DecidedRow>({ rows, place, me, now, appName, max, box, onOpen }: { /** The newest decision first. */ rows: readonly R[]; place: string; me: string | undefined; now: number; appName: (id: string) => string; /** Only the newest so many, until the rest is asked for. */ max: number; /** What the rows scroll in. */ box: { readonly current: HTMLElement | null }; onOpen: (e: R) => void }) {
  const [q, setQ] = useState(""), [all, setAll] = useState(false);
  const toNew = useFirstNew(box, ".team-list > li");
  const canFind = rows.length > FIND_FROM, found = canFind ? findDecided(rows, q, appName) : rows;
  const n = found.reduce((sum, e) => sum + e.decided.length, 0), some = canFind && !!q.trim();
  const words = `${n} ${n === 1 ? "decision" : "decisions"}`;
  const copy = () => void navigator.clipboard.writeText(decidedText(found, place, appName)).then(() => toast(`${words} copied.`, { icon: "copy" }), () => toast("Mini could not copy that.", { icon: "warn" }));
  return (
    <>
      <div class="idisc-find">
        {canFind && <input class="inp" type="search" spellcheck={false} aria-label="Find a decision" placeholder="Words, a person or a meeting" value={q} onInput={(e) => { setQ(e.currentTarget.value); setAll(false); }} />}
        {n > 0 && <Button size="sm" kind="ghost" icon="copy" onClick={copy}>{!canFind ? `Copy ${words}` : some ? `Copy ${n}` : "Copy all"}</Button>}
      </div>
      {canFind && <span class="sr-only" role="status">{some ? `${words} found` : ""}</span>}
      {!found.length ? <Empty icon="search" title="No decision has those words" sub="Try another word, a teammate's name, a meeting or an item." />
        : <DecidedRows more={all} first={max} rows={all ? found : found.slice(0, max)} me={me} now={now} appName={appName} onOpen={onOpen} />}
      {!all && found.length > max && <Button size="sm" kind="ghost" onClick={() => { toNew(); setAll(true); }}>{`Show all ${found.length}`}</Button>}
    </>
  );
}

function DecidedRows<R extends DecidedRow>({ rows, more, first, me, now, appName, onOpen }: { rows: readonly R[]; /** All of them are shown, where `first` were. */ more: boolean; first: number; me: string | undefined; now: number; appName: (id: string) => string; onOpen: (e: R) => void }) {
  const list = useRef<HTMLUListElement>(null);
  useMoreRows(list, more, first);
  return (
    <ul ref={list} class="team-list">
      {rows.map((e) => (
        <li key={e.id}>
          <ListRow size="lg" wrap lead={<AppIcon src={appById.value.has(e.app) ? api.iconUrl(e.app) : ""} size={18} fallback={e.app === CORE ? "check" : "chat"} />} title={e.title} onClick={() => onOpen(e)}
            sub={<>
              {e.decided.map((d) => <span key={d.id} class="sheet-line"><span class="idisc-decw">{d.text}</span> {markedBy(d, me, now)}{d.was && <span class="sheet-line">{`Before: ${d.was.text}`}</span>}</span>)}
              <span class="sheet-line">{appName(e.app)}</span>
            </>} />
        </li>
      ))}
    </ul>
  );
}
