// "Add to…" on a message: a small form that puts it on a board, in the reader's own Schedule or in their own Notes, each with the
// way back to the message, pins it to the top of its conversation, saves it for the reader, or copies the link to it. It says who will see it, and adds nothing until its button is pressed.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Checkbox, DateField, DateTimeField, Icon, Popover, Segmented, Select, TimeField } from "@mini/kit";
import { TITLE_MAX } from "@mini/briefs";
import { whoText, withItems, type Names } from "@mini/sdk/conversations";
import type { Address, Conversation, Message } from "@mini/types";
import * as api from "../portal";
import { addProblem, backLine, boardAt, forWhom, messageLink, noteText, startOf, usualBoard, type AddAs, type Draft } from "../fromMessage";
import { mini, toPortalError } from "../host";
import { copyText, toast } from "../kitx";
import { isoDay } from "../projects";
import { firstPick, remindText, timeOf, timesFrom, type Saved } from "../ownMessages";
import { atText, fieldTime } from "../polls";
import { Panel } from "../moves";
import type { Session } from "../session";
import { mayWriteTo } from "./answerParts";
import { openBoard } from "./Projects";
import { bare } from "../util";
import { AwayNote } from "./AwayNote";
import { StatusSays } from "./StatusSays";

const WIDTH = 380;
export interface PlaceOption { value: string; label: string }
export interface AddTools {
  s: Session;
  conv: Conversation; me: Address; names: Names; boards: PlaceOption[];
  /** Puts a line in the conversation, or absent where this person cannot write or a reader's own portal has no such board. */
  say?: (body: string) => Promise<unknown>;
  /** What is pinned here, where this person may change that. */
  /** What this person saved for themselves. Absent on a portal that does not keep it. */
  saved?: { of: (message: string) => Saved | undefined; set: (message: string, to: { on: boolean; remindAt?: number }) => Promise<void>; see: () => void };
  pinned?: { has: (message: string) => boolean; set: (message: string, on: boolean) => Promise<void> };
}
type Sent = { note: string; open?: () => void; /** What `open` is called, when not "Open". */ verb?: string } | { error: string };
type Place = AddAs | "pin" | "save";
const WAITS = "It waits for your approval in Mini.";

/** `stop`: Tab stops at this one; the arrow keys go to the others (`moveBetweenAdds`). */
export function AddFromMessage({ m, tools, stop }: { m: Message; tools: AddTools; stop: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number; draft: Draft } | null>(null);
  const press = (e: MouseEvent) => {
    const button = e.currentTarget as HTMLElement, r = button.getBoundingClientRect(), row = button.closest(".msg-item");
    const sel = window.getSelection?.(), from = sel && !sel.isCollapsed ? sel.anchorNode : null;
    const said = from && row?.contains(from) && sel?.focusNode && row.contains(sel.focusNode) ? String(sel) : "";
    setAt(at ? null : { x: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)), y: r.bottom + 4, draft: startOf(m, tools.names, isoDay(), said) });
  };
  return <>
    <button type="button" class="msg-add" data-add="add" tabIndex={stop ? 0 : -1} aria-haspopup="dialog" aria-expanded={!!at}
      aria-label={`Add to an app: the message from ${whoText(m.from, tools.names, tools.me)}`} title="Save this message, pin it, or make a task, an event or a note from it or from the words you selected in it" onClick={press}>Add to…</button>
    {at && <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label="Add this message to an app" modal onClose={() => setAt(null)}>
      <AddForm m={m} tools={tools} draft={at.draft} onDone={() => setAt(null)} />
    </Popover>}
  </>;
}

/** Up and Down go from one message's button to the same one of the next. */
export function moveBetweenAdds(e: KeyboardEvent) {
  if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || !(e.target instanceof HTMLElement) || e.target.dataset.add === undefined) return;
  const all = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(`[data-add="${e.target.dataset.add}"]`)];
  const next = all[all.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)];
  e.preventDefault();
  next?.focus();
}

const VERB: Record<AddAs, string> = { task: "Add task", event: "Add event", note: "Add note" };
const ASKS: Record<AddAs, string> = { task: "What needs doing", event: "What it is", note: "What to keep" };

