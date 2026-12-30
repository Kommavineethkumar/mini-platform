// The Team side of Read later: pages teammates put in front of each other, who added each and why, and who has read it. The list and
// its rules are in core/teamPages.ts, the room in ../teamPages.ts. Reading is said by a press, as on the person's own list: opening a
// page tells nobody anything.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, IconButton, MenuItem, useDelayed, useListMotion } from "@mini/kit";
import { isNeeded, neededFirst, neededNow, neededWords } from "../core/teamNeeded";
import { isNew, readersWords, teamPageName, type TeamRow } from "../core/teamPages";
import { oldMark } from "../core/teamOld";
import { shortQuote, type TeamPassageRow } from "../core/teamPassages";
import { searchTeam, searchWords } from "../core/teamSearch";
import { stillOn } from "../core/teamSites";
import type { TeamReplyRow } from "../core/teamReplies";
import type { TeamTakeRow } from "../core/teamTakes";
import { useOcclusion } from "../tabActions";
import { discussTeamPage, editTeamPage, entriesOf, markTeamPage, openTeamPages, removeTeamPage, restoreTeamPage, teamGroups, teamLinks, teamOld, teamPages, teamPagesStatus, teamPassages, teamPlace, teamReplies, teamSites, teamTakes, teamWants } from "../teamPages";
import { askTake } from "../teamTakes";
import { askReply, removeReply } from "../teamReplies";
import { newPassages, newReplies, openTeamPassage, readTeamPage, removeTeamPassage } from "../teamPassages";
import { Found, Popup, SiteTile, anchorBelow, placeOf } from "./common";
import { focusFell } from "./focusFell";
import { ListFilterField } from "./ListFilterField";
import { ROW_MENU_WIDTH, copyAddress, middleOpens, openPage, pageRowTitle, type OpenWays } from "./Pages";
import { TeamGroups } from "./TeamGroups";
import { TeamLinks } from "./TeamLinks";
import { TeamOldPages } from "./TeamOldPages";
import { TeamSites } from "./TeamSites";
import { TeamWants } from "./TeamWants";
import { TeamWatches } from "./TeamWatches";
import { teamWantAsk } from "../teamWants";
import { teamWatches } from "../teamWatches";
import { addedWords } from "./teamWords";
import "./TeamPages.css";

/** With more than this on it, of every kind, the list has a search. */
const SEARCH_FROM = 8;
/** With more passages than this on a page, the rest wait behind a press. */
const PASSAGES_SHOWN = 2;
const cut = (x: TeamRow) => { const n = teamPageName(x); return n.length > 60 ? `${n.slice(0, 59)}…` : n; };

