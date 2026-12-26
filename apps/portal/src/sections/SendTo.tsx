// "Send to a teammate…" on a shared item and on a project: who, an optional note, and one ordinary direct message that names the
// thing. And what that message shows in Messages: Open, "Got it" for the person it was sent to, "Ben has this" for the sender.
// How the message is written and read is in ../sendTo.ts. Sending never changes who can open anything.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Dialog, Icon, Listbox, TextArea } from "@mini/kit";
import { whoText, type Names } from "@mini/sdk/conversations";
import { userAddress, type Address, type ChatMessage, type Conversation } from "@mini/types";
import * as api from "../portal";
import { mini, toPortalError } from "../host";
import { ErrorState, LoadingRows, toast, useResource } from "../kitx";
import { answered } from "../moves";
import { useSession, type Session } from "../session";
import { mayWriteMessages } from "../answerHere";
import { NOTE_MAX, audienceOf, canSend, leftOutWords, sendBody, sentItemOf, takenBy, type Audience, type SendItem } from "../sendTo";
import type { Person } from "../types";
import { bare } from "../util";
import { meOf } from "./answerParts";
import { AwayNote } from "./AwayNote";
import { StatusSays } from "./StatusSays";

/** Whether this person may send it: it can be named in a message, and they may write to a teammate (a guest may not). */
export const maySend = (s: Session, item: SendItem): boolean => !!mini.messages && canSend(item) && mayWriteMessages(meOf(s), null, null);

const messages = (s: Session) => mini.messages.at({ account: s.account, org: bare(s.org.id) });

/** The workspace the item is in, also when only its project is known. */
const homeOf = (s: Session, item: SendItem): string =>
  bare(item.workspaceId ?? (item.projectId ? s.org.workspaces.find(w => w.projects.some(p => bare(p.id) === bare(item.projectId)))?.id : undefined) ?? "");

/** Who can open the item now, from who is in its project or workspace. A list this person may not read adds nobody. */
async function readAudience(s: Session, item: SendItem): Promise<Audience> {
  const org = bare(s.org.id), workspace = homeOf(s, item), project = bare(item.projectId ?? "");
  const [people, inProject, inWorkspace] = await api.withFreshPortalReads(() => Promise.all([
    api.people(org).then(async list => list ?? (await api.members(org)).filter(m => m.status === "active").map((m): Person => ({ userId: m.userId, name: m.name, email: m.email, role: m.role }))),
    project ? api.scopeMembers("project", project) : [],
    // Someone who is only in the project may not list its workspace.
    workspace ? api.scopeMembers("workspace", workspace).catch(e => { if (project) return []; throw e; }) : [],
  ]));
  return audienceOf(people, project || workspace ? new Set([...inProject, ...inWorkspace].map(m => bare(m.userId))) : null, s.me.user.id);
}

/** What was typed for an item, kept while this page is open: closing the box, or a send that failed, loses nothing. */
const drafts = new Map<string, { to: string; note: string }>();

