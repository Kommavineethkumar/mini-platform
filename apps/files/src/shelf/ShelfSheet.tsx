// "Shared files": what the team put here, newest first, and the one that is picked beside it. Narrow, it is one or the other.
import { Banner, Button, Dialog, EmptyPanel, Field, Icon, IconButton, ProgressLine, Sheet, Spinner, useListMotion } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { fileIcon, fileTone, formatBytes, relativeTime } from "../core";
import { focusFell } from "../focus";
import { AskDialog } from "./AskDialog";
import { filterNeeds } from "./asks";
import { Comments } from "./Comments";
import { useGather } from "./gather";
import { discussLabel, discussWords, MARK_ALL_FROM } from "./look";
import { MarkWord, Needed, type NeededHost } from "./Needed";
import { SharedView } from "./SharedView";
import { useLooking, useSaid } from "./said";
import type { Asks } from "./useAsks";
import { FILTER_FROM, filterRows, type Mark, type Person, plural, type SharedFile } from "./shelf";

/** How the person's own file compares with the copy they share. */
export type OwnState = { kind: "same" | "changed"; path: string } | { kind: "gone" };
export type Opened = { kind: "reading" } | { kind: "ready"; bytes: Uint8Array<ArrayBuffer> } | { kind: "failed"; message: string };
export interface Saved { path: string; name: string }

export interface ShelfHost {
  team: string;
  scopeKey: string;
  me: Person | undefined;
  rows: SharedFile[];
  state: "loading" | "failed" | "removed" | "offline" | "live";
  retry: () => void;
  readOnly: boolean;
  mark: (file: SharedFile) => Mark | undefined;
  /** The files somebody else shared or updated since this person last opened them. */
  news: SharedFile[];
  /** The person has these in front of them, or says so. Kept on this device. */
  look: (files: SharedFile[]) => void;
  /** Where "Save a copy" puts it, in words. */
  into: string;
  /** There is a folder to save into. */
  canSave: boolean;
  mayStop: (file: SharedFile) => boolean;
  open: (file: SharedFile, signal: AbortSignal) => Promise<Uint8Array<ArrayBuffer>>;
  words: (e: unknown) => string;
  save: (file: SharedFile, bytes: Uint8Array<ArrayBuffer>) => Promise<Saved>;
  unsave: (saved: Saved) => Promise<void>;
  /** Undefined for a file someone else shares, or one this device knows nothing about. */
  own: (file: SharedFile) => Promise<OwnState | undefined>;
  draft: (path: string) => boolean;
  update: (file: SharedFile, onPart: (done: number, of: number) => void) => Promise<string>;
  stop: (file: SharedFile) => Promise<void>;
  asks: Asks;
  needed: NeededHost;
}

/** This one is about the copy the person saved, so it stays after they looked. The others go. */
const SAVED_MARK: Mark = "Updated since you saved a copy";
const Tile = ({ name }: { name: string }) => { const entry = { kind: "file", name }; return <span class={`shelf-icon tone-${fileTone(entry)}`} aria-hidden="true"><Icon name={fileIcon(entry)} size={16} /></span>; };

