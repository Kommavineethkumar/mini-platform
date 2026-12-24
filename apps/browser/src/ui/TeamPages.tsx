// The Team side of Read later: pages teammates put in front of each other, who added each and why, and who has read it. The list and
// its rules are in core/teamPages.ts, the room in ../teamPages.ts. Reading is said by a press, as on the person's own list: opening a
// page tells nobody anything.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, IconButton, MenuItem, useDelayed, useListMotion } from "@mini/kit";
import { readersWords, teamPageName, type TeamRow } from "../core/teamPages";
import { useOcclusion } from "../tabActions";
import { discussTeamPage, editTeamPage, markTeamPage, openTeamPages, removeTeamPage, restoreTeamPage, teamGroups, teamPages, teamPagesStatus, teamPlace } from "../teamPages";
import { Found, Popup, SiteTile, anchorBelow, placeOf } from "./common";
import { focusFell } from "./focusFell";
import { ListFilterField } from "./ListFilterField";
import { ROW_MENU_WIDTH, bookmarkSearchText, copyAddress, middleOpens, openPage, pageRowTitle, type OpenWays } from "./Pages";
import { TeamGroups } from "./TeamGroups";
import { addedWords } from "./teamWords";
import "./TeamPages.css";

/** With more rows than this the list has a search. */
const SEARCH_FROM = 8;
const cut = (x: TeamRow) => { const n = teamPageName(x); return n.length > 60 ? `${n.slice(0, 59)}…` : n; };

