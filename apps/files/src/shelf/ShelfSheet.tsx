// "Shared files": what the team put here, newest first, and the one that is picked beside it. Narrow, it is one or the other.
import { Banner, Button, EmptyPanel, Icon, Sheet, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { fileIcon, fileTone, relativeTime } from "../core";
import { focusFell, useRowKeys } from "../focus";
import { useSwapped } from "../motion";
import { AskDialog } from "./AskDialog";
import { filterNeeds } from "./asks";
import { Detail, SAVED_MARK } from "./Detail";
import { GroupHead } from "./GroupHead";
import { RenameDialog } from "./GroupPick";
import { type Group, groupOf, named } from "./groups";
import type { ShelfHost } from "./host";
import { MARK_ALL_FROM } from "./look";
import { MarkWord, Needed } from "./Needed";
import { useSaid } from "./said";
import { SearchField } from "../SearchField";
import { FILTER_FROM, filterRows, plural, type SharedFile } from "./shelf";
import { type Apart, groupWords, useGroups } from "./useGroups";

const Tile = ({ name }: { name: string }) => { const entry = { kind: "file", name }; return <span class={`shelf-icon tone-${fileTone(entry)}`} aria-hidden="true"><Icon name={fileIcon(entry)} size={16} /></span>; };

const apartWords = ({ name, partly }: Apart) => `${partly ? `Only part of “${name}” was taken apart.` : `“${name}” is no group any more.`} Its files are still shared.`;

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
  const groups = useGroups(host.scopeKey, rows, host.state === "live"), sorted = groups.groups;
  const found = useMemo(() => {
    const names = new Map(sorted.flatMap((g) => g.files.map((f) => [f.id, g.name] as const)));
    return new Set(filterRows(rows, query, (id) => names.get(id)).map((f) => f.id));
  }, [rows, query, sorted]);
  // Which groups are shut is this device's own. A filter shows what it finds.
  const { device } = host, filtered = !!query.trim();
  const [folded, setFolded] = useState<Record<string, number>>();
  useEffect(() => { let live = true; void device.read("folded").catch(() => ({})).then((now) => { if (live) setFolded(now); }); return () => { live = false; }; }, [device]);
  const isOpen = (group: Group) => filtered || !folded?.[group.id];
  const fold = (id: string, shut: boolean) => {
    const edit = (all: Record<string, number>) => { if (shut) all[id] = 1; else delete all[id]; };
    setFolded((now) => { const next = { ...now }; edit(next); return next; });
    const there = groups.state === "ready" && host.state === "live" ? new Set(sorted.map((g) => g.id)) : undefined;
    void device.change("folded", (all) => { edit(all); if (there) for (const one of Object.keys(all)) if (!there.has(one)) delete all[one]; }).catch(() => {});
  };
  // The file that is open is not left in a shut group when it comes there, or when it was opened from elsewhere.
  const home = pick === undefined ? undefined : groupOf(sorted, pick)?.id;
  useEffect(() => { if (home !== undefined && folded?.[home]) fold(home, false); }, [home, !folded]);
  const loose = groups.loose.filter((f) => found.has(f.id));
  const parts = sorted.flatMap((group) => { const files = group.files.filter((f) => found.has(f.id)); return files.length ? [{ group, files }] : []; });
  const shown = [...loose, ...parts.flatMap(({ group, files }) => isOpen(group) ? files : [])];
  // What teammates see of this person is said here before there is anything to see. Undefined until this device answered.
  const [told, setTold] = useState<boolean>();
  useEffect(() => { let live = true; void device.read("told").catch(() => ({} as Record<string, number>)).then((all) => { if (live) setTold(!!all.opens); }); return () => { live = false; }; }, [device]);
  const [renaming, setRenaming] = useState<string>();
  const [apart, setApart] = useState<Apart>();
  const [trouble, setTrouble] = useState("");
  const [busy, setBusy] = useState(false);
  const undo = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const change = async (name: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setTrouble("");
    // Shared files may be closed by now, and what went wrong has to reach the person all the same.
    try { await work(); } catch (e) { if (alive.current) setTrouble(groupWords(e)); else mini.ui.toastError(`${name}: ${groupWords(e)}`); } finally { setBusy(false); }
  };
  const takeApart = (group: Group) => change(group.name, async () => {
    const went = await groups.takeApart(group);
    if (!alive.current) { if (went.partly) mini.ui.toastError(apartWords(went)); return; }
    // The rest of one that went in part before: Undo brings back both.
    const first = apart?.partly && named([group], apart.name) ? apart : undefined;
    setApart(first ? { ...went, groups: [...first.groups, ...went.groups], places: [...first.places, ...went.places] } : went);
    setQuiet(`${apartWords(went)} You can undo it.`);
  });
  const renamed = renaming === undefined ? undefined : sorted.find((g) => g.ids.includes(renaming));
  // A group that went while its new name was typed takes the dialog with it, for good. A rename on its way says so itself.
  const lastName = useRef(""), atIt = useRef(false);
  if (renamed) lastName.current = renamed.name;
  useEffect(() => {
    if (renaming === undefined || renamed) return;
    setRenaming(undefined);
    if (!atIt.current && groups.state === "ready" && (host.state === "live" || host.state === "offline")) setTrouble(`“${lastName.current}” is no longer there, so it has no new name.`);
  }, [renaming, !renamed]);
  const needs = useMemo(() => filterNeeds(asks.needs, query), [asks.needs, query]);
  const file = rows.find((r) => r.id === pick);
  if (file) last.current = file;
  const gone = !file && pick !== undefined && host.state !== "loading" && last.current?.id === pick ? last.current : undefined;
  // A teammate's link to a file that is not here (any more). Offline the list may just not have it yet.
  // A comment that was being written under the file that went: its words stay to copy.
  const typed = useRef({ of: "", text: "" }), unsent = gone && typed.current.of === gone.id ? typed.current.text.trim() : "";
  const missing = !file && !gone && sent !== undefined && pick === first && (host.state === "live" || host.state === "offline");
  const list = useRef<HTMLUListElement>(null);
  const pane = useRef<HTMLElement>(null), side = useRef<HTMLDivElement>(null);
  const jump = useRef<"pane" | "row">();
  useListMotion(list, shown.map((r) => r.id));
  const [quiet, setQuiet] = useState("");
  // Another file, or one that is no longer shared. Narrow, the list comes back in its place.
  useSwapped(pane, `${pick ?? ""} ${gone ? "gone" : ""}`);
  useSwapped(side, narrow && pick !== undefined ? "away" : "here");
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
    else if (focusFell()) (undo.current ?? pane.current ?? list.current)?.focus({ preventScroll: true });
    if (pick !== undefined) from.current = pick;
  });
  const keys = useRowKeys(list, ".shelf-row, .shelf-fold");

  const askFor = host.readOnly || !host.me || asks.state !== "ready" ? undefined : { label: "Ask for a file…", icon: "plus", haspopup: "dialog" as const, onClick: () => setAsking(true) };
  const both = !narrow, detail = pick !== undefined && (file || gone || missing);
  const sub = host.state === "loading" || host.state === "failed" || host.state === "removed" ? undefined : `${host.team}${rows.length ? ` · ${plural(rows.length, "file")}` : ""}`;
  const line = (r: SharedFile) => {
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
  };
  // The dialog stands beside the sheet, not in it: inside, the kit gives the keyboard to its close button before its first field.
  return <><Sheet title="Shared files" sub={sub} width={1040} scrim onClose={onClose}>
    <div class="sr-only" role="status">{said}</div>
    <div class="sr-only" role="status">{quiet}</div>
    {/* The list changed under the filter, and only a screen reader did not know to what. */}
    <div class="sr-only" role="status">{!filtered ? "" : found.size ? `${plural(found.size, "file")} found` : rows.length ? `No shared file matches “${query.trim()}”.` : ""}</div>
    {host.state === "loading" ? <EmptyPanel kind="loading" title="Opening shared files" />
      : host.state === "failed" ? <EmptyPanel kind="error" title="Shared files can't be opened right now" body="Check your connection, then try again." action={{ label: "Try again", icon: "refresh", onClick: host.retry }} />
        : host.state === "removed" ? <EmptyPanel icon="lock" title="You no longer have access" body={`Ask someone in ${host.team} if you need to see its shared files.`} />
          : <div class={`shelf${both ? "" : " narrow"}`}>
            {host.state === "offline" && <Banner tone="warn" icon="cloudoff" role="status">You are offline. You can look at this list, and share, update or comment when you are back online.</Banner>}
            {told === false && !host.readOnly && !!host.me && rows.length > 0 && <p class="shelf-note" role="note"><Icon name="info" size={13} /><span>Teammates see which shared files you open. A file counts as opened after 2 seconds, or when you save a copy. <button type="button" class="shelf-link" onClick={() => { setTold(true); void device.change("told", (all) => { all.opens = 1; }).catch(() => {}); }}>Got it</button></span></p>}
            {!rows.length && !gone && !missing && !asks.needs.length && !hadNeeds.current ? <EmptyPanel icon="users" title="Nothing shared yet" secondary={askFor} body={host.readOnly ? `Files that people in ${host.team} share show up here.` : `Open a file, then pick “Share with ${host.team}” in its More menu. A copy shows up here for everyone in ${host.team}.`} />
              : <div class="shelf-split">
                {(both || !detail) && <div ref={side} class="shelf-side">
                  <div class="shelf-top">
                    {wantsFilter && <SearchField label="Filter shared files" value={query} onInput={setQuery} placeholder={sorted.length ? "Filter by name, group or person" : "Filter by name, person or why"} />}
                    {askFor && <Button size="sm" icon={askFor.icon} haspopup="dialog" onClick={askFor.onClick}>{askFor.label}</Button>}
                    {host.news.length >= MARK_ALL_FROM && <Button size="sm" kind="ghost" icon="check" onClick={() => { host.look(host.news); setQuiet("All files marked as seen"); }}>Mark all as seen</Button>}
                  </div>
                  {asks.state === "failed" && <p class="shelf-quiet">Requests can't be opened right now. <button type="button" class="shelf-link" onClick={asks.retry}>Try again</button></p>}
                  {groups.state === "failed" && rows.length > 0 && <p class="shelf-quiet">Groups can't be opened right now. <button type="button" class="shelf-link" onClick={groups.retry}>Try again</button></p>}
                  <Needed host={host.needed} needs={needs} now={now} onOpen={(f) => choose(f.id)} />
                  {needs.length > 0 && rows.length > 0 && <h4 class="shelf-files">Files</h4>}
                  <ul ref={list} tabIndex={-1} class="shelf-rows" aria-label="Shared files" {...keys}>
                    {loose.map(line)}
                    {parts.map(({ group, files }) => <li key={group.id} class="shelf-group">
                      <GroupHead group={group} open={isOpen(group)} fixed={filtered} fresh={files.filter((f) => host.news.some((n) => n.id === f.id)).length} change={host.readOnly ? undefined : { online: groups.online && !busy }}
                        onFold={() => fold(group.id, isOpen(group))} onRename={() => setRenaming(group.id)} onApart={() => void takeApart(group)} />
                      {isOpen(group) && <ul class="shelf-group-rows" aria-label={group.name}>{files.map(line)}</ul>}
                    </li>)}
                  </ul>
                  {apart && <p class="shelf-quiet">{apartWords(apart)} <button ref={undo} type="button" class="shelf-link" disabled={busy || !groups.online} onClick={() => void change(apart.name, async () => { await groups.putBack(apart); setApart(undefined); setQuiet(`“${apart.name}” is back`); })}>Undo</button></p>}
                  {trouble && <Banner tone="danger" role="alert" onDismiss={() => setTrouble("")}>{trouble}</Banner>}
                  {!rows.length && !both && <p class="shelf-quiet">Nothing shared yet.</p>}
                  {!found.size && !!rows.length && query && <p class="shelf-quiet">No shared file matches “{query.trim()}”.</p>}
                </div>}
                {(both || detail) && <section ref={pane} tabIndex={-1} class="shelf-pane" aria-label={file ? file.name : "Shared file"}>
                  {file ? <Detail key={file.id} host={host} file={file} groups={groups} told={told !== undefined} now={now} back={narrow ? () => choose(undefined) : undefined} onTyped={(text) => { typed.current = { of: file.id, text }; }} />
                    : gone ? <>{unsent && <div class="shelf-unsent"><p class="shelf-quiet">You started a comment here. It was not sent. Copy it if you want to keep it.</p><p class="shelf-words">{unsent}</p></div>}<EmptyPanel fill icon="file" announce title="This file is no longer shared" body={`${gone.name} was taken off the list. Copies people saved stay with them.`} action={narrow ? { label: "Back to the list", icon: "left", onClick: () => choose(undefined) } : undefined} /></>
                      : missing ? <EmptyPanel fill icon="file" announce title={host.state === "offline" ? "You are offline" : `This file is no longer shared with ${host.team}`} body={host.state === "offline" ? "This file isn't on your list yet. It opens here when you are back online." : undefined} action={narrow ? { label: "Back to the list", icon: "left", onClick: () => choose(undefined) } : undefined} />
                      : rows.length ? <EmptyPanel fill icon="eye" title="Choose a file to look at" body="Pick any file on the left." /> : <EmptyPanel fill icon="users" title="Nothing shared yet" body="A file someone shares shows up here." />}
                </section>}
              </div>}
          </div>}
  </Sheet>
  {asking && askFor && <AskDialog team={host.team} people={asks.people} online={asks.online} ask={asks.ask} words={host.needed.words} onClose={() => setAsking(false)} />}
  {renamed && <RenameDialog group={renamed} groups={sorted} team={host.team} online={groups.online} rename={async (name) => { atIt.current = true; try { await groups.rename(renamed, name); setQuiet(`The group is called ${name} now`); } finally { atIt.current = false; } }} onClose={() => setRenaming(undefined)} />}</>;
}
