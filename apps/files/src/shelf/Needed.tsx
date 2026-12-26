// "Needed": what people in the team asked for, above the shared files. Three show; the rest wait behind "Show all".
import { mini } from "@mini/sdk";
import { Banner, Button, Dialog, IconButton, useListMotion } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { relativeTime } from "../core";
import { focusFell } from "../focus";
import { type Ask, ASKS_SHOWN, dueWords, type Need, openNeeds } from "./asks";
import { useLooking } from "./said";
import type { Mark, SharedFile } from "./shelf";

export const MarkWord = ({ mark }: { mark: Mark }) => <span class="shelf-mark"><i aria-hidden="true" />{mark}</span>;

export interface NeededHost {
  me: string | undefined;
  readOnly: boolean;
  online: boolean;
  /** Pick a file for a request. Not there without a folder to pick from. */
  answer?: (ask: Ask) => void;
  takeBack: (ask: Ask) => Promise<void>;
  putBack: (ask: Ask) => Promise<void>;
  /** This person may also take away what someone else asked. */
  mayRemove: boolean;
  words: (e: unknown) => string;
  /** Not on this person's screen before this visit. */
  isNew: (need: Need) => boolean;
  /** These are on screen now. */
  look: (needs: Need[]) => void;
}

export function Needed({ host, needs, now, onOpen }: { host: NeededHost; needs: Need[]; now: number; onOpen: (file: SharedFile) => void }) {
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [gone, setGone] = useState<{ ask: Ask; done: boolean }>();
  const [removing, setRemoving] = useState<Ask>();
  const box = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null), undo = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const shown = all ? needs : needs.slice(0, ASKS_SHOWN), open = openNeeds(needs), can = !host.readOnly;
  useListMotion(list, shown.map((n) => n.ask.id));
  // Taking a request back takes the pressed button away: the keyboard goes on from Undo.
  useLayoutEffect(() => { if (focusFell()) (undo.current ?? box.current)?.focus({ preventScroll: true }); }, [needs.length, gone]);

  const looking = useLooking(), fresh = shown.filter(host.isNew);
  useEffect(() => { if (looking && fresh.length) host.look(fresh); }, [looking, fresh.map((n) => n.ask.id).join(" ")]);

  const run = async (work: () => Promise<void>, then?: () => void) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await work(); if (alive.current) then?.(); }
    catch (e) { if (alive.current) setError(host.words(e)); else mini.ui.toastError(host.words(e)); }
    finally { if (alive.current) setBusy(false); }
  };
  const close = (ask: Ask, done: boolean) => run(() => host.takeBack(ask), () => setGone({ ask, done }));

  if (!needs.length && !gone && !error) return null;
  return <section ref={box} tabIndex={-1} class="shelf-needed" aria-label="Needed">
    {needs.length > 0 && <h4>Needed{open > 0 && <span class="shelf-count"> {open}</span>}</h4>}
    <ul ref={list} class="shelf-asks">{shown.map((need) => {
      const { ask, files, mine, forMe } = need, due = ask.due === undefined ? undefined : dueWords(ask.due, now), off = busy || !host.online || need.sending;
      const who = mine ? ask.to ? `You asked ${ask.to.name}` : "You asked" : forMe ? `${ask.by.name} asks you` : ask.to ? `${ask.by.name} asked ${ask.to.name}` : `${ask.by.name} asked`;
      return <li key={ask.id} data-flip-key={ask.id} class="shelf-ask">
        <strong title={ask.what}>{ask.what}</strong>
        {files.length === 0 && <small>{who} · {need.sending ? "Sending…" : due ? <span class={due.late ? "late" : due.words === "Today" ? "soon" : undefined}>{due.words}</span> : relativeTime(ask.at, now)}</small>}
        {host.isNew(need) && <MarkWord mark="New" />}
        {files.map((file) => <button key={file.id} type="button" class="shelf-link" onClick={() => onOpen(file)}>{file.by.id === host.me ? "You" : file.by.name} shared {file.name} for {mine ? "you" : ask.by.name}</button>)}
        {can && <div class="shelf-ask-acts">
          {!files.length && !mine && host.answer && <Button size="sm" disabled={off} haspopup="dialog" label={`Share a file for this: ${ask.what}`} onClick={() => host.answer?.(ask)}>Share a file for this…</Button>}
          {!files.length && mine && <Button size="sm" kind="ghost" disabled={off} label={`Take back: ${ask.what}`} onClick={() => void close(ask, false)}>Take back</Button>}
          {files.length > 0 && mine && <Button size="sm" disabled={off} label={`Done: ${ask.what}`} onClick={() => void close(ask, true)}>Done</Button>}
          {!files.length && !mine && host.mayRemove && <IconButton icon="trash" label={`Remove ${ask.by.name}'s request: ${ask.what}`} title="Remove this request" disabled={off} onClick={() => setRemoving(ask)} />}
        </div>}
      </li>;
    })}</ul>
    {needs.length > ASKS_SHOWN && <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${needs.length}`}</Button>}
    {gone && <p class="shelf-quiet" role="status">{gone.done ? "Request closed. The files stay shared." : "Request taken back."} <button ref={undo} type="button" class="shelf-link" disabled={busy || !host.online} onClick={() => void run(() => host.putBack(gone.ask), () => setGone(undefined))}>Undo</button></p>}
    {error && <Banner tone="danger" role="alert" onDismiss={() => setError("")}>{error}</Banner>}
    {removing && <Dialog title="Remove this request?" sub={removing.what} onClose={() => setRemoving(undefined)}
      footer={<><Button onClick={() => setRemoving(undefined)}>Cancel</Button><Button kind="danger" disabled={busy || !host.online} onClick={() => { const ask = removing; setRemoving(undefined); void run(() => host.takeBack(ask)); }}>Remove</Button></>}>
      <p class="shelf-says">{removing.by.name} asked for this. No one sees it after that, and it can't be put back.</p>
    </Dialog>}
  </section>;
}