function AddForm({ m, tools, draft, onDone }: { m: Message; tools: AddTools; draft: Draft; onDone: () => void }) {
  const { s, conv, names, me, say, pinned, saved } = tools;
  // A task goes only on a board this person may write on; the way back to the message may be through any place they see.
  const boards = tools.boards.filter((b) => mayWriteTo(s, b.value));
  const [as, setAs] = useState<Place>(boards.length ? "task" : "event");
  const up = pinned?.has(m.id) === true, own = saved?.of(m.id);
  // Which times a reminder can have stays as it was when the form opened.
  const [times] = useState(() => timesFrom(Date.now()));
  const [remind, setRemind] = useState(own?.remindAt ? "pick" : ""), [picked, setPicked] = useState(() => (own?.remindAt ? fieldTime(own.remindAt) : firstPick(Date.now())));
  const [d, setD] = useState(draft);
  const [board, setBoard] = useState(() => usualBoard(conv, mini.context?.workspace ?? "", boards));
  const [who, setWho] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** Mini asks the person first: the form stays and says so, and after Allow the same call is sent once more, also with the form closed. Cancel ends the wait. */
  const [waits, setWaits] = useState(false), waiting = useRef<AbortController>();
  const running = useRef(false), shown = useRef(true);
  useEffect(() => () => { shown.current = false; }, []);
  const id = useId();
  const change = (part: Partial<Draft>) => { setError(""); setD((was) => ({ ...was, ...part })); };
  const place = boards.find((b) => b.value === board)?.label ?? "", people = forWhom(conv.members, me);
  const here = boardAt(board, s.org.workspaces);
  // The conversation's own place, whichever board is picked above: that is where the message is.
  const home = boardAt(usualBoard(conv, mini.context?.workspace ?? "", tools.boards), s.org.workspaces), way = home && messageLink(conv.id, m.id, home);
  const copy = async (link: string) => {
    if (!await copyText(link)) { setError("The link was not copied. Try again."); return; }
    toast("Link copied. It opens only for people in this conversation.", "ok");
    onDone();
  };

  const addTask = async (): Promise<Sent> => {
    if (!here) return { error: "Pick a board." };
    const link = messageLink(conv.id, m.id, here), notes = backLine(link);
    const t = await api.createTask(here, { title: d.title.trim(), ...(notes ? { notes } : {}), ...(d.day ? { due: d.day } : {}), ...(who ? { assignee: who } : {}) });
    // The task is there whether or not the message goes, so a failed message must not lead to a second task.
    const shown = !(show && say) || await say(withItems("", [{ kind: "task", id: t.id, ...here }])).then((r) => r !== "failed", () => false);
    return { note: `Task added to ${place}.${shown ? "" : " It could not be shown here."}`, open: () => openBoard(s, { workspaceId: here.workspace, projectId: here.project ?? null, task: t.id }) };
  };
  const pin = async (): Promise<Sent> => {
    await pinned?.set(m.id, !up);
    return { note: up ? "Unpinned for everyone here" : "Pinned for everyone here" };
  };
  const save = async (): Promise<Sent> => {
    const t = remind === "pick" ? timeOf(picked, Date.now()) : { at: times.find((x) => x.id === remind)?.at };
    if ("wrong" in t) return { error: t.wrong };
    await saved?.set(m.id, { on: true, ...(t.at ? { remindAt: t.at } : {}) });
    return { note: t.at ? `Saved. Reminds you ${atText(t.at, Date.now())}.` : "Saved. Only you see it.", open: saved?.see, verb: "See saved" };
  };
  const unsave = async () => {
    if (running.current) return;
    running.current = true; setBusy(true); setError("");
    try { await saved?.set(m.id, { on: false }); toast("Removed from saved", "ok"); onDone(); }
    catch (e) { setError(toPortalError(e).message || "That did not go through. Try again."); }
    finally { running.current = false; setBusy(false); }
  };
  const addOwn = async (as: "event" | "note", signal: AbortSignal): Promise<Sent> => {
    const o = { signal, onPending: () => setWaits(true) };
    const r = as === "event"
      ? await mini.invokeOrWait("schedule.event.create.v1", { title: d.title.trim(), date: d.day, time: d.time, ...(way ? { notes: backLine(way) } : {}) }, o)
      : await mini.invokeOrWait("notes.create.v1", { text: noteText(d.title, m, whoText(m.from, names, me), names, way), kind: "note", app: "dev.mini.portal" }, o);
    const no = r.status === "denied" ? r.error : undefined;
    if (no?.code === "request_denied") return { error: `The ${as} was not added. You did not allow it.` };
    if (no?.code === "request_expired") return { error: `The ${as} was not added. The request was not answered in time.` };
    if (r.status !== "ok") return { error: no?.message ?? `The ${as} was not added. Try again.` };
    if (as === "note") return { note: "Added to your Notes." };
    const out = (r.output ?? {}) as { created?: boolean; id?: string; message?: string };
    const more = out.message?.replace(/^Added\.\s*/, "");
    if (out.created) return { note: `Added to your Schedule.${more ? ` ${more}` : ""}` };
    // The same event is there already: that is what was wanted.
    return out.id && out.message ? { note: out.message } : { error: out.message ?? "The event was not added. Try again." };
  };
  const add = async () => {
    if (running.current) return;
    const problem = as === "pin" || as === "save" ? "" : addProblem(as, d);
    if (problem) { setError(problem); return; }
    running.current = true; setBusy(true); setError("");
    const wait = new AbortController(), { signal } = wait;
    waiting.current = wait;
    let got: Sent;
    try { got = await (as === "pin" ? pin() : as === "save" ? save() : as === "task" ? addTask() : addOwn(as, signal)); }
    catch (e) { got = { error: toPortalError(e).message || (as === "pin" || as === "save" ? "That did not go through. Try again." : `The ${as} was not added. Try again.`) }; }
    if (signal.aborted) return;
    running.current = false; setBusy(false); setWaits(false);
    if ("error" in got) { if (shown.current) setError(got.error); else toast(got.error, "error"); return; }
    toast(got.note, "ok", got.open && { label: got.verb ?? "Open", run: got.open });
    if (shown.current) onDone();
  };
  const seen: Record<Place, string> = {
    save: own ? ["You saved this message.", remindText(own, Date.now())].filter(Boolean).join(" ") + (own.remindAt ? "." : "") : "Keeps the message in your own list. Only you see it, and nobody is told.",
    task: `Everyone on ${place || "the board"} can see it. It links back to this message, which opens only for people in this conversation.`,
    event: "Goes in your Schedule for 30 minutes. Only you see it.",
    note: "Goes in your Notes with the message and who wrote it. Only you see it.",
    pin: up ? "This message is pinned to the top of this conversation. Unpinning takes it off for everyone in it." : "The message stays at the top of this conversation for everyone in it.",
  };
  return (
    <form class="brief-keep" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <Segmented<Place> kind="choice" label="Add to" value={as} onChange={(next) => { setError(""); setAs(next); }}
        items={[...(boards.length ? [{ value: "task" as const, label: "Board" }] : []), { value: "event", label: "Schedule" }, { value: "note", label: "Notes" }, ...(saved ? [{ value: "save" as const, label: "Saved" }] : []), ...(pinned ? [{ value: "pin" as const, label: "Pinned" }] : [])]} />
      {as !== "pin" && as !== "save" && <textarea class="inp" autofocus rows={2} maxLength={as === "event" ? TITLE_MAX.event : TITLE_MAX.task} aria-label={ASKS[as]} aria-describedby={id} value={as === "event" ? d.title.slice(0, TITLE_MAX.event) : d.title}
        onInput={(e) => change({ title: e.currentTarget.value })}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); void add(); } }} />}
      {/* Another place has its own fields, words and button: they settle as one, and the pop-up takes their size. */}
      <Panel shows={as}>
      {as === "task" && <>
        {boards.length > 1 && <Select label="On" value={board} options={boards} onChange={(v) => { setError(""); setBoard(v); }} />}
        <div class="brief-keep-when">
          <Select label="For" value={who} options={[{ value: "", label: "No one yet" }, ...people.map((a) => ({ value: a as string, label: whoText(a, names, me) }))]} onChange={(v) => { setError(""); setWho(v); }} />
          <DateField label="Due (optional)" value={d.day} min={isoDay()} onInput={(day) => change({ day })} />
        </div>
        {who && who !== me && <StatusSays s={s} id={who.replace(/^user:/, "")} name={whoText(who as Address, names, me)} place={here?.workspace} />}
        {who && who !== me && <AwayNote s={s} id={who.replace(/^user:/, "")} name={whoText(who as Address, names, me)} due={d.day}
          may={(to) => people.some((a) => a === `user:${bare(to.userId)}`)} onGive={(to) => { setError(""); setWho(`user:${bare(to.userId)}`); }} />}
        {say && <Checkbox checked={show} onChange={setShow} label="Show the task in this conversation" />}
      </>}
      {as === "event" && <div class="brief-keep-when">
        <DateField label="Day" value={d.day} min={isoDay()} onInput={(day) => change({ day })} />
        <TimeField label="Time" value={d.time} onInput={(time) => change({ time })} />
      </div>}
      {as === "save" && <div class="brief-keep-when">
        <Select label="Remind me" value={remind} options={[{ value: "", label: "No reminder" }, ...times.map((t) => ({ value: t.id, label: t.label })), { value: "pick", label: "Pick a time" }]} onChange={(v) => { setError(""); setRemind(v); }} />
        {remind === "pick" && <DateTimeField label="Day and time" value={picked} min={fieldTime(Date.now())} onInput={(v) => { setError(""); setPicked(v); }} />}
      </div>}
      <p id={id} class="brief-keep-who">{seen[as]}</p>
      {waits && <p class="brief-keep-who" role="status">{WAITS}</p>}
      {error && <p class="brief-keep-error" role="alert"><Icon name="warn" size={12} /> {error}</p>}
      <div class="brief-box-acts">
        {way && <Button size="sm" kind="ghost" class="msg-copy-link" icon="link" title="Paste it in a task, a note or another conversation" onClick={() => void copy(way)}>Copy link</Button>}
        {as === "save" && own ? <Button size="sm" disabled={busy} onClick={() => void unsave()}>Remove from saved</Button> : <Button size="sm" onClick={() => { waiting.current?.abort(); onDone(); }}>Cancel</Button>}
        <Button size="sm" type="submit" kind="primary" disabled={busy}>{as === "save" ? (own ? "Save reminder" : "Save message") : as === "pin" ? (up ? "Unpin message" : "Pin message") : busy ? "Adding…" : VERB[as]}</Button>
      </div>
      </Panel>
    </form>
  );
}
