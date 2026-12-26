// Highlights: every passage the person marked in an answer, from all chats, by chat. Search, a colour and a tag narrow it. A press on a
// passage opens its chat at the very words; what is on show goes to Notes, to Flashcards or onto the clipboard in one press.
import { ago, Button, EmptyPanel, IconButton, MenuItem, Popover, SearchField, Skeleton, useKeepFocus } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { findMarks, type Mark, MARK_COLORS, MARK_NAMES, type MarkColor, type MarkedChat, markedChats, tagCounts } from "../../core/marks";
import type { Controller, UiState } from "../controller";
import { askAbout, copyMarks, marksToCards, marksToNotes, plural, tried } from "./acts";
import { MarkItems, NoteDialog } from "./MarkItems";
import "./marks.css";

/** Drawn at once; the rest comes with "Show more". */
const FIRST = 60;
const count = (chats: readonly MarkedChat[]) => chats.reduce((n, x) => n + x.marks.length, 0);
type Menu = { x: number; y: number; from: HTMLElement } & ({ chats: MarkedChat[] } | { chat: MarkedChat; m: Mark });

export function HighlightsPage({ c, s, onOpenChat }: { c: Controller; s: UiState; onOpenChat: () => void }) {
  const [query, setQuery] = useState(""), [color, setColor] = useState<MarkColor>(), [tag, setTag] = useState<string>();
  const [menu, setMenu] = useState<Menu>(), [noting, setNoting] = useState<{ chat: string; id: string }>(), [most, setMost] = useState(FIRST);
  const list = useRef<HTMLDivElement>(null);
  useKeepFocus(list);
  // Another window may have marked something since.
  useEffect(() => { void c.marks.load(); }, []);
  const all = useMemo(() => markedChats(s.marks?.all ?? {}, new Map(s.convs.map((x) => [x.id, x.title]))), [s.marks?.all, s.convs]);
  const tags = useMemo(() => tagCounts(all), [all]), found = useMemo(() => findMarks(all, { query, color, tag }), [all, query, color, tag]);
  const total = count(all), here = count(found), narrowed = !!query.trim() || !!color || tag !== undefined, read = s.marks?.read ?? "reading";
  useEffect(() => { if (tag !== undefined && !tags.some((t) => t.tag.toLowerCase() === tag.toLowerCase())) setTag(undefined); }, [tags, tag]);
  const clear = () => { setQuery(""); setColor(undefined); setTag(undefined); };
  const open = (chat: string, id: string) => { onOpenChat(); void tried(c, c.marks.open(chat, id)); };
  const menuAt = (e: MouseEvent, m: { chats: MarkedChat[] } | { chat: MarkedChat; m: Mark }) => { const from = e.currentTarget as HTMLElement, r = from.getBoundingClientRect(); setMenu(menu?.from === from ? undefined : { ...m, from, x: Math.max(8, r.right - 240), y: r.bottom + 4 }); };
  const close = () => { menu?.from.focus({ preventScroll: true }); setMenu(undefined); };
  const note = noting && all.find((x) => x.chat === noting.chat)?.marks.find((m) => m.id === noting.id);

  if (!total) return (
    <div class="ag-scroll mini-settle-sm"><div class="mk-page">
      {read === "reading" ? <div class="mk-wait" role="status"><span class="visually-hidden">Reading your highlights…</span><Skeleton width="30%" /><Skeleton width="80%" /><Skeleton width="65%" /><Skeleton width="72%" /></div>
        : read === "failed" ? <EmptyPanel icon="warn" title="Your highlights could not be read" body="They are still kept. Nothing was changed." action={{ label: "Try again", onClick: () => void c.marks.load() }} />
          : <div class="mk-none"><Sample /><h2>No highlights yet</h2><p>Select words in an answer and pick a colour. They wait here, from every chat, with your notes and tags.</p><Button onClick={onOpenChat}>{s.conv ? "Back to the chat" : "Start a chat"}</Button></div>}
    </div></div>
  );
  let left = most;
  return (
    <div class="ag-scroll mini-settle-sm">
      <div class="mk-page">
        <header class="mk-top">
          <div><h2>Highlights</h2><p role="status">{narrowed ? `${here.toLocaleString("en-US")} of ${plural(total, "highlight")}` : `${plural(total, "highlight")} in ${plural(all.length, "chat")}`}</p></div>
          <Button icon="share" haspopup="menu" expanded={!!menu && "chats" in menu && menu.chats === found} disabled={!here} onClick={(e: MouseEvent) => menuAt(e, { chats: found })}>{narrowed ? "Send or copy these" : "Send or copy all"}</Button>
        </header>
        {read === "failed" && <p class="mk-stale" role="alert">Your highlights could not be read again, so this may be out of date. <Button size="sm" kind="ghost" onClick={() => void c.marks.load()}>Try again</Button></p>}
        <div class="mk-narrow">
          <SearchField label="Search highlights" value={query} onInput={setQuery} />
          {/* biome-ignore lint/a11y/useSemanticElements: toggles that narrow the list, not a set of fields */}
          <div class="mk-by-color" role="group" aria-label="Colour">
            {MARK_COLORS.map((x) => <button key={x} type="button" class="mk-color" data-color={x} aria-pressed={color === x} aria-label={MARK_NAMES[x]} title={MARK_NAMES[x]} onClick={() => setColor(color === x ? undefined : x)}><i class="mk-ink" /></button>)}
          </div>
          {narrowed && <Button size="sm" kind="ghost" onClick={clear}>Clear</Button>}
        </div>
        {tags.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: toggles that narrow the list, not a set of fields
          <div class="mk-by-tag" role="group" aria-label="Tags">
            {tags.slice(0, 24).map((t) => <button key={t.tag} type="button" class="mk-tag" aria-pressed={tag?.toLowerCase() === t.tag.toLowerCase()} onClick={() => setTag(tag?.toLowerCase() === t.tag.toLowerCase() ? undefined : t.tag)}>{t.tag}<small>{t.count}</small></button>)}
          </div>
        )}
        {!here && <EmptyPanel size="compact" icon="search" announce title="No highlight matches" body="Try other words, or look in all of them." secondary={{ label: "Clear", onClick: clear }} />}
        <div ref={list} class="mk-chats">
          {found.map((x) => {
            if (left <= 0) return null;
            const shown = x.marks.slice(0, left);
            left -= shown.length;
            return (
              <section key={x.chat} class="mk-chat" aria-labelledby={`mk-${x.chat}`}>
                <div class="mk-of"><h3 id={`mk-${x.chat}`} dir="auto">{x.title}</h3><span>{plural(x.marks.length, "highlight")}</span>
                  <IconButton icon="more" size={14} label={`More for ${x.title}`} haspopup="menu" expanded={!!menu && "chats" in menu && menu.chats[0] === x && menu.chats.length === 1 && menu.chats !== found} onClick={(e: MouseEvent) => menuAt(e, { chats: [x] })} /></div>
                {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
                <ul role="list">
                  {shown.map((m) => (
                    <li key={m.id} class="mk-row" data-color={m.color}>
                      <div class="mk-main">
                        <button type="button" class="mk-hit" title="Open the chat at these words" onClick={() => open(x.chat, m.id)}><span class="mk-words" dir="auto">{m.text}</span></button>
                        {m.note && <p class="mk-said" dir="auto">{m.note}</p>}
                        <p class="mk-facts"><span>{ago(m.at)}</span>{m.tags?.map((t) => <button key={t} type="button" class="mk-tag" aria-label={`Show highlights with ${t}`} onClick={() => setTag(t)}>{t}</button>)}</p>
                      </div>
                      <div class="mk-acts">
                        <IconButton icon="edit" size={14} label={m.note || m.tags?.length ? "Change note and tags" : "Add a note or tags"} haspopup="dialog" onClick={() => setNoting({ chat: x.chat, id: m.id })} />
                        <IconButton icon="more" size={14} label="More for this highlight" haspopup="menu" expanded={!!menu && "m" in menu && menu.m.id === m.id} onClick={(e: MouseEvent) => menuAt(e, { chat: x, m })} />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
        {here > most && <Button kind="ghost" onClick={() => setMost((n) => n + FIRST)}>{`Show ${Math.min(FIRST, here - most)} more`}</Button>}
      </div>
      {menu && <Popover x={menu.x} y={menu.y} width={240} label={"m" in menu ? "Highlight" : "Highlights"} from={menu.from} onClose={close}>
        {"m" in menu ? <MarkItems c={c} of={menu.chat} m={menu.chat.marks.find((m) => m.id === menu.m.id) ?? menu.m} close={close} onNote={() => setNoting({ chat: menu.chat.chat, id: menu.m.id })} onAsk={() => { const { m, chat } = menu; void tried(c, c.marks.open(chat.chat, m.id)).then((ok) => { if (ok) askAbout(c, m.text); }); onOpenChat(); }} />
          : <Several c={c} chats={menu.chats} close={close} onOpenChat={onOpenChat} />}
      </Popover>}
      {note && noting && <NoteDialog key={note.id} c={c} chat={noting.chat} m={note} tagsInUse={tags.map((t) => t.tag)} onClose={() => setNoting(undefined)} />}
    </div>
  );
}

function Several({ c, chats, close, onOpenChat }: { c: Controller; chats: MarkedChat[]; close: () => void; onOpenChat: () => void }) {
  const n = count(chats), what = n === 1 ? "The one shown" : `The ${n.toLocaleString("en-US")} shown`;
  return <>
    <MenuItem icon="note" sub={`${what}, in one note`} onClick={() => { close(); void marksToNotes(c, chats); }}>Save to Notes</MenuItem>
    <MenuItem icon="layers" sub={n === 1 ? "You write its question" : "The agent writes them. You send it first"} onClick={() => { close(); marksToCards(c, chats); if (n > 1) onOpenChat(); }}>{n === 1 ? "Make a flashcard" : "Make flashcards"}</MenuItem>
    <MenuItem icon="copy" onClick={() => { close(); void copyMarks(c, chats); }}>Copy</MenuItem>
  </>;
}

/** Three lines of an answer with words marked in them: what this page is for, without a word. */
function Sample() {
  return <span class="mk-sample" aria-hidden="true"><i style={{ width: "88%" }} /><i class="on" data-color="yellow" style={{ width: "54%" }} /><i style={{ width: "76%" }} /><i class="on" data-color="blue" style={{ width: "38%", marginInlineStart: "18%" }} /><i style={{ width: "62%" }} /></span>;
}
