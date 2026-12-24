// "Shared files": what the team put here, newest first, and the one that is picked beside it. Narrow, it is one or the other.
import { Banner, Button, EmptyPanel, Field, Icon, Sheet, useListMotion } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { fileIcon, fileTone, relativeTime } from "../core";
import { focusFell } from "../focus";
import { AskDialog } from "./AskDialog";
import { filterNeeds } from "./asks";
import { Detail, SAVED_MARK } from "./Detail";
import type { ShelfHost } from "./host";
import { MARK_ALL_FROM } from "./look";
import { MarkWord, Needed } from "./Needed";
import { useSaid } from "./said";
import { FILTER_FROM, filterRows, plural, type SharedFile } from "./shelf";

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
                    const mark = host.mark(r), { note } = host.told(r);
                    return <li key={r.id} data-flip-key={r.id}><button type="button" class={`shelf-row${r.id === pick ? " picked" : ""}`} aria-current={r.id === pick ? "true" : undefined} onClick={() => choose(r.id)}>
                      <Tile name={r.name} />
                      <span class="shelf-row-text">
                        <strong title={r.name}>{r.name}</strong>
                        <span class="shelf-meta"><small class="shelf-by">{r.by.id === host.me?.id ? "You" : r.by.name} · {relativeTime(r.updatedAt, now)}</small>{mark && mark !== SAVED_MARK && <MarkWord mark={mark} />}</span>
                        {note ? <span class="shelf-why">Changed: {note}</span> : r.why && <span class="shelf-why">{r.why}</span>}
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