export function TeamPages({ heading, viewerId, onOpen, onOpenBackground, onOpenBeside }: {
  heading: RefObject<HTMLSpanElement>; viewerId?: string; onOpen(url: string): void; onOpenBackground(url: string): void; onOpenBeside?(url: string): void;
}) {
  const all = teamPages.value, passages = teamPassages.value, replies = teamReplies.value, takes = teamTakes.value, status = teamPagesStatus.value, { readOnly, name: place } = teamPlace.value;
  const [search, setSearch] = useState("");
  const words = useMemo(() => searchWords(search), [search]), now = Date.now();
  const lists = { pages: all, passages, replies, takes, groups: teamGroups.value, links: teamLinks.value, sites: teamSites.value.filter((s) => stillOn(s, now)), watches: teamWatches.value, wants: teamWants.value, old: teamOld.value };
  const total = all.length + lists.groups.length + lists.links.length + lists.sites.length + lists.watches.length + lists.wants.length + lists.old.length;
  const found = words.length ? searchTeam(lists, words) : { ...lists, count: total, only: undefined }, rows = neededFirst(found.pages, now);
  const [said, setSaid] = useState<{ text: string; undo(): Promise<string | null>; /** The page that was just read. */ read?: TeamRow } | null>(null);
  const [problem, setProblem] = useState("");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; opener: HTMLElement } | null>(null);
  const [dropping, setDropping] = useState<TeamRow | null>(null);
  const menuRow = menu ? all.find((x) => x.id === menu.id) : undefined;
  const closeMenu = () => { const opener = menu?.opener; setMenu(null); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  // Another tab, or another team, starts afresh.
  useEffect(() => { setSaid(null); setProblem(""); setMenu(null); setDropping(null); setSearch(""); }, [viewerId, place]);

  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, rows.map((x) => x.id), { ready: status === "ready", view: search });
  // A row that goes takes the button that was pressed with it: focus goes to the row now in its place, or to the heading.
  const gone = useRef<number>();
  useLayoutEffect(() => {
    const at = gone.current;
    if (at === undefined) return;
    gone.current = undefined;
    if (!focusFell()) return;
    const links = list.current?.querySelectorAll<HTMLElement>(".lnk") ?? [];
    (links[Math.min(at, links.length - 1)] ?? heading.current)?.focus({ preventScroll: true });
  }, [all]);

  const busy = useRef(false);
  const act = async (run: () => Promise<string | null>, done: () => typeof said) => {
    if (busy.current) return false;
    busy.current = true;
    setProblem("");
    const sorry = await run();
    busy.current = false;
    if (sorry) { gone.current = undefined; setProblem(sorry); return false; }
    setSaid(done());
    return true;
  };
  const mark = (x: TeamRow, news: boolean) => {
    let back = () => markTeamPage(x.id, x.read);
    void act(async () => {
      if (!news) return markTeamPage(x.id, !x.read);
      const r = await readTeamPage(x);
      if (typeof r === "string") return r;
      back = r;
      return null;
    }, () => ({ text: `Marked “${cut(x)}” as ${news ? "read" : "unread"}.`, undo: () => back(), ...(news && !(takes[x.id] ?? []).some((t) => t.mine) ? { read: x } : {}) }));
  };
  const drop = async (x: TeamRow) => {
    const all = entriesOf(x.id);
    gone.current = rows.indexOf(x);
    // Only who added a page can put it back in their own name, so only their own removal has an Undo; the other one asks first.
    await act(() => removeTeamPage(x.id), () => (x.mine ? { text: `Removed “${cut(x)}” for everyone.`, undo: () => restoreTeamPage(x, all) } : null));
  };
  const remove = (x: TeamRow) => { if (x.mine) void drop(x); else setDropping(x); };
  const undo = async () => {
    const what = said;
    if (!what || !await act(what.undo, () => null)) return;
    if (focusFell()) heading.current?.focus({ preventScroll: true });
  };
  const rowKey = (e: KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const links = [...(list.current?.querySelectorAll<HTMLElement>(".lnk") ?? [])];
    const at = links.indexOf(e.currentTarget as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    links[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
  };
  const slow = useDelayed(status === "loading");
  const others = found.count > rows.length;
  return (
    <>
      {slow && <p role="status">Loading the team’s list…</p>}
      {status === "unavailable" && <div><p role="alert">Couldn’t open the team’s reading list.</p><Button size="sm" onClick={() => { heading.current?.focus({ preventScroll: true }); void openTeamPages(); }}>Try again</Button></div>}
      {status === "ready" && (total > SEARCH_FROM || search || !readOnly) && (
        <div class="rl-tools tn-tools">
          {(total > SEARCH_FROM || search) && <ListFilterField value={search} onInput={setSearch} label="Search the team’s list" placeholder="Search pages, people and notes" count={words.length ? `${found.count} found` : undefined} />}
          {!readOnly && <Button size="sm" icon="search" onClick={() => { teamWantAsk.value = { words: "" }; }}>Ask for a page…</Button>}
        </div>
      )}
      <TeamWants key={`${place} wants`} heading={heading} onOpen={onOpen} rows={found.wants} words={words} />
      <TeamGroups key={place} viewerId={viewerId} heading={heading} rows={found.groups} only={found.only} words={words} />
      <div class="rl-said" role="status">{said && <>{said.text}<Button size="sm" kind="ghost" onClick={() => void undo()}>Undo</Button>{said.read && <Button size="sm" kind="ghost" onClick={() => { if (said.read) askTake(said.read); setSaid(null); }}>Add a takeaway…</Button>}</>}</div>
      {problem && <p role="alert">{problem}</p>}
      {status === "ready" && !found.count && (words.length
        ? <Empty icon="search" title="Nothing matches" sub={readOnly ? "Try fewer words." : "Try fewer words, or ask whether somebody has it."}
            action={<><Button size="sm" onClick={() => setSearch("")}>Show everything</Button>{!readOnly && <Button size="sm" kind="primary" onClick={() => { teamWantAsk.value = { words: search.trim() }; }}>Ask the team for it…</Button>}</>} />
        : <Empty icon="users" title="Nothing for the team to read yet" sub={readOnly ? `Pages that people in ${place} add show here.` : `Open a page and choose “Add to team reading list” in More, then say why it’s worth reading. Everyone in ${place} sees it here.`} />)}
      {menu && menuRow && (
        <Popup x={menu.x} y={menu.y} width={ROW_MENU_WIDTH} label="Page actions" onClose={closeMenu}>
          <MenuItem icon="plus" onClick={() => { closeMenu(); onOpenBackground(menuRow.url); }}>Open in new tab</MenuItem>
          {onOpenBeside && <MenuItem icon="beside" onClick={() => { closeMenu(); onOpenBeside(menuRow.url); }}>Open beside this tab</MenuItem>}
          <MenuItem icon="copy" onClick={() => { closeMenu(); void copyAddress(menuRow.url); }}>Copy address</MenuItem>
          <MenuItem icon="chat" onClick={() => { closeMenu(); void discussTeamPage(menuRow); }}>Open and discuss</MenuItem>
          {!readOnly && <MenuItem icon="users" onClick={() => { closeMenu(); void discussTeamPage(menuRow, "handOver"); }}>Send to a teammate…</MenuItem>}
          {!readOnly && <MenuItem icon="note" onClick={() => { closeMenu(); askTake(menuRow); }}>{(takes[menuRow.id] ?? []).some((t) => t.mine) ? "Edit your takeaway…" : "Add a takeaway…"}</MenuItem>}
          {menuRow.mine && !readOnly && <MenuItem icon="edit" onClick={() => { closeMenu(); editTeamPage(menuRow); }}>Edit title and note…</MenuItem>}
          {!readOnly && <MenuItem icon="trash" onClick={() => { closeMenu(); remove(menuRow); }}>{menuRow.mine ? "Remove for everyone" : "Remove for everyone…"}</MenuItem>}
        </Popup>
      )}
      {others && rows.length > 0 && <h2 class="sec-title tp-sec">Pages</h2>}
      {rows.length > 0 && (
        <ul ref={list} class="hist-rows" aria-label="Team reading list">
          {rows.map((x) => {
            const name = teamPageName(x), ways: OpenWays = { background: onOpenBackground, beside: onOpenBeside };
            // Something to read here: the page itself, or a passage or a reply that came after it was read.
            const news = !readOnly && (isNew(x) || newPassages(x.id).length > 0 || newReplies(x.id).length > 0), on = passages[x.id] ?? [];
            const about = [addedWords(x, now), placeOf(x.url, name), readersWords(x.readers), x.pending ? "Waiting to send" : ""].filter(Boolean).join(" · ");
            return (
              <li key={x.id} data-flip-key={x.id} class="tg-item">
                <div class={`hist-row rl-row tp-row${news ? "" : " read"}`}>
                <SiteTile url={x.url} title={name} />
                <button type="button" class="lnk" onKeyDown={rowKey} title={pageRowTitle(x.url, undefined, now, ways)} {...middleOpens(ways.background, x.url)}
                  onClick={(e) => openPage(x.url, undefined, e, onOpen, undefined, ways)}
                  onContextMenu={(e) => { e.preventDefault(); setMenu({ id: x.id, x: e.clientX, y: e.clientY, opener: e.currentTarget }); }}>
                  <span class="ti" dir="auto">{news && <span class="sr-only">New: </span>}<Found text={name} words={words} /></span>
                  {x.why && <span class="tp-why" dir="auto"><Found text={x.why} words={words} /></span>}
                  <span class="ho">{oldMark(lists.old, x.url) && <><span class="tp-old">Out of date</span>{" · "}</>}{isNeeded(x, now) && <><span class={`tp-needed${!x.mine && neededNow(x.needed, now) ? " now" : ""}`}>{neededWords(x.needed, now)}</span>{" · "}</>}{about}</span>
                </button>
                <span class="row-acts">
                  <IconButton icon="more" label={`More for ${name}`} size={13} haspopup="menu" expanded={menu?.id === x.id}
                    onClick={(e) => { const opener = e.currentTarget as HTMLElement; setMenu(menu?.id === x.id ? null : { id: x.id, ...anchorBelow(opener, ROW_MENU_WIDTH), opener }); }} />
                </span>
                {!readOnly && (news || !x.mine) && <span class="row-acts rl-done"><Button size="sm" kind="ghost" icon={news ? "check" : "undo"} label={`${news ? "Mark as read" : "Mark as unread"}: ${name}`} title={news ? "Mark as read" : "Mark as unread"} onClick={() => mark(x, news)}><span class="rl-word">{news ? "Mark as read" : "Mark as unread"}</span></Button></span>}
                </div>
                {on.length > 0 && <Passages row={x} list={on} name={name} words={words} readOnly={readOnly} onRemove={(p) => void act(() => removeTeamPassage(p.id), () => null)} onRemoveReply={(r) => void act(() => removeReply(r.id), () => null)} />}
                {takes[x.id] && <Takes page={x} list={takes[x.id] ?? []} name={name} words={words} readOnly={readOnly} />}
              </li>
            );
          })}
        </ul>
      )}
      <TeamWatches key={`${place} watches`} heading={heading} onOpen={onOpen} rows={found.watches} words={words} />
      <TeamLinks key={`${place} links`} heading={heading} onOpen={onOpen} rows={found.links} words={words} />
      <TeamOldPages key={`${place} old`} heading={heading} onOpen={onOpen} rows={found.old} words={words} />
      <TeamSites key={`${place} sites`} heading={heading} onOpen={onOpen} rows={found.sites} words={words} />
      {dropping && <DropDialog row={dropping} onClose={() => setDropping(null)} onDrop={() => { setDropping(null); void drop(dropping); }} />}
    </>
  );
}

/** What people point out on a page, under its row: the words, who, what they say, and one press to the place. */
function Passages({ row, list, name, words, readOnly, onRemove, onRemoveReply }: { row: TeamRow; list: readonly TeamPassageRow[]; name: string; words: string[]; readOnly: boolean; onRemove(p: TeamPassageRow): void; onRemoveReply(r: TeamReplyRow): void }) {
  const [all, setAll] = useState(false);
  const box = useRef<HTMLUListElement>(null), gone = useRef(false), replies = teamReplies.value;
  // A passage or a reply that goes takes its button with it, and the press that shows the rest goes too.
  useLayoutEffect(() => {
    if (!gone.current) return;
    gone.current = false;
    if (focusFell()) box.current?.querySelector<HTMLElement>(".tq-lnk")?.focus({ preventScroll: true });
  }, [list, all, replies]);
  // While the list is searched every passage may be the one that was found.
  // A passage with a new reply for the person is why the page reads as new, so it is always there.
  const told = new Set(newReplies(row.id).map((r) => r.passage.id));
  const shown = all || words.length || list.length <= PASSAGES_SHOWN + 1 ? list : list.filter((p, i) => i < PASSAGES_SHOWN || told.has(p.id));
  return (
    <ul ref={box} class="tq-list" aria-label={`Passages in ${name}`}>
      {shown.map((p) => (
        <li key={p.id}>
          <button type="button" class="tq-lnk" title="Open the page at these words" onClick={() => void openTeamPassage(row, p)}>
            <q class="tq-words" dir="auto"><Found text={words.length ? p.quote : shortQuote(p.quote, 220)} words={words} /></q>
            <span class="tq-say" dir="auto"><b>{p.mine ? "You" : p.by.name || "A teammate"}</b>{p.say && <>{": "}<Found text={p.say} words={words} /></>}{p.pending && <span class="muted"> · Waiting to send</span>}</span>
          </button>
          {!readOnly && <IconButton icon="chat" size={12} label={`Reply to “${shortQuote(p.quote, 40)}”`} title="Reply" onClick={() => askReply(p)} />}
          {p.mine && !readOnly && <IconButton icon="x" size={12} label={`Remove “${shortQuote(p.quote, 40)}” for everyone`} title="Remove for everyone" onClick={() => { gone.current = true; onRemove(p); }} />}
          {replies[p.id] && <Replies list={replies[p.id] ?? []} to={p} words={words} readOnly={readOnly} onRemove={(r) => { gone.current = true; onRemoveReply(r); }} />}
        </li>
      ))}
      {shown.length < list.length && <li><Button size="sm" kind="ghost" onClick={() => { gone.current = true; setAll(true); }}>{`Show ${list.length - shown.length} more`}</Button></li>}
    </ul>
  );
}

/** With more replies than this to a passage, the earlier ones wait behind a press: the last word is the one that counts. */
const REPLIES_SHOWN = 2;
function Replies({ list, to, words, readOnly, onRemove }: { list: readonly TeamReplyRow[]; to: TeamPassageRow; words: string[]; readOnly: boolean; onRemove(r: TeamReplyRow): void }) {
  const [all, setAll] = useState(false), box = useRef<HTMLUListElement>(null);
  // The press that shows the rest goes with it: focus stays among the replies.
  useLayoutEffect(() => { if (all && focusFell()) box.current?.focus({ preventScroll: true }); }, [all]);
  const shown = all || words.length || list.length <= REPLIES_SHOWN + 1 ? list : list.slice(-REPLIES_SHOWN), about = shortQuote(to.quote, 40);
  return (
    <ul ref={box} class="tp-replies" tabIndex={-1} aria-label={`Replies to “${about}”`}>
      {shown.length < list.length && <li><Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${list.length - shown.length} earlier`}</Button></li>}
      {shown.map((r) => (
        <li key={r.id}>
          <span class="tk-say" dir="auto"><b>{r.mine ? "You" : r.by.name || "A teammate"}</b>{": "}<Found text={r.reply} words={words} />{r.pending && <span class="muted"> · Waiting to send</span>}</span>
          {r.mine && !readOnly && <IconButton icon="x" size={12} label={`Remove your reply “${shortQuote(r.reply, 40)}”`} title="Remove your reply" onClick={() => onRemove(r)} />}
        </li>
      ))}
    </ul>
  );
}

/** With more takeaways than this on a page, the rest wait behind a press. */
const TAKES_SHOWN = 3;
/** What people took from a page, under its row: who, and their words. One's own is changed by a press on it. */
function Takes({ page, list, name, words, readOnly }: { page: TeamRow; list: readonly TeamTakeRow[]; name: string; words: string[]; readOnly: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all || words.length || list.length <= TAKES_SHOWN + 1 ? list : list.slice(0, TAKES_SHOWN);
  return (
    <div class="tk-box">
      <h3 class="tk-head">{list.length === 1 ? "Takeaway" : "Takeaways"}</h3>
      <ul aria-label={`Takeaways from ${name}`}>
        {shown.map((t) => (
          <li key={t.id}>
            <span class="tk-say" dir="auto"><b>{t.mine ? "You" : t.by.name || "A teammate"}</b>{": "}<Found text={t.take} words={words} />{t.pending && <span class="muted"> · Waiting to send</span>}</span>
            {t.mine && !readOnly && <IconButton icon="edit" size={12} label={`Edit your takeaway from ${name}`} title="Edit your takeaway" onClick={() => askTake(page)} />}
          </li>
        ))}
      </ul>
      {shown.length < list.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${list.length - shown.length} more`}</Button>}
    </div>
  );
}

function DropDialog({ row, onClose, onDrop }: { row: TeamRow; onClose(): void; onDrop(): void }) {
  useOcclusion(true, "team-page-drop");
  return (
    <Dialog alert title="Remove this page for everyone?" width={380} onClose={onClose}
      footer={<><Button onClick={onClose}>Keep it</Button><Button kind="danger" onClick={onDrop}>Remove</Button></>}>
      <p>{`${row.by.name || "A teammate"} added “${cut(row)}”. Only they can put it back as it was.`}</p>
    </Dialog>
  );
}