export function TeamPages({ heading, viewerId, onOpen, onOpenBackground, onOpenBeside }: {
  heading: RefObject<HTMLSpanElement>; viewerId?: string; onOpen(url: string): void; onOpenBackground(url: string): void; onOpenBeside?(url: string): void;
}) {
  const all = teamPages.value, status = teamPagesStatus.value, { readOnly, name: place } = teamPlace.value;
  const [search, setSearch] = useState("");
  const words = useMemo(() => bookmarkSearchText(search).split(/\s+/).filter(Boolean), [search]);
  const rows = useMemo(() => (words.length ? all.filter((x) => {
    const text = bookmarkSearchText(`${teamPageName(x)} ${x.url} ${x.why ?? ""} ${x.by.name}`);
    return words.every((w) => text.includes(w));
  }) : all), [all, words]);
  const [said, setSaid] = useState<{ text: string; undo(): Promise<string | null> } | null>(null);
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
  const mark = (x: TeamRow) => void act(() => markTeamPage(x.id, !x.read), () => ({ text: `Marked “${cut(x)}” as ${x.read ? "unread" : "read"}.`, undo: () => markTeamPage(x.id, x.read) }));
  const drop = async (x: TeamRow) => {
    gone.current = rows.indexOf(x);
    // Only who added a page can put it back in their own name, so only their own removal has an Undo; the other one asks first.
    await act(() => removeTeamPage(x.id), () => (x.mine ? { text: `Removed “${cut(x)}” for everyone.`, undo: () => restoreTeamPage(x) } : null));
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
  const now = Date.now(), slow = useDelayed(status === "loading");
  const groups = teamGroups.value.length > 0;
  return (
    <>
      {!search && <TeamGroups key={place} viewerId={viewerId} heading={heading} />}
      {groups && !search && all.length > 0 && <h2 class="sec-title tp-sec">Pages</h2>}
      {slow && <p role="status">Loading the team’s list…</p>}
      {status === "unavailable" && <div><p role="alert">Couldn’t open the team’s reading list.</p><Button size="sm" onClick={() => { heading.current?.focus({ preventScroll: true }); void openTeamPages(); }}>Try again</Button></div>}
      {(all.length > SEARCH_FROM || search) && <div class="rl-tools"><ListFilterField value={search} onInput={setSearch} label="Search the team’s list" placeholder="Search pages, people and notes" count={words.length ? `${rows.length} found` : undefined} /></div>}
      <div class="rl-said" role="status">{said && <>{said.text}<Button size="sm" kind="ghost" onClick={() => void undo()}>Undo</Button></>}</div>
      {problem && <p role="alert">{problem}</p>}
      {status === "ready" && !rows.length && !(groups && !words.length) && (words.length
        ? <Empty icon="search" title="No matching pages" sub="Try fewer words." action={<Button size="sm" onClick={() => setSearch("")}>Show all pages</Button>} />
        : <Empty icon="users" title="Nothing for the team to read yet" sub={readOnly ? `Pages that people in ${place} add show here.` : `Open a page and choose “Add to team reading list” in More, then say why it’s worth reading. Everyone in ${place} sees it here.`} />)}
      {menu && menuRow && (
        <Popup x={menu.x} y={menu.y} width={ROW_MENU_WIDTH} label="Page actions" onClose={closeMenu}>
          <MenuItem icon="plus" onClick={() => { closeMenu(); onOpenBackground(menuRow.url); }}>Open in new tab</MenuItem>
          {onOpenBeside && <MenuItem icon="split" onClick={() => { closeMenu(); onOpenBeside(menuRow.url); }}>Open beside this tab</MenuItem>}
          <MenuItem icon="copy" onClick={() => { closeMenu(); void copyAddress(menuRow.url); }}>Copy address</MenuItem>
          <MenuItem icon="chat" onClick={() => { closeMenu(); void discussTeamPage(menuRow); }}>Open and discuss</MenuItem>
          {menuRow.mine && !readOnly && <MenuItem icon="edit" onClick={() => { closeMenu(); editTeamPage(menuRow); }}>Edit title and note…</MenuItem>}
          {!readOnly && <MenuItem icon="trash" onClick={() => { closeMenu(); remove(menuRow); }}>{menuRow.mine ? "Remove for everyone" : "Remove for everyone…"}</MenuItem>}
        </Popup>
      )}
      {rows.length > 0 && (
        <ul ref={list} class="hist-rows" aria-label="Team reading list">
          {rows.map((x) => {
            const name = teamPageName(x), ways: OpenWays = { background: onOpenBackground, beside: onOpenBeside }, read = x.read || x.mine || readOnly;
            const about = [addedWords(x, now), placeOf(x.url, name), readersWords(x.readers), x.pending ? "Waiting to send" : ""].filter(Boolean).join(" · ");
            return (
              <li class={`hist-row rl-row tp-row${read ? " read" : ""}`} key={x.id} data-flip-key={x.id}>
                <SiteTile url={x.url} title={name} />
                <button type="button" class="lnk" onKeyDown={rowKey} title={pageRowTitle(x.url, undefined, now, ways)} {...middleOpens(ways.background, x.url)}
                  onClick={(e) => openPage(x.url, undefined, e, onOpen, undefined, ways)}
                  onContextMenu={(e) => { e.preventDefault(); setMenu({ id: x.id, x: e.clientX, y: e.clientY, opener: e.currentTarget }); }}>
                  <span class="ti" dir="auto">{!read && <span class="sr-only">New: </span>}<Found text={name} words={words} /></span>
                  {x.why && <span class="tp-why" dir="auto"><Found text={x.why} words={words} /></span>}
                  <span class="ho">{about}</span>
                </button>
                <span class="row-acts">
                  <IconButton icon="more" label={`More for ${name}`} size={13} haspopup="menu" expanded={menu?.id === x.id}
                    onClick={(e) => { const opener = e.currentTarget as HTMLElement; setMenu(menu?.id === x.id ? null : { id: x.id, ...anchorBelow(opener, ROW_MENU_WIDTH), opener }); }} />
                </span>
                {!x.mine && !readOnly && <span class="row-acts rl-done"><Button size="sm" kind="ghost" icon={x.read ? "rotate-left" : "check"} label={`${x.read ? "Mark as unread" : "Mark as read"}: ${name}`} title={x.read ? "Mark as unread" : "Mark as read"} onClick={() => mark(x)}><span class="rl-word">{x.read ? "Mark as unread" : "Mark as read"}</span></Button></span>}
              </li>
            );
          })}
        </ul>
      )}
      {dropping && <DropDialog row={dropping} onClose={() => setDropping(null)} onDrop={() => { setDropping(null); void drop(dropping); }} />}
    </>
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
