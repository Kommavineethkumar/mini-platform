// "Ask people to read this" (labs), what is drawn: the line over the note for the person who is asked, "3 of 5 have read it" in
// the status bar with the list of names behind it, and the sheet that asks. useReads.ts has the rest.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Banner, Button, Checkbox, DateField, Dialog, EmptyPanel, Field, Icon, Portal, RollingFigures, Sheet, Spinner, Waiting, ago, useMakesRoom } from "@mini/kit";
import type { Author } from "../comments/model";
import { dayOf } from "../todos/model";
import type { Announce } from "../ui/types";
import { countWords, dayWords, nameOf, type Reader } from "./model";
import type { Reads } from "./useReads";
import "./reads.css";

/** `toText`: puts the keyboard back in the note once the button that had it is gone. */
export function AskedLine({ reads: r, announce, toText }: { reads: Reads; announce: Announce; toText: () => void }) {
  const box = useRef<HTMLDivElement>(null), pressed = useRef(false);
  // The line goes with the press that answered it, and the text comes up into its place. One that comes by itself is simply there.
  useMakesRoom(box, pressed.current && !r.line ? "gone" : "", ":scope > .reads-line");
  const answer = async () => { pressed.current = true; if (await r.answer()) { announce(r.offline ? "Marked as read. It is sent when you are back online." : "Marked as read."); toText(); } };
  return (
    <div ref={box}>
      {r.unshared && <Banner class="reads-unshared" tone="warn" layout="bleed" role="status" dismissLabel="Let it go" onDismiss={r.unshared.letGo} action={r.canWrite && <Button size="sm" disabled={r.busy} onClick={r.unshared.retry}>Try again</Button>}>{r.unshared.text}</Banner>}
      {r.line && <section class="reads-line" aria-label="Asked to read this">
        <Icon name="eye" size={13} />
        <span class="reads-words">{r.line.words}</span>
        {r.canWrite ? <Button size="sm" disabled={r.busy} onClick={() => void answer()}>I've read it</Button> : <>
          <span class="reads-hint">You can view here, not write, so Notes can't record that you've read it. Tell {r.line.asker} yourself.</span>
          <Button size="sm" kind="ghost" onClick={() => { pressed.current = true; r.line?.hide?.(); toText(); }}>Hide</Button>
        </>}
      </section>}
    </div>
  );
}

/** "3 of 5 have read it" in the status bar, which opens the list of names. */
export function ReadCount({ reads: r, onOpen }: { reads: Reads; onOpen: () => void }) {
  if (!r.reading) return null;
  return <button type="button" class="reads-count" aria-haspopup="dialog" title="Show who has read this" onClick={onOpen}><RollingFigures text={countWords(r.reading.people)} /></button>;
}

const stateWords = (p: Reader): string => (p.state === "waiting" || p.at === null ? "Not yet" : `${p.state === "read" ? "Read it" : "Read an earlier version"}, ${ago(p.at).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase())}`);

/** Who has read the note and who has not. Closes itself when nobody is asked any more. */
export function WhoRead({ reads: r, announce, onAsk, onClose }: { reads: Reads; announce: Announce; onAsk: () => void; onClose: () => void }) {
  const [sure, setSure] = useState(false);
  const { reading } = r, gone = !reading, mine = reading?.asks.some((a) => a.mine);
  useEffect(() => { if (gone) onClose(); }, [gone]);
  if (!reading) return null;
  const today = dayOf(new Date());
  if (sure) return (
    <Dialog title="Take back your request?" width={400} onClose={() => setSure(false)} sub="The mark goes from the list of everyone you asked. Nobody is told."
      footer={<><Button onClick={() => setSure(false)}>Keep it</Button><Button kind="danger" disabled={r.busy} onClick={() => void r.takeBack().then((ok) => { if (ok) { announce("Your request is taken back."); onClose(); } })}>Take it back</Button></>} />
  );
  return (
    <Dialog title="Who has read this" width={420} onClose={onClose}
      footer={<>{mine && <Button kind="ghost" disabled={!r.canWrite} onClick={() => setSure(true)}>Take it back</Button>}{r.canAsk && <Button onClick={onAsk}>{mine ? "Ask more people" : "Ask people too"}</Button>}<Button kind="primary" onClick={onClose}>Done</Button></>}>
      <ul class="reads-list" aria-label="People asked to read this">
        {reading.people.map((p) => (
          <li key={p.id} data-state={p.state}>
            <Avatar name={p.name} size={24} />
            <span class="reads-who"><span class="reads-name">{p.id === r.me ? "You" : p.name}</span><span class="reads-state">{p.state === "read" && <Icon name="check" size={11} />}{stateWords(p)}{p.pending && ", not sent yet"}</span></span>
            {p.id === r.me && r.canWrite && (p.state === "read"
              ? <Button size="sm" kind="ghost" disabled={r.busy} onClick={() => void r.unanswer().then((ok) => { if (ok) announce("Marked as not read."); })}>Not read yet</Button>
              : <Button size="sm" disabled={r.busy} onClick={() => void r.answer().then((ok) => { if (ok) announce("Marked as read."); })}>{p.state === "earlier" ? "Read it again" : "I've read it"}</Button>)}
          </li>
        ))}
      </ul>
      <p class="reads-hint">{reading.asks.map((a) => { const when = dayWords(a.day, today); return `${a.mine ? "You" : nameOf(a.by)} asked${when ? `, to be read ${when}` : ""}${a.pending ? " (not sent yet)" : ""}.`; }).join(" ")}{reading.people.some((p) => p.state === "earlier") && " The note changed after some people read it."}</p>
    </Dialog>
  );
}