export function ShelfSheet({ host, first, sent, query: asked = "", narrow, onClose }: { host: ShelfHost; /** The share to start at. */ first?: string; /** `first` is a teammate's word (Mini opened it): it may be gone. A number that is new each time one comes. */ sent?: number; query?: string; narrow: boolean; onClose: () => void }) {
  const [pick, setPick] = useState<string | undefined>(first);
  const [query, setQuery] = useState(asked);
  const [asking, setAsking] = useState(false);
  // What was picked, kept so its going away can be said instead of the pane just emptying.
  const last = useRef<SharedFile>();
  const now = Date.now();
  const { rows, asks } = host;
  // Once there was a request the list stays, so taking back the last one still leaves its Undo.
  const hadNeeds = useRef(false);
  if (asks.needs.length) hadNeeds.current = true;
  const wantsFilter = rows.length >= FILTER_FROM || !!query;
  const shown = useMemo(() => filterRows(rows, query), [rows, query]);
  const needs = useMemo(() => filterNeeds(asks.needs, query), [asks.needs, query]);
  const file = rows.find((r) => r.id === pick);
  if (file) last.current = file;
  const gone = !file && pick !== undefined && host.state !== "loading" && last.current?.id === pick ? last.current : undefined;
  // A teammate's link to a file that is not here (any more). Offline the list may just not have it yet.
  const missing = !file && !gone && sent !== undefined && pick === first && (host.state === "live" || host.state === "offline");
  const list = useRef<HTMLUListElement>(null);
  const pane = useRef<HTMLElement>(null);
  const jump = useRef<"pane" | "row">();
  useListMotion(list, shown.map((r) => r.id));
  const [quiet, setQuiet] = useState("");
  const said = useSaid([
    ...rows.map((r) => ({ id: `${r.id}:${r.version}`, words: r.by.id === host.me?.id ? "" : `${r.by.name} ${r.version > 1 ? "updated" : "shared"} ${r.name}` })),
    ...asks.needs.flatMap((n) => [{ id: n.ask.id, words: n.mine ? "" : `${n.ask.by.name} ${n.forMe ? "asks you" : "asked"} for a file: ${n.ask.what}` },
      ...(n.mine ? n.files.map((f) => ({ id: `for-${f.id}`, words: `${f.by.name} shared ${f.name} for you` })) : [])]),
  ], host.state !== "loading" && asks.state !== "loading");

  const choose = (id: string | undefined) => {
    // Narrow, the other side takes the whole sheet, so the keyboard goes with it.
    if (narrow) jump.current = id === undefined ? "row" : "pane";
    setPick(id);
  };
  // One that comes while the list is open shows at once, also under a filter that would hide it.
  const came = useRef(sent);
  useEffect(() => {
    if (sent === undefined || came.current === sent) return;
    came.current = sent;
    setQuery("");
    choose(first);
  }, [sent]);
  const from = useRef<string>();
  useLayoutEffect(() => {
    const to = jump.current;
    jump.current = undefined;
    if (to === "pane") pane.current?.focus({ preventScroll: true });
    else if (to === "row") (list.current?.querySelector<HTMLElement>(`[data-flip-key="${from.current}"] button`) ?? list.current)?.focus({ preventScroll: true });
    else if (focusFell()) (pane.current ?? list.current)?.focus({ preventScroll: true });
    if (pick !== undefined) from.current = pick;
  });
  const step = (event: KeyboardEvent) => {
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!by || event.metaKey || event.ctrlKey || event.altKey) return;
    const buttons = [...(list.current?.querySelectorAll<HTMLElement>("li > button") ?? [])], at = buttons.indexOf(document.activeElement as HTMLElement);
    const next = buttons[at + by];
    if (at < 0 || !next) return;
    event.preventDefault();
    next.focus();
  };

  const askFor = host.readOnly || !host.me || asks.state !== "ready" ? undefined : { label: "Ask for a file…", icon: "plus", haspopup: "dialog" as const, onClick: () => setAsking(true) };
  const both = !narrow, detail = pick !== undefined && (file || gone || missing);
  const sub = host.state === "loading" || host.state === "failed" || host.state === "removed" ? undefined : `${host.team}${rows.length ? ` · ${plural(rows.length, "file")}` : ""}`;
  // The dialog stands beside the sheet, not in it: inside, the kit gives the keyboard to its close button before its first field.
  return <><Sheet title="Shared files" sub={sub} width={1040} scrim onClose={onClose}>
    <div class="sr-only" role="status">{said}</div>
    <div class="sr-only" role="status">{quiet}</div>
    {host.state === "loading" ? <EmptyPanel kind="loading" title="Opening shared files" />
      : host.state === "failed" ? <EmptyPanel kind="error" title="Shared files can't be opened right now" body="Check your connection, then try again." action={{ label: "Try again", icon: "refresh", onClick: host.retry }} />
        : host.state === "removed" ? <EmptyPanel icon="lock" title="You no longer have access" body={`Ask someone in ${host.team} if you need to see its shared files.`} />
          : <div class={`shelf${both ? "" : " narrow"}`}>
            {host.state === "offline" && <Banner tone="warn" icon="cloudoff" role="status">You're offline. You can look at this list; sharing, updating and comments come back when you're connected.</Banner>}
            {!rows.length && !gone && !missing && !asks.needs.length && !hadNeeds.current ? <EmptyPanel icon="users" title="Nothing shared yet" secondary={askFor} body={host.readOnly ? `Files that people in ${host.team} share show up here.` : `Open a file, then pick “Share with ${host.team}” in its More menu. A copy shows up here for everyone in ${host.team}.`} />
              : <div class="shelf-split">
                {(both || !detail) && <div class="shelf-side">
                  <div class="shelf-top">
                    {wantsFilter && <Field ariaLabel="Filter shared files" icon="search" value={query} onInput={setQuery} placeholder="Filter by name, person or why" />}
                    {askFor && <Button size="sm" kind="ghost" icon={askFor.icon} haspopup="dialog" onClick={askFor.onClick}>{askFor.label}</Button>}
                    {host.news.length >= MARK_ALL_FROM && <Button size="sm" kind="ghost" icon="check" onClick={() => { host.look(host.news); setQuiet("All files marked as seen"); }}>Mark all as seen</Button>}
                  </div>
                  {asks.state === "failed" && <p class="shelf-quiet">Requests can't be opened right now. <button type="button" class="shelf-link" onClick={asks.retry}>Try again</button></p>}
                  <Needed host={host.needed} needs={needs} now={now} onOpen={(f) => choose(f.id)} />
                  {needs.length > 0 && <h4 class="shelf-files">Files</h4>}
                  <ul ref={list} tabIndex={-1} class="shelf-rows" aria-label="Shared files" onKeyDown={step}>{shown.map((r) => {
                    const mark = host.mark(r);
                    return <li key={r.id} data-flip-key={r.id}><button type="button" class={`shelf-row${r.id === pick ? " picked" : ""}`} aria-current={r.id === pick ? "true" : undefined} onClick={() => choose(r.id)}>
                      <Tile name={r.name} />
                      <span class="shelf-row-text">
                        <strong title={r.name}>{r.name}</strong>
                        <span class="shelf-meta"><small class="shelf-by">{r.by.id === host.me?.id ? "You" : r.by.name} · {relativeTime(r.updatedAt, now)}</small>{mark && mark !== SAVED_MARK && <MarkWord mark={mark} />}</span>
                        {r.why && <span class="shelf-why">{r.why}</span>}
                        {mark === SAVED_MARK && <MarkWord mark={mark} />}
                      </span>
                    </button></li>;
                  })}</ul>
                  {!rows.length && <p class="shelf-quiet">Nothing shared yet.</p>}
                  {!shown.length && !!rows.length && query && <p class="shelf-quiet" role="status">No shared file matches “{query.trim()}”.</p>}
                </div>}
                {(both || detail) && <section ref={pane} tabIndex={-1} class="shelf-pane" aria-label={file ? file.name : "Shared file"}>
                  {file ? <Detail key={file.id} host={host} file={file} now={now} back={narrow ? () => choose(undefined) : undefined} />
                    : gone ? <EmptyPanel fill icon="file" announce title="This file is no longer shared" body={`${gone.name} was taken off the list. Copies people saved stay with them.`} action={narrow ? { label: "Back to the list", icon: "left", onClick: () => choose(undefined) } : undefined} />
                      : missing ? <EmptyPanel fill icon="file" announce title={host.state === "offline" ? "You're offline" : `This file is no longer shared with ${host.team}`} body={host.state === "offline" ? "This file isn't on your list yet. It opens here when you're connected." : undefined} action={narrow ? { label: "Back to the list", icon: "left", onClick: () => choose(undefined) } : undefined} />
                      : rows.length ? <EmptyPanel fill icon="reader" title="Choose a file to look at" body="Pick any file on the left." /> : <EmptyPanel fill icon="users" title="Nothing shared yet" body="A file someone shares shows up here." />}
                </section>}
              </div>}
          </div>}
  </Sheet>
  {asking && askFor && <AskDialog team={host.team} people={asks.people} online={asks.online} ask={asks.ask} words={host.needed.words} onClose={() => setAsking(false)} />}</>;
}

