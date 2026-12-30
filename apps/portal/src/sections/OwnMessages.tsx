// What a person keeps for themselves about messages: the clock beside Send that lets one go out later, the line over the message box
// for what waits there, and the dialog with everything saved and waiting. Only its owner sees any of it.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, DateTimeField, Dialog, Empty, Icon, IconButton, MenuItem, Popover, Segmented, TextArea } from "@mini/kit";
import { shortWhen } from "@mini/briefs";
import type { Names, Person } from "@mini/sdk/conversations";
import type { Address } from "@mini/types";
import { quoteOf } from "../answering";
import { bodyOf, wordsOf } from "../changing";
import { toPortalError } from "../host";
import { CopyButton, confirmDialog, toast } from "../kitx";
import { firstPick, inOrder, lineOf, remindText, timeOf, timesFrom, waitingLine, type Later, type Saved } from "../ownMessages";
import { atText, fieldTime } from "../polls";
import { notReached } from "../reach";
import type { OwnMessages } from "../useOwnMessages";
import "./own-messages.css";

const newId = (): string => `own-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const said = (e: unknown, instead: string): string => (notReached(e) ? instead : toPortalError(e).message);
const NOT_REACHED = "Portal could not be reached. Try again when you are connected.";

// ---------------------------------------------------------------- choosing a time

const WIDTH = 270;
/** The times worth one press, and any other in a dialog. `none`: a row that takes the time away. */
export function TimeMenu({ at, up, label, none, onPick, onOther, onClose }: { at: { x: number; y: number }; up?: boolean; label: string; none?: { label: string; run: () => void }; onPick: (at: number) => void; onOther: () => void; onClose: () => void }) {
  const [now] = useState(Date.now);
  return <Popover x={at.x} y={at.y} {...(up ? { up: true } : {})} width={WIDTH} label={label} onClose={onClose}>
    {timesFrom(now).map((t) => <MenuItem key={t.id} icon="clock" sub={atText(t.at, now).replace(/^(?:today|tomorrow) at /, "")} onClick={() => { onClose(); onPick(t.at); }}>{t.label}</MenuItem>)}
    <MenuItem icon="cal" onClick={() => { onClose(); onOther(); }}>Pick a time…</MenuItem>
    {none && <MenuItem icon="x" onClick={() => { onClose(); none.run(); }}>{none.label}</MenuItem>}
  </Popover>;
}
/** Where a menu of `WIDTH` goes for the button pressed. */
export const menuAt = (e: MouseEvent, up = false) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: Math.max(8, r.right - WIDTH), y: up ? r.top - 4 : r.bottom + 4 }; };

export function TimeDialog({ title, sub, verb, onPick, onClose }: { title: string; sub: string; verb: string; onPick: (at: number) => void; onClose: () => void }) {
  const [at, setAt] = useState(() => firstPick(Date.now())), [wrong, setWrong] = useState("");
  const go = () => { const t = timeOf(at, Date.now()); if ("wrong" in t) setWrong(t.wrong); else { onClose(); onPick(t.at); } };
  return <Dialog title={title} sub={sub} width={400} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={go}>{verb}</Button></>}>
    <form onSubmit={(e) => { e.preventDefault(); go(); }}>
      <DateTimeField label="Day and time" value={at} min={fieldTime(Date.now())} error={wrong} onInput={(v) => { setAt(v); setWrong(""); }} />
    </form>
  </Dialog>;
}

/** Beside Send: the message goes out at another time. */
export function SendLater({ disabled, onPick }: { disabled: boolean; onPick: (at: number) => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [other, setOther] = useState(false);
  return <>
    <IconButton icon="clock" label="Send later" haspopup="menu" expanded={!!menu} disabled={disabled} onClick={(e) => setMenu(menu ? null : menuAt(e, true))} />
    {menu && <TimeMenu at={menu} up label="Send later" onPick={onPick} onOther={() => setOther(true)} onClose={() => setMenu(null)} />}
    {other && <TimeDialog title="Send later" sub="The message goes out at this time, also when Mini is closed." verb="Send later" onPick={onPick} onClose={() => setOther(false)} />}
  </>;
}

// ---------------------------------------------------------------- over the message box

/** What waits in this conversation: when it goes, or that it did not. */
export function WaitingStrip({ list, names, onOpen }: { list: readonly Later[]; names: Names; onOpen: () => void }) {
  const line = waitingLine(list, names, Date.now());
  if (!line) return null;
  return <div class="own-strip" data-failed={line.failed ? "" : undefined} role="status">
    <Icon name={line.failed ? "warn" : "clock"} size={14} />
    <span class="ell"><b>{line.lead}</b>{line.words && <> <span class="own-strip-words">{line.words}</span></>}</span>
    <Button size="sm" kind="ghost" haspopup="dialog" label={line.failed ? "See the message that was not sent" : "See what waits to go out"} onClick={onOpen}>See</Button>
  </div>;
}

// ---------------------------------------------------------------- everything saved and waiting

export type OwnTab = "saved" | "later";
interface Shown {
  own: OwnMessages; names: Names; me: Address; people: readonly Person[];
  /** What a conversation is called; nothing for one this person is not in any more. */
  placeOf: (conversation: string) => string | undefined;
  onOpen: (conversation: string, message?: string) => void;
}

export function OwnDialog({ start, onClose, ...p }: Shown & { start: OwnTab; onClose: () => void }) {
  const [tab, setTab] = useState(start);
  // One that is being written in stays when it goes out meanwhile, or is cancelled on another device: what was typed is nowhere else.
  const [editing, setEditing] = useState<readonly Later[]>([]);
  const { later: waiting = [], saved = [] } = p.own, gone = editing.filter((e) => !waiting.some((x) => x.id === e.id));
  const later = [...waiting, ...gone], one = tab === "saved" ? saved.length : later.length;
  const open = (conversation: string, message?: string) => { onClose(); p.onOpen(conversation, message); };
  return <Dialog title="Saved and waiting" sub="Only you see what is here." width={560} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
    <div class="own">
      <Segmented<OwnTab> kind="choice" label="Show" value={tab} onChange={setTab} items={[{ value: "saved", label: saved.length ? `Saved (${saved.length})` : "Saved" }, { value: "later", label: waiting.length ? `Going out later (${waiting.length})` : "Going out later" }]} />
      {!one && (tab === "saved"
        ? <Empty icon="bookmark" title="Nothing saved" sub="Press “Add to…” on a message and choose Saved to find it again here." />
        : <Empty icon="clock" title="Nothing waits to go out" sub="Write a message and press the clock beside Send to choose when it goes." />)}
      {one > 0 && <ul class="own-list" aria-label={tab === "saved" ? "Saved messages" : "Messages going out later"}>
        {tab === "saved" ? saved.map((x) => <SavedRow key={x.id} x={x} {...p} onOpen={open} />) : inOrder(later).map((x) => <LaterRow key={x.id} x={x} gone={gone.includes(x)} editing={editing.some((e) => e.id === x.id)} onEdit={(on) => setEditing((all) => [...all.filter((e) => e.id !== x.id), ...(on ? [x] : [])])} {...p} onOpen={open} />)}
      </ul>}
    </div>
  </Dialog>;
}

/** Runs one change at a time and says what went wrong. */
function useOne() {
  const running = useRef(false), [busy, setBusy] = useState(false);
  const run = async (what: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true);
    try { await what(); } catch (e) { toast(said(e, NOT_REACHED), "error"); }
    finally { running.current = false; setBusy(false); }
  };
  return { busy, run };
}

function LaterRow({ x, gone, editing, onEdit, own, names, people, placeOf, onOpen }: Shown & { x: Later; /** It does not wait any more. */ gone: boolean; editing: boolean; onEdit: (on: boolean) => void }) {
  const { busy, run } = useOne(), place = placeOf(x.conversation), now = Date.now();
  const send = () => run(async () => { await own.sendNow(x.id); toast("Sent", "ok"); });
  const cancel = async () => {
    if (x.failed && !await confirmDialog({ title: "Remove this message?", confirmLabel: "Remove", body: "It was not sent, and its words go away for good." })) return;
    await run(async () => {
      await own.cancel(x.id);
      if (x.failed) { toast("Removed"); return; }
      const back = { body: x.body, ...(x.subject ? { subject: x.subject } : {}), ...(x.replyTo ? { replyTo: x.replyTo } : {}), sendAt: x.sendAt, clientId: newId() };
      toast("Cancelled. It will not be sent.", "ok", { label: "Undo", run: () => { own.sendLater(x.conversation, back).catch((e: unknown) => toast(said(e, NOT_REACHED), "error")); } });
    });
  };
  return <li class="own-row" data-failed={x.failed ? "" : undefined}>
    <span class="own-row-mark" aria-hidden="true"><Icon name={x.failed ? "warn" : "clock"} size={14} /></span>
    <div class="own-row-main">
      <p class="own-row-head">
        <b>{gone ? "Not waiting any more" : x.failed ? "Not sent" : `Goes out ${atText(x.sendAt, now)}`}</b>
        {place && <>{" "}<button type="button" class="own-place ell" onClick={() => onOpen(x.conversation)}>{place}</button></>}
      </p>
      {editing ? <EditLater x={x} names={names} people={people} own={own} gone={gone} onClose={() => onEdit(false)} />
        : <>
          {x.subject && <p class="own-words"><b>{x.subject}</b></p>}
          <p class="own-words">{lineOf(x.body, names, 400)}</p>
          {x.failed && <p class="own-why">{x.failed}</p>}
          <div class="own-acts">
            <Button size="sm" disabled={busy} onClick={() => onEdit(true)}>{x.failed ? "Edit or choose a time" : "Edit"}</Button>
            <Button size="sm" disabled={busy} onClick={() => void send()}>{x.failed ? "Try now" : "Send now"}</Button>
            <Button size="sm" kind="ghost" disabled={busy} onClick={() => void cancel()}>{x.failed ? "Remove" : "Cancel message"}</Button>
          </div>
        </>}
    </div>
  </li>;
}

function EditLater({ x, gone, names, people, own, onClose }: { x: Later; gone: boolean; names: Names; people: readonly Person[]; own: OwnMessages; onClose: () => void }) {
  const [was] = useState(() => wordsOf(x, names)), [draft, setDraft] = useState(was.draft);
  const [at, setAt] = useState(() => (x.failed || x.sendAt <= Date.now() ? firstPick(Date.now()) : fieldTime(x.sendAt))), [first] = useState(at);
  const [wrong, setWrong] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false), running = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.querySelector("textarea")?.focus(); }, []);
  const save = async () => {
    if (gone || running.current || (!draft.trim() && !was.items.length)) return;
    // The minute shown is not the exact time it had: an untouched field changes nothing.
    const t = at === first && !x.failed ? { at: x.sendAt } : timeOf(at, Date.now());
    if ("wrong" in t) { setWrong(t.wrong); return; }
    running.current = true; setBusy(true); setError("");
    try {
      await own.change(x.id, { ...(draft !== was.draft ? { body: bodyOf(draft, was, people) } : {}), ...(t.at !== x.sendAt || x.failed ? { sendAt: t.at } : {}) });
      onClose();
      toast(`Goes out ${atText(t.at, Date.now())}`, "ok");
    } catch (e) { setError(said(e, NOT_REACHED)); }
    finally { running.current = false; setBusy(false); }
  };
  return <form ref={form} class="own-edit" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <TextArea label="Message" rows={3} value={draft} disabled={busy} onInput={setDraft} />
    <DateTimeField label="Goes out" value={at} min={fieldTime(Date.now())} disabled={busy || gone} error={wrong} onInput={(v) => { setAt(v); setWrong(""); }} />
    {gone ? <p class="own-why" role="alert">It went out before this was saved, or it was cancelled. What you typed is still here.</p> : error && <p class="own-why" role="alert">{error}</p>}
    {gone ? <div class="own-acts"><CopyButton text={draft} label="Copy the text" /><Button size="sm" onClick={onClose}>Close</Button></div>
      : <div class="own-acts"><Button size="sm" type="submit" kind="primary" disabled={busy || (!draft.trim() && !was.items.length)}>{busy ? "Saving…" : "Save"}</Button><Button size="sm" disabled={busy} onClick={onClose}>Cancel</Button></div>}
  </form>;
}

function SavedRow({ x, own, names, me, placeOf, onOpen }: Shown & { x: Saved }) {
  const { busy, run } = useOne(), [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [other, setOther] = useState(false), id = useId();
  const place = placeOf(x.conversation), q = x.message && quoteOf(x.message, names, me), reminder = remindText(x, Date.now());
  const remind = (remindAt?: number) => run(async () => {
    await own.save(x.conversation, x.id, { on: true, ...(remindAt ? { remindAt } : {}) });
    toast(remindAt ? `Reminds you ${atText(remindAt, Date.now())}` : "Reminder removed", "ok");
  });
  const remove = () => run(async () => {
    await own.save(x.conversation, x.id, { on: false });
    toast("Removed from saved", "ok", q ? { label: "Undo", run: () => { own.save(x.conversation, x.id, { on: true, ...(x.remindAt && x.remindAt > Date.now() ? { remindAt: x.remindAt } : {}) }).catch((e: unknown) => toast(said(e, NOT_REACHED), "error")); } } : undefined);
  });
  return <li class="own-row">
    <span class="own-row-mark" aria-hidden="true"><Icon name="bookmark" size={14} /></span>
    <div class="own-row-main">
      <p class="own-row-head" id={id}><b>{q ? q.who : "Message gone"}</b>{place && <span class="ell">{place}</span>}{x.message && <span class="num">{shortWhen(x.message.at)}</span>}</p>
      <p class="own-words">{q ? q.words : "It was taken back, or you can no longer read it."}</p>
      {reminder && <p class="own-when"><Icon name="bell" size={12} /> {reminder}</p>}
      <div class="own-acts">
        {q && <Button size="sm" describedBy={id} onClick={() => onOpen(x.conversation, x.id)}>Open message</Button>}
        {q && <Button size="sm" disabled={busy} haspopup="menu" expanded={!!menu} describedBy={id} onClick={(e) => setMenu(menu ? null : menuAt(e as unknown as MouseEvent))}>{x.remindAt ? "Change reminder" : "Remind me"}</Button>}
        <Button size="sm" kind="ghost" disabled={busy} describedBy={id} onClick={() => void remove()}>Remove</Button>
      </div>
    </div>
    {menu && <TimeMenu at={menu} label="Remind me" onPick={(t) => void remind(t)} onOther={() => setOther(true)} onClose={() => setMenu(null)} {...(x.remindAt ? { none: { label: "No reminder", run: () => void remind() } } : {})} />}
    {other && <TimeDialog title="Remind me" sub="The message comes to your inbox at this time." verb="Set reminder" onPick={(t) => void remind(t)} onClose={() => setOther(false)} />}
  </li>;
}