const FIND_FROM = 9;

export function AskSheet({ reads: r, title, announce, onClose }: { reads: Reads; title: string; announce: Announce; onClose: () => void }) {
  const [team, setTeam] = useState<{ people: Author[]; whole: boolean } | null>(null);
  const [on, setOn] = useState<ReadonlySet<string>>(new Set());
  const was = r.reading?.asks.find((a) => a.mine), [day, setDay] = useState(was?.day ?? ""), [find, setFind] = useState("");
  const live = useRef(true), body = useRef<HTMLDivElement>(null);
  useEffect(() => { live.current = true; void r.people().then((t) => { if (live.current) setTeam(t); }); return () => { live.current = false; }; }, []);
  // The sheet opens before the team is known: the keyboard goes to the first choice once it is there.
  useEffect(() => { if (team) body.current?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true }); }, [!!team]);

  const today = dayOf(new Date()), past = !!day && day < today && day !== was?.day;
  const asked = new Map((r.reading?.people ?? []).map((p) => [p.id, p])), mine = new Set(was?.to.map((p) => p.id));
  const all = team?.people ?? [], open = all.filter((p) => asked.get(p.id)?.state !== "read"), picked = open.filter((p) => on.has(p.id));
  const listed = find.trim() ? all.filter((p) => p.name.toLowerCase().includes(find.trim().toLowerCase())) : all;
  const moved = !!was && day !== (was.day ?? "");
  const toggle = (id: string, to: boolean) => setOn((s) => { const next = new Set(s); if (to) next.add(id); else next.delete(id); return next; });
  const sub = (p: Author): string | undefined => {
    const a = asked.get(p.id);
    if (!a) return undefined;
    return a.state === "read" ? "Has read it" : a.state === "earlier" ? "Read an earlier version" : mine.has(p.id) ? "You asked already. Choose to ask again" : "Asked already, not read yet";
  };
  const send = async () => {
    if (past || (!picked.length && !moved)) return;
    if (!(await r.ask(picked, day || undefined))) return;
    const names = picked.map((p) => p.name), who = names.length > 3 ? `${names.length} people` : names.join(", ");
    announce(!picked.length ? "The day is changed." : r.offline ? `${who} will be asked when you are back online.` : `Asked ${who} to read this.`);
    onClose();
  };
  let list: ComponentChildren;
  if (!team) list = <Waiting class="reads-hint" role="status"><Spinner color="var(--muted)" /> Looking up your team…</Waiting>;
  else if (!all.length) list = <EmptyPanel size="inline" icon="users" title="Nobody to ask yet" body="Your team is listed here when Board is installed. Without it, people show once they have these notes open." />;
  else list = (
    <fieldset class="reads-pick">
      <legend>Who should read it</legend>
      {all.length >= FIND_FROM && <Field ariaLabel="Find a person" placeholder="Find a person" icon="search" value={find} onInput={setFind} />}
      {!find.trim() && open.length > 1 && <Checkbox checked={picked.length === open.length} onChange={(v) => setOn(new Set(v ? open.map((p) => p.id) : []))} label={`${team.whole ? `Everyone in ${r.team}` : "Everyone listed"} (${open.length})`} />}
      {listed.map((p) => { const done = asked.get(p.id)?.state === "read"; return <Checkbox key={p.id} checked={!done && on.has(p.id)} disabled={done} onChange={(v) => toggle(p.id, v)} label={p.name} sub={sub(p)} />; })}
      {!listed.length && <p class="reads-hint">Nobody by that name.</p>}
      {!team.whole && <p class="reads-hint">These are the people Notes has met here. With Board installed, your whole team is listed.</p>}
    </fieldset>
  );
  return (
    <Portal><Sheet title="Ask people to read this" sub={title} width={400} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={r.busy || past || (!picked.length && !moved)} onClick={() => void send()}>{picked.length > 1 ? `Ask ${picked.length} people` : picked.length || !moved ? "Ask" : "Save the day"}</Button></>}>
      <div ref={body} class="reads-ask">
        {list}
        <div class="reads-day">
          <DateField label="Read it by (optional)" width={190} value={day} onInput={setDay} />
          {day && <Button size="sm" kind="ghost" onClick={() => setDay("")}>No day</Button>}
        </div>
        {past && <p class="reads-hint reads-why" role="alert">Choose today or a later day.</p>}
        <p class="reads-hint" data-tells>Each person gets one message in their inbox. They answer in Notes, with “Ask people to read this” on in their Settings › Advanced › Labs. Someone who can only view these notes is told too, but can't answer here.</p>
      </div>
    </Sheet></Portal>
  );
}