function Detail({ host, file, now, back }: { host: ShelfHost; file: SharedFile; now: number; back?: () => void }) {
  const [opened, setOpened] = useState<Opened>({ kind: "reading" });
  const [turn, setTurn] = useState(0);
  const [own, setOwn] = useState<OwnState>();
  const [busy, setBusy] = useState<"save" | "undo" | "update" | "stop">();
  const [part, setPart] = useState(0);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState<Saved>();
  const [asking, setAsking] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const mine = file.by.id === host.me?.id, online = host.state === "live";
  const { talk, info, discuss } = useGather(file, host.scopeKey);
  /** The copy `opened` is about: just after an update it is still the one before. */
  const tried = useRef<string>();
  // Looked at once its words are on screen, or once it is clear that they can't be. Offline it is still to be seen.
  const looking = useLooking(), met = tried.current === file.copy && (opened.kind === "ready" || (opened.kind === "failed" && online)), isNew = host.news.some((f) => f.id === file.id);
  useEffect(() => { if (looking && met && isNew) host.look([file]); }, [looking, met, isNew, file.version]);

  useEffect(() => {
    const stop = new AbortController();
    setOpened({ kind: "reading" });
    const done = (now: Opened) => { if (stop.signal.aborted) return; tried.current = file.copy; setOpened(now); };
    host.open(file, stop.signal).then((bytes) => done({ kind: "ready", bytes }), (e) => done({ kind: "failed", message: host.words(e) }));
    return () => stop.abort();
  }, [file.copy, turn]);
  // Back online, a copy that could not be fetched is tried again by itself.
  useEffect(() => { if (online && opened.kind === "failed") setTurn((n) => n + 1); }, [online]);
  useEffect(() => {
    if (!mine) return;
    let live = true;
    const look = () => { if (document.visibilityState !== "hidden") void host.own(file).then((state) => { if (live) setOwn(state); }).catch(() => {}); };
    look();
    // The person may have changed the file in another app meanwhile.
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => { live = false; window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, [mine, file.version]);

  const run = async (what: NonNullable<typeof busy>, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setError("");
    setNote("");
    try { await work(); }
    catch (e) { if (alive.current) setError(host.words(e)); }
    finally { if (alive.current) setBusy(undefined); }
  };
  const save = () => run("save", async () => {
    if (opened.kind !== "ready") return;
    const out = await host.save(file, opened.bytes);
    if (alive.current) setSaved(out);
  });
  const undo = () => run("undo", async () => { if (saved) await host.unsave(saved); setSaved(undefined); setNote("The saved copy is in Trash."); });
  const update = () => run("update", async () => {
    setPart(0);
    const words = await host.update(file, (done, of) => { if (alive.current) setPart(done / of); });
    if (alive.current) { setOwn((state) => state && state.kind !== "gone" ? { ...state, kind: "same" } : state); setNote(words); }
  });
  const stop = () => { setAsking(false); void run("stop", () => host.stop(file)); };

  const mark = host.mark(file) === SAVED_MARK ? SAVED_MARK : undefined, updated = file.version > 1;
  return <>
    <header class="shelf-head">
      {back && <IconButton icon="left" label="Back to the list" onClick={back} />}
      <div class="shelf-title"><h3>{file.name}</h3>
        <p>{mine ? "You shared this" : `Shared by ${file.by.name}`} {relativeTime(file.at, now)}{updated ? ` · updated ${relativeTime(file.updatedAt, now)}` : ""} · {formatBytes(file.size)}{mark && <> <MarkWord mark={mark} /></>}</p></div>
    </header>
    {file.why && <p class="shelf-whyline">{file.why}</p>}
    <div class="shelf-actions">
      <Button size="sm" kind={own?.kind === "changed" ? undefined : "primary"} icon="download" disabled={!host.canSave || opened.kind !== "ready" || !!busy} title={host.canSave ? `Saves into ${host.into}` : undefined} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save a copy"}</Button>
      {!host.readOnly && mine && own?.kind === "changed" && <Button size="sm" kind="primary" icon="upload" disabled={!online || !!busy} onClick={() => void update()}>{busy === "update" ? "Updating…" : "Update shared copy"}</Button>}
      {talk === "yes" && <Button size="sm" icon="chat" label={discussLabel(file.name, info)} onClick={discuss}>{discussWords(info)}</Button>}
      {!host.readOnly && host.mayStop(file) && <Button size="sm" disabled={!online || !!busy} onClick={() => setAsking(true)}>{busy === "stop" ? "Stopping…" : "Stop sharing…"}</Button>}
    </div>
    {!host.canSave && <p class="shelf-note"><Icon name="info" size={13} /><span>To save a copy, choose a folder for this workspace on the Files page.</span></p>}
    {busy === "update" && <ProgressLine value={part} label={`Updating ${file.name}`} />}
    {!host.readOnly && mine && own?.kind === "changed" && <p class="shelf-note"><Icon name="info" size={13} /><span>Your file changed since you shared it. Updating replaces the copy that teammates see.{host.draft(own.path) ? " Your unsaved edits are not included." : ""}</span></p>}
    {!host.readOnly && mine && own?.kind === "gone" && <p class="shelf-note"><Icon name="info" size={13} /><span>Your own file is no longer where it was, so this copy can't be updated. Teammates can still open it.</span></p>}
    <div class="sr-only" role="status">{saved ? `Saved as ${saved.name} in ${host.into}. You can undo it.` : note}</div>
    {saved && <p class="shelf-note"><Icon name="check" size={13} /><span>Saved as {saved.name} in {host.into}. <button type="button" class="shelf-link" disabled={!!busy} onClick={() => void undo()}>Undo</button></span></p>}
    {note && <p class="shelf-note"><Icon name="check" size={13} />{note}</p>}
    {error && <Banner tone="danger" role="alert" onDismiss={() => setError("")}>{error}</Banner>}
    <div class="shelf-inside">{opened.kind === "ready" ? <SharedView key={file.copy} file={file} bytes={opened.bytes} />
      : opened.kind === "reading" ? <div class="shelf-wait" role="status"><Spinner /><p>Opening the copy…</p></div>
        : <EmptyPanel size="compact" kind="error" title="This copy can't be opened" body={opened.message} action={{ label: "Try again", icon: "refresh", onClick: () => setTurn((n) => n + 1) }} />}</div>
    <Comments key={file.id} file={file} scopeKey={host.scopeKey} me={host.me} mayWrite={{ role: !host.readOnly, online }} talk={talk} now={now} />
    {asking && <Dialog title="Stop sharing this file?" sub={file.name} onClose={() => setAsking(false)}
      footer={<><Button onClick={() => setAsking(false)}>Cancel</Button><Button kind="danger" disabled={!online} onClick={stop}>Stop sharing</Button></>}>
      <p class="shelf-says">{mine ? "Teammates can no longer open this copy, and its comments go with it. Copies they already saved stay with them. Your own file stays where it is."
        : `${file.by.name} shared this. No one can open this copy after that, and its comments go with it. Copies people already saved stay with them, and ${file.by.name} keeps the original file.`}{info.comments > 0 && " What was said in its discussion stays."}</p>
    </Dialog>}
  </>;
}