export function SendTo({ item, onClose }: { item: SendItem; onClose: () => void }) {
  const s = useSession(), key = JSON.stringify([s.account, s.org.id, s.me.user.id, item.kind, item.id]);
  const [draft, paint] = useState(() => drafts.get(key) ?? { to: "", note: "" });
  const edit = (change: Partial<typeof draft>) => { const next = { ...draft, ...change }; drafts.set(key, next); paint(next); setProblem(""); };
  const res = useResource(() => readAudience(s, item), [key], false, ["members", "tree"]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false), live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const who = res.data, to = who?.can.find(p => p.userId === draft.to), left = who ? leftOutWords(who.cannot, item.kind) : "";
  const close = () => { if (!sending.current) onClose(); };
  const send = async () => {
    if (sending.current || !to || !who) return;
    sending.current = true; setBusy(true); setProblem("");
    const say = (words: string) => { if (live.current) setProblem(words); };
    try {
      // Who can open it may have changed since the list was read.
      const now = await readAudience(s, item);
      if (!now.can.some(p => p.userId === to.userId)) {
        if (live.current) res.set(now);
        say(`${to.name} can no longer open this. Nothing was sent.`);
        return;
      }
      const went = await sendMessage(s, to, sendBody(item, draft.note));
      drafts.delete(key);
      answered();
      toast(went.pending ? `Waiting for the connection. Mini sends it to ${to.name} as soon as it can.` : `Sent to ${to.name}`, "ok",
        { label: "Open messages", run: () => s.go("messages", { conversation: went.conversation }) });
      sending.current = false;
      if (live.current) onClose();
    } catch (e) { say(`Not sent. ${toPortalError(e).message}`); }
    finally { sending.current = false; if (live.current) setBusy(false); }
  };
  const alone = who && !who.can.length;
  return (
    <Dialog title="Send to a teammate" sub={item.title} width={460} onClose={close}
      footer={<><Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" icon="send" disabled={!to || busy} busy={busy} onClick={() => void send()}>{busy ? "Sending…" : to ? `Send to ${to.name}` : "Send"}</Button></>}>
      {!who ? (res.error ? <ErrorState error={res.error} onRetry={() => void res.reload()} read /> : <LoadingRows rows={2} />)
        : alone ? <p>Nobody else can open this {item.kind === "project" ? "project" : "item"} yet, so there is nobody to send it to.</p> : <>
          <div><Listbox label="Teammate" placeholder="Choose a teammate" value={draft.to} disabled={busy} hint={left || undefined} onChange={id => edit({ to: id })}
            options={who.can.map(p => ({ value: p.userId, label: p.name, sub: p.title || p.email || undefined, lead: <Avatar name={p.name} size={22} /> }))} />
            {/* Always there, so that a screen reader hears what comes into it with the pick. */}
            <div role="status" style={{ marginTop: to && "var(--sp-1)" }}><StatusSays s={s} id={to?.userId} name={to?.name ?? ""} place={homeOf(s, item)} /><AwayNote s={s} id={to?.userId} name={to?.name ?? ""} /></div></div>
          <TextArea label="Note (optional)" rows={3} value={draft.note} disabled={busy} maxLength={NOTE_MAX} onInput={note => edit({ note })} placeholder="What should they look at?" />
          <p class="hint">{to ? `${to.name} gets this as a direct message from you.` : "They get this as a direct message from you."} It does not change who can open it.</p>
        </>}
      {problem && <p class="msg-error" role="alert">{problem}</p>}
    </Dialog>
  );
}

/** One direct message with an id of its own, so the queue that carries it over a lost connection can never deliver it twice. */
async function sendMessage(s: Session, to: Person, body: string): Promise<{ pending: boolean; conversation: string }> {
  const address = userAddress(bare(to.userId)), from = userAddress(bare(s.me.user.id));
  if (!address) throw new Error("Mini cannot write to this person.");
  const client = messages(s), conversation = (await client.create({ kind: "dm", members: [address] })).id;
  const attemptId = crypto.randomUUID(), handle = client.open(conversation);
  // A message that waits may still be refused later, when this box is long gone: that is said too.
  let done = false;
  const end = () => { if (!done) { done = true; handle.close(); } };
  handle.subscribe("message", m => { if (!m.pending && m.clientId === attemptId) end(); });
  handle.subscribe("error", f => { if (f.clientId === attemptId && !done) { end(); toast(`Your message to ${to.name} was not sent. ${toPortalError(f.error).message}`, "error"); } });
  try {
    const m = await handle.send({ body, attemptId, ...(from ? { from } : {}) });
    if (!m.pending) end();
    return { pending: !!m.pending, conversation };
  } catch (e) { end(); throw e; }
}

// ---------------------------------------------------------------- in Messages

/** Under a message that names a shared item or a project. Anything else draws nothing. */
export function SentCard({ m, items, conv, me, names, onGotIt }: {
  m: ChatMessage; items: readonly ChatMessage[]; conv: Conversation | null; me: Address; names: Names;
  /** Sends the reply; false when it could not be sent, which the thread has said. */
  onGotIt: (message: string) => Promise<boolean>;
}) {
  const s = useSession(), item = sentItemOf(m);
  const [busy, setBusy] = useState(false);
  const pressed = useRef(false);
  if (!item) return null;
  const mine = m.pending || m.from === me;
  // Who it was sent to is only clear between two people.
  const receiver = conv?.kind === "dm" ? (mine ? conv.members.find(a => a !== me) : conv.members.includes(me) ? me : undefined) : undefined;
  const taken = receiver ? takenBy(m, items, receiver) : "no";
  const open = () => { if (item.kind === "project") s.go("projects", { project: item.id }); else s.go("shared", { tab: "snapshots", snapshot: item.id }); };
  const gotIt = async () => {
    if (m.pending || pressed.current) return;
    pressed.current = true; setBusy(true);
    try { await onGotIt(m.id); } finally { pressed.current = false; setBusy(false); }
  };
  return (
    <div class="msg-sent" data-mine={mine ? "" : undefined}>
      <Button size="sm" icon="eye" onClick={open}>{item.kind === "project" ? "Open project" : "Open shared item"}</Button>
      {taken === "yes" || (taken === "waiting" && !mine)
        ? <span class="msg-sent-has" role="status"><Icon name={taken === "yes" ? "check" : "clock"} size={14} />{taken === "waiting" ? "Waiting to send" : mine && receiver ? `${whoText(receiver, names)} has this` : "You have this"}</span>
        : !mine && receiver && mayWriteMessages(meOf(s), null, null) && <Button size="sm" kind="primary" busy={busy} disabled={busy} onClick={() => void gotIt()}>Got it</Button>}
    </div>
  );
}
